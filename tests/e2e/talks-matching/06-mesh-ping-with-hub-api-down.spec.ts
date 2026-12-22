/**
 * L3 acceptance increment: mesh re-forms after hub API loss mid-session.
 *
 * We simulate hub loss by aborting presence/member API calls in all three browsers,
 * tear down each peer's current overlay, rejoin with explicit peer IDs (the mesh's explicit-members
 * mode, as Contacts only uses; Nearby itself links on demand), and verify mesh-ping still propagates.
 */
import { chromium, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { clearGunForStage3Spec } from '../helpers/e2e-stage-pipeline';
import { afterLoad, afterSync } from '../helpers/timing';
import {
  shutdownThreeBrowsers,
  type ThreeBrowsers,
} from '../helpers/talks-matching-browsers';
import { bootstrapUser, enableMeshForwarding, ensureMeshNeighbors, finalCleanupPages } from '../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../helpers/webrtc-chromium';

type MeshPingDiagnostics = {
  pingedOrigins: string[];
  pongedOrigins: string[];
  lastPingFrom: string | null;
  lastPongFrom: string | null;
};

const MESH_E2E_TIMEOUT_MS = 30_000;

async function blockHubApi(page: Page): Promise<void> {
  await page.route('**/api/presence/**', async (route) => {
    await route.abort('failed');
  });
  await page.route('**/api/chatrooms/**/members', async (route) => {
    await route.abort('failed');
  });
}

test.describe('Mesh-ping with hub API down mid-session', () => {
  let browsers: ThreeBrowsers;
  let contextTom: BrowserContext | undefined;
  let contextJerry: BrowserContext | undefined;
  let contextBob: BrowserContext | undefined;
  let pageTom: Page | undefined;
  let pageJerry: Page | undefined;
  let pageBob: Page | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    test.setTimeout(180_000);
    await clearGunForStage3Spec();
    const mk = (x: number) => ({
      headless: !!process.env.CI,
      args: [
        `--window-position=${x},40`,
        '--window-size=640,1200',
        '--force-device-scale-factor=1',
        ...WEBRTC_CHROMIUM_ARGS,
      ],
    });
    const [tom, jerry, bob] = await Promise.all([
      chromium.launch(mk(0)),
      chromium.launch(mk(640)),
      chromium.launch(mk(1280)),
    ]);
    browsers = { tom, jerry, bob };
  });

  test.beforeEach(async () => {
    contextTom?.close().catch(() => {});
    contextJerry?.close().catch(() => {});
    contextBob?.close().catch(() => {});
    pageTom = pageJerry = pageBob = undefined;
    contextTom = contextJerry = contextBob = undefined;
  });

  test.afterAll(async () => {
    await finalCleanupPages(
      { tom: pageTom, jerry: pageJerry, bob: pageBob },
      { tom: contextTom, jerry: contextJerry, bob: contextBob },
    );
    await shutdownThreeBrowsers(browsers);
    await clearGunForStage3Spec();
  });

  test('peers keep mesh-ping reachability after hub API loss', async () => {
    test.setTimeout(180_000);

    const [tomResult, jerryResult, bobResult] = await Promise.all([
      bootstrapUser(browsers.tom, 'Tom', 'Tom Mesh HubDown', 30_000),
      bootstrapUser(browsers.jerry, 'Jerry', 'Jerry Mesh HubDown', 30_000),
      bootstrapUser(browsers.bob, 'Bob', 'Bob Mesh HubDown', 30_000),
    ]);

    contextTom = tomResult.context;
    contextJerry = jerryResult.context;
    contextBob = bobResult.context;
    pageTom = tomResult.page;
    pageJerry = jerryResult.page;
    pageBob = bobResult.page;

    await afterLoad();
    await afterSync();

    const tomId = await pageTom.evaluate(() =>
      String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''),
    );
    const jerryId = await pageJerry.evaluate(() =>
      String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''),
    );
    const bobId = await pageBob.evaluate(() =>
      String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''),
    );

    // Pings relay through a third peer; that forwarding is opt-in (off by default).
    await enableMeshForwarding([pageTom, pageJerry, pageBob]);
    await ensureMeshNeighbors([
      { label: 'Tom', page: pageTom, otherIds: [jerryId, bobId] },
      { label: 'Jerry', page: pageJerry, otherIds: [tomId, bobId] },
      { label: 'Bob', page: pageBob, otherIds: [tomId, jerryId] },
    ]);

    await Promise.all([blockHubApi(pageTom), blockHubApi(pageJerry), blockHubApi(pageBob)]);

    // Finish the teardown on every peer before any one of them opens replacement links.
    // A sequential leave/rejoin could destroy a connection another peer had just established.
    const peers = [
      { page: pageTom, id: tomId, otherIds: [jerryId, bobId] },
      { page: pageJerry, id: jerryId, otherIds: [tomId, bobId] },
      { page: pageBob, id: bobId, otherIds: [tomId, jerryId] },
    ];
    const rooms = await Promise.all(peers.map(({ page }) => page.evaluate(() => {
      const mesh = (window as any).__iinpublic_app.getApp().peerMeshService;
      const roomId = mesh.getDiagnostics().roomId ?? 'global';
      mesh.leaveRoom();
      return roomId as string;
    })));
    await Promise.all(peers.map(({ page, id, otherIds }, index) => page.evaluate(async ({ roomId, memberIds }) => {
      const mesh = (window as any).__iinpublic_app.getApp().peerMeshService;
      // Nearby links on demand; the explicit-member mode must re-form without the hub roster.
      await mesh.joinRoom(roomId, memberIds.map((userId) => ({ userId })), { personal: false, replace: true });
    }, { roomId: rooms[index]!, memberIds: [id, ...otherIds] })));

    // Three peers with at least one mutual, live, manifest-ready edge each form a connected
    // overlay. Separate neighbor and manifest counts can refer to different or replaced links.
    await expect.poll(async () => {
      const neighbors = new Map(await Promise.all(peers.map(async ({ page, id }) => [id,
        await page.evaluate(() => (window as any).__iinpublic_app.getApp().peerMeshService.liveNeighborIds() as string[]),
      ] as const)));
      return peers.every(({ id, otherIds }) => otherIds.some((otherId) =>
        neighbors.get(id)?.includes(otherId) && neighbors.get(otherId)?.includes(id)));
    }, { timeout: MESH_E2E_TIMEOUT_MS, intervals: [200, 400, 800], message: 'the three peers did not re-form a mutual live overlay' }).toBe(true);

    // Reset diagnostics so this assertion only captures post-hub-loss pings.
    await Promise.all([pageTom, pageJerry, pageBob].map((page) =>
      page.evaluate(() => {
        const app = (window as any).__iinpublic_app?.getApp?.() as any;
        const diag = app?.meshPingDiagnostics as MeshPingDiagnostics | undefined;
        if (!diag) return;
        diag.pingedOrigins = [];
        diag.pongedOrigins = [];
        diag.lastPingFrom = null;
        diag.lastPongFrom = null;
      }),
    ));

    const directlyLinked = await pageTom.evaluate(async () => {
      const mesh = (window as any).__iinpublic_app.getApp().peerMeshService;
      const livePeers = mesh.liveNeighborIds() as string[];
      await mesh.sendPing('l3-hub-api-down');
      return livePeers;
    });
    expect(directlyLinked.length).toBeGreaterThan(0);

    for (const [label, page] of [['Jerry', pageJerry], ['Bob', pageBob]] as const) {
      await expect
        .poll(
          () =>
            page.evaluate((tId: string) => {
              const app = (window as any).__iinpublic_app?.getApp?.() as any;
              const diag = app?.meshPingDiagnostics as MeshPingDiagnostics | undefined;
              return diag?.pingedOrigins?.includes(tId) ?? false;
            }, tomId),
          {
            timeout: MESH_E2E_TIMEOUT_MS,
            intervals: [200, 400, 800],
            message: `${label}: did not receive mesh-ping after hub API loss`,
          },
        )
        .toBe(true);
    }

    // Pongs are addressed directly to Tom. Require a pong from each peer whose link was live when
    // he sent the ping, and receipt of that ping by both peers through the re-formed overlay.
    await expect
      .poll(
        () =>
          pageTom.evaluate((linked) => {
            const app = (window as any).__iinpublic_app.getApp();
            const diag = app.meshPingDiagnostics as MeshPingDiagnostics | undefined;
            return linked.every((userId) => diag?.pongedOrigins?.includes(userId));
          }, directlyLinked),
        {
          timeout: MESH_E2E_TIMEOUT_MS,
          intervals: [200, 400, 800],
          message: 'Tom: no pong from a directly linked peer after hub API loss',
        },
      )
      .toBe(true);
  });
});
