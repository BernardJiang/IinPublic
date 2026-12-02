import { chromium, Browser } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync, gotoAppReady } from '../../helpers/timing';
import {
  bootstrapUser,
  waitForIncomingTalkClusterOnLocalGun,
  waitForTabActive,
} from '../../helpers/talks-matching-flow';
import { createSimpleFlowTalk, goToChatrooms } from '../../helpers/broadcast-cancellation-helpers';
import {
  clickBroadcastUntilBulkAck,
  completeTalkInAppByAnswerIds,
  findIncomingTalkIdByTitle,
} from '../../helpers/talk-demo-ui';
import { gunBaseURL, isMeshTalkDeliveryE2e, webAppURLStableChatroom } from '../../helpers/ports';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { expectTalkOwnerRecovery, expectTalkReceiptRecovery, loseNextTalkReceipt, observeTalkOwnerRecovery } from '../../helpers/talk-receipt-recovery';
import { expectNearbyRefreshRecovery, expectNearbyStartRecovery, expectNearbyStopRecovery, holdNearbyReceipt, observeNearbyOwnerRecovery, expectNearbyOwnerRecovery } from '../../helpers/nearby-receipt-recovery';

test.describe('Pair-direct talk delivery over Gun mesh', () => {
  let browserTom: Browser;
  let browserJerry: Browser;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    browserTom = await chromium.launch({ headless: process.env.CI ? true : false, args: WEBRTC_CHROMIUM_ARGS });
    browserJerry = await chromium.launch({ headless: process.env.CI ? true : false, args: WEBRTC_CHROMIUM_ARGS });
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await browserTom?.close().catch(() => {});
    await browserJerry?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('delivers talk to receiver local Gun without server incoming-talks inbox', async () => {
    test.setTimeout(240_000);
    const title = `Pair-direct mesh talk ${Date.now()}`;

    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom P0');
    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry P0');
    let pageTom = tom.page;
    const pageJerry = jerry.page;

    try {
      await expect
        .poll(() => pageTom.evaluate(() => !!window.__iinpublic_app?.getApp?.()?.isDirectTalkDeliveryEnabled?.()))
        .toBe(true);
      await expect
        .poll(() => pageJerry.evaluate(() => !!window.__iinpublic_app?.getApp?.()?.isDirectTalkDeliveryEnabled?.()))
        .toBe(true);
      await expect
        .poll(() => pageTom.evaluate(() => !!window.__iinpublic_app?.getApp?.()?.isMeshTalkDeliveryEnabled?.()))
        .toBe(true);
      await expect
        .poll(() => pageJerry.evaluate(() => !!window.__iinpublic_app?.getApp?.()?.isMeshTalkDeliveryEnabled?.()))
        .toBe(true);

      await openCurrentChatroom(pageTom);
      await openCurrentChatroom(pageJerry);
      await afterSync();

      if (process.env.E2E_INJECT_NEARBY_RECEIPT_LOSS === '1' || process.env.E2E_INJECT_NEARBY_STOP_FAILURE === '1'
        || process.env.E2E_INJECT_NEARBY_START_RECEIPT_LOSS === '1') {
        const mode = await pageTom.evaluate(() => {
          const bridge = (window as any).__iinpublic_app.getApp().gunService.bridge;
          return { shared: Boolean(bridge.sharedWorker), dedicated: bridge.worker instanceof Worker && Boolean(navigator.locks) };
        });
        if (process.env.E2E_FORCE_DEDICATED_WORKER === '1') expect(mode.dedicated).toBe(true);
        else expect(mode.shared).toBe(true);
        const peerId = await pageJerry.evaluate(() => String((window as any).__iinpublic_app.getApp().currentUser.id));
        const list = () => pageTom.evaluate(() => ((window as any).__iinpublicNearbyV3?.()?.list ?? [])
          .map((entry: any) => entry.userId));
        await expect.poll(list, { timeout: 60_000 }).toContain(peerId);
        if (process.env.E2E_INJECT_NEARBY_RECEIPT_LOSS === '1') await expectNearbyRefreshRecovery(pageTom);
        if (process.env.E2E_INJECT_NEARBY_STOP_FAILURE === '1') await expectNearbyStopRecovery(pageTom);
        if (process.env.E2E_INJECT_NEARBY_START_RECEIPT_LOSS === '1') await expectNearbyStartRecovery(pageTom);
        await expect.poll(list, { timeout: 30_000 }).toContain(peerId);
      }

      if (process.env.E2E_NEARBY_OWNER_REPLACEMENT === '1') {
        const action = process.env.E2E_NEARBY_OWNER_ACTION === 'stop' ? 'stop'
          : process.env.E2E_NEARBY_OWNER_ACTION === 'refresh' ? 'refresh' : 'start';
        const mode = await pageTom.evaluate(() => {
          const bridge = (window as any).__iinpublic_app.getApp().gunService.bridge;
          return { shared: Boolean(bridge.sharedWorker), dedicated: bridge.worker instanceof Worker && Boolean(navigator.locks) };
        });
        if (process.env.E2E_FORCE_DEDICATED_WORKER === '1') expect(mode.dedicated).toBe(true);
        else expect(mode.shared).toBe(true);
        const userId = await pageTom.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id);
        const peerId = await pageJerry.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id);
        const survivor = await tom.context.newPage();
        if (process.env.E2E_FORCE_DEDICATED_WORKER === '1') {
          await survivor.addInitScript(() => Object.defineProperty(window, 'SharedWorker', { value: undefined, configurable: true }));
        }
        await gotoAppReady(survivor, webAppURLStableChatroom());
        await expect.poll(() => survivor.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id)).toBe(userId);
        await expect.poll(() => survivor.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.state()),
          { timeout: 30_000 }).toBe('running');
        await holdNearbyReceipt(pageTom, action);
        await expect.poll(() => pageTom.evaluate(() => (window as any).__nearbyOwnerIntent), { timeout: 60_000 }).not.toBe('');
        const intentId = await pageTom.evaluate(() => (window as any).__nearbyOwnerIntent);
        await observeNearbyOwnerRecovery(survivor, intentId, action);
        await pageTom.close();
        pageTom = survivor;
        await expectNearbyOwnerRecovery(pageTom, process.env.E2E_FORCE_DEDICATED_WORKER === '1');
        if (action === 'stop') {
          expect(await pageTom.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.state())).toBe('stopped');
          await pageTom.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.start());
        }
        await expect.poll(() => pageTom.evaluate(() => ((window as any).__iinpublicNearbyV3?.()?.list ?? [])
          .map((entry: any) => entry.userId)), { timeout: 60_000 }).toContain(peerId);
      }

      await createSimpleFlowTalk(pageTom, title, 'Yes', 'No', { isPublic: false });
      await goToChatrooms(pageTom);
      await openCurrentChatroom(pageTom);
      await afterSync();
      const replaceOwner = process.env.E2E_TALK_OWNER_REPLACEMENT === '1';
      if (process.env.E2E_INJECT_TALK_RECEIPT_LOSS === '1' || replaceOwner) {
        const worker = await pageTom.evaluate(() => {
          const bridge = (window as any).__iinpublic_app.getApp().gunService.bridge;
          return { shared: Boolean(bridge.sharedWorker), dedicated: bridge.worker instanceof Worker && Boolean(navigator.locks) };
        });
        if (process.env.E2E_FORCE_DEDICATED_WORKER === '1') expect(worker.dedicated).toBe(true);
        else expect(worker.shared).toBe(true);
        await loseNextTalkReceipt(pageTom, replaceOwner);
      }
      if (replaceOwner) {
        const userId = await pageTom.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id);
        const survivor = await tom.context.newPage();
        if (process.env.E2E_FORCE_DEDICATED_WORKER === '1') {
          await survivor.addInitScript(() => Object.defineProperty(window, 'SharedWorker', { value: undefined, configurable: true }));
        }
        await gotoAppReady(survivor, webAppURLStableChatroom());
        await expect.poll(() => survivor.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id))
          .toBe(userId);
        const broadcast = clickBroadcastUntilBulkAck(pageTom).catch(() => {});
        await expect.poll(() => pageTom.evaluate(() => (window as any).__lostTalkReceipt), { timeout: 60_000 }).not.toBe('');
        const intentId = await pageTom.evaluate(() => (window as any).__lostTalkReceipt);
        await observeTalkOwnerRecovery(survivor, intentId);
        await pageTom.close();
        pageTom = survivor;
        await broadcast;
        await expectTalkOwnerRecovery(pageTom, process.env.E2E_FORCE_DEDICATED_WORKER === '1');
      } else await clickBroadcastUntilBulkAck(pageTom);

      const jerryId = await pageJerry.evaluate(() =>
        String(window.__iinpublic_app?.getApp?.()?.currentUser?.id || ''),
      );
      expect(jerryId).toBeTruthy();

      await waitForIncomingTalkClusterOnLocalGun(pageJerry, title, { timeout: 60_000, polling: 500 });
      const talkId = await findIncomingTalkIdByTitle(pageJerry, title);
      if (process.env.E2E_INJECT_TALK_RECEIPT_LOSS === '1') {
        await expectTalkReceiptRecovery(pageTom, pageJerry, title);
      }
      if (replaceOwner) {
        await expect.poll(() => pageJerry.evaluate(async (expected) => {
          const rows = await (window as any).__iinpublic_app.getApp().getLocalIncomingClustersForE2e();
          return rows.filter((row: any) => String(row.title || '') === expected).length;
        }, title), { timeout: 60_000 }).toBe(1);
      }

      // The receiver's durable write ACK clears the author's encrypted local outbox. Ordinary
      // Talk bodies never enter the hub mailbox, and each endpoint remains within K=12 links.
      await expect.poll(() => pageTom.evaluate(async (tid) => {
        const app = window.__iinpublic_app?.getApp?.();
        const envelope = await app?.gunService?.getPrivate?.('directTalkDeliveryOutbox');
        try {
          const entries = JSON.parse(String(envelope?.entriesJson || '[]'));
          return Array.isArray(entries) && entries.some((entry: any) => entry?.talkId === tid);
        } catch {
          return true;
        }
      }, talkId), { timeout: 15_000, message: 'author outbox should clear only after receiver persistence' })
        .toBe(false);
      const mailboxDiagnostics = await pageTom.request.get(`${gunBaseURL()}/api/mailbox-diagnostics`);
      expect(mailboxDiagnostics.ok()).toBe(true);
      const mailboxState = await mailboxDiagnostics.json() as { queueSizes?: Record<string, number> };
      expect(mailboxState.queueSizes?.[jerryId] ?? 0).toBe(0);
      for (const page of [pageTom, pageJerry]) {
        expect(await page.evaluate(() =>
          Number(window.__iinpublic_app?.getApp?.()?.peerMeshService?.getDiagnostics?.()?.neighborCount || 0),
        )).toBeLessThanOrEqual(12);
      }

      const meshMode = isMeshTalkDeliveryE2e();
      const directDeliveryGraph = await pageJerry.evaluate(async (receiverId) => {
        const app = window.__iinpublic_app?.getApp?.();
        const gun = app?.gunService?.getGun?.();
        if (!gun) {
          return {
            offerCount: 0,
            offersWithBody: 0,
            localOwnerEnvelopeCount: 0,
            publicOwnerEnvelopeCount: 0,
            legacyOwnerIndexCount: 0,
            legacyIndexCount: 0,
            announcementCount: 0,
            legacyRoomTalkCount: 0,
          };
        }
        const collect = (root: any) =>
          new Promise<any[]>((resolve) => {
            const rows: any[] = [];
            const ref = root.map();
            ref.once((raw: unknown, key: string) => {
              if (raw && key && !key.startsWith('_')) rows.push(raw);
            });
            setTimeout(() => {
              try {
                ref.off();
              } catch {
                /* ignore */
              }
              resolve(rows);
            }, 500);
          });
        const offers = await collect(gun.get('peerTalkOffers').get(receiverId));
        const ownerPub = String(app?.gunService?.getStoredPair?.()?.pub || receiverId);
        const publicOwnerEnvelope = await new Promise<any>((resolve) => {
          gun.get(`users/${encodeURIComponent(ownerPub)}/incomingTalkClusters`).once((raw: unknown) => resolve(raw));
        });
        const envelopeCount = (value: any) => {
          try {
            const rows = JSON.parse(String(value?.clustersJson || '[]'));
            return Array.isArray(rows) ? rows.length : 0;
          } catch {
            return 0;
          }
        };
        // The incoming list is built from the receiver's own device graph (OPEN-106 step 2e iv);
        // the private rows envelope it replaced is erased.
        const localOwnerEnvelopeCount = ((await app?.getLocalIncomingClustersForE2e?.()) ?? []).length;
        const legacyOwnerIndex = await collect(gun.get('ownerIncomingTalkIndex').get(receiverId));
        const legacyIndex = await collect(gun.get('incomingTalksByUser').get(receiverId));
        const announcements = await collect(gun.get('chatrooms').get('global').get('announcements'));
        const legacyRoomTalks = await collect(gun.get('chatrooms').get('global').get('talks'));
        return {
          offerCount: offers.length,
          offersWithBody: offers.filter((offer) => !!offer?.talkData).length,
          localOwnerEnvelopeCount,
          publicOwnerEnvelopeCount: envelopeCount(publicOwnerEnvelope),
          legacyOwnerIndexCount: legacyOwnerIndex.length,
          legacyIndexCount: legacyIndex.length,
          announcementCount: announcements.length,
          legacyRoomTalkCount: legacyRoomTalks.length,
        };
      }, jerryId);
      if (meshMode) {
        expect(directDeliveryGraph.offerCount).toBe(0);
        expect(directDeliveryGraph.offersWithBody).toBe(0);
        expect(directDeliveryGraph.announcementCount).toBe(0);
      } else {
        expect(directDeliveryGraph.offerCount).toBeGreaterThan(0);
        expect(directDeliveryGraph.offersWithBody).toBe(0);
        expect(directDeliveryGraph.announcementCount).toBeGreaterThan(0);
      }
      expect(directDeliveryGraph.localOwnerEnvelopeCount).toBeGreaterThan(0);
      expect(directDeliveryGraph.publicOwnerEnvelopeCount).toBe(0);
      expect(directDeliveryGraph.legacyOwnerIndexCount).toBe(0);
      expect(directDeliveryGraph.legacyIndexCount).toBe(0);
      expect(directDeliveryGraph.legacyRoomTalkCount).toBe(0);

      await pageJerry.click('.nav-btn[data-view="talks"]');
      await waitForTabActive(pageJerry, 'talks');
      await afterSync();
      await expect(pageJerry.locator('.talk-list-item[data-role="incoming"]', { hasText: title })).toBeVisible({
        timeout: 15_000,
      });

      const talkData = await pageJerry.evaluate(async (id) => {
        const app = window.__iinpublic_app?.getApp?.();
        return app?.talkService?.getTalkWithRetry?.(id, { attempts: 30, gapMs: 250 }) ?? null;
      }, talkId);
      expect(talkData).toBeTruthy();
      const matchAnswerId = String(talkData.questions?.[0]?.answers?.[0]?.id || '');
      expect(matchAnswerId).toBeTruthy();

      await completeTalkInAppByAnswerIds(pageJerry, talkId, talkData, [matchAnswerId], 'match');

      const tomId = await pageTom.evaluate(() =>
        String(window.__iinpublic_app?.getApp?.()?.currentUser?.id || ''),
      );
      const pairId = [tomId, jerryId].sort().join('__');
      await expect
        .poll(
          () =>
            pageTom.evaluate(
              async ({ p, t }) => {
                const app = window.__iinpublic_app?.getApp?.();
                const gun = app?.gunService?.getGun?.();
                if (!gun) return { pairResponses: 0, legacyResponses: 0, encryptedResponses: 0, plaintextLeaks: 0 };
                const collect = (root: any) =>
                  new Promise<any[]>((resolve) => {
                    const rows: any[] = [];
                    const ref = root.map();
                    ref.once((raw: unknown, key: string) => {
                      if (raw && key && !key.startsWith('_')) rows.push(raw);
                    });
                    setTimeout(() => {
                      try {
                        ref.off();
                      } catch {
                        /* ignore */
                      }
                      resolve(rows);
                    }, 500);
                  });
                const pairResponses = await collect(gun.get('pairTalkResponses').get(p).get(t));
                const legacyResponses = await collect(gun.get(`talks/${t}`).get('responses'));
                const plaintextLeaks = pairResponses.filter((row) => {
                  const raw = JSON.stringify(row);
                  return Boolean(row?.answers || row?.responderName || row?.authorName || raw.includes('Yes'));
                }).length;
                return {
                  pairResponses: pairResponses.length,
                  legacyResponses: legacyResponses.length,
                  encryptedResponses: pairResponses.filter(
                    (row) => row?.encryption === 'sea-ecdh-v1' && typeof row?.payloadCiphertext === 'string',
                  ).length,
                  plaintextLeaks,
                };
              },
              { p: pairId, t: talkId },
            ),
          { timeout: 20_000, intervals: [500, 1000] },
        )
        .toEqual(
          meshMode
            ? { pairResponses: 0, legacyResponses: 0, encryptedResponses: 0, plaintextLeaks: 0 }
            : { pairResponses: 1, legacyResponses: 0, encryptedResponses: 1, plaintextLeaks: 0 },
        );
    } finally {
      await tom.context.close().catch(() => {});
      await jerry.context.close().catch(() => {});
    }
  });
});
