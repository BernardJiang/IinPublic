/**
 * OPEN-40 Nearby + Places navigation. The geographic hierarchy is deliberately absent: the list
 * contains only Community-created Places; Nearby people are shown directly and the map shades no
 * locally derived Nearby cell.
 */
import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { afterNav, afterSync } from '../../helpers/timing';
import { webBaseURL } from '../../helpers/ports';
import { clickAppBarActionAt } from '../../helpers/list-row-actions';

test.describe('Nearby and Places list/map views', () => {
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  test.beforeAll(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: 900, height: 1100 }, deviceScaleFactor: 1, hasTouch: true });
    page = await context.newPage();
    await page.route('https://tiles.openfreemap.org/styles/liberty*', async (route) => {
      await route.fulfill({
        contentType: 'application/json',
        json: {
          version: 8,
          sources: {},
          layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef2f7' } }],
        },
      });
    });
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
    // The interactive shell is ready before Nearby finishes its initial source setup. Wait for
    // that setup before installing the synthetic map source used by these cases.
    await page.waitForFunction(() => (window as any).__iinpublicStartupMetrics?.phases?.initialSyncComplete !== undefined, null, { timeout: 60_000 });
    await afterSync();
  });

  test.afterAll(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  const openList = async (): Promise<void> => {
    await page!.locator('.nav-btn[data-view="chatrooms"]').click();
    await afterNav();
    if (await page!.locator('#back-to-chatrooms').isVisible().catch(() => false)) {
      await page!.locator('#back-to-chatrooms').click();
      await afterNav();
    }
    await clickAppBarActionAt(page, '[data-testid="chatroom-list-view-btn"]');
  };

  test('list exposes no synthetic Nearby room or Global/tree/capacity shards', async () => {
    await openList();
    const currentRoomId = await page!.evaluate(() =>
      (window as any).__iinpublic_app?.getApp?.()?.getCurrentChatroomId?.() || '');
    expect(currentRoomId).toMatch(/^nearby-v3$/);

    await expect(page!.locator(`.chatroom-item[data-chatroom-id="${currentRoomId}"]`)).toHaveCount(0);
    await expect(page!.locator('[data-testid="nearby-people-section"]')).toBeVisible();
    await expect(page!.locator('.chatroom-item[data-chatroom-id="global"]')).toHaveCount(0);
    await expect(page!.locator('.chatroom-item[data-chatroom-id^="tile_"]')).toHaveCount(0);
    await expect(page!.locator('.chatroom-item[data-chatroom-id*="_part_"]')).toHaveCount(0);
    await expect(page!.locator('.chatroom-expand-icon')).toHaveCount(0);
  });

  test('map focuses on me without a shaded Nearby area or retired tile travel', async () => {
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toBeVisible();
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    // Nearby is my own list, not an area: nothing is shaded (§3.7 "Map, list and headcounts").
    await expect(map).not.toHaveAttribute('data-nearby-area-visible', 'true');
    await expect(page!.locator('#chatroom-map-status')).not.toContainText('shaded Nearby area');
    await expect(page!.locator('#return-home-btn')).toBeHidden();

    const box = (await map.boundingBox())!;
    await page!.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(map).not.toHaveAttribute('data-selected-tile', /.+/);
    await expect(map.locator('[data-testid="map-tile-card"]')).toHaveCount(0);
  });

  test('daily track labels approximate and partial coverage and clears when disabled', async () => {
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    await page!.evaluate(() => {
      (window as any).__iinpublic_app.getApp().uiManager.setMapDailyTrackSource({
        dateLabel: 'Track date', partialText: 'Partial track', approximateText: 'Approximate area',
        summaryText: ({ durationMs, distanceMeters }: { durationMs: number; distanceMeters: number }) =>
          `${durationMs / 60_000} min · ${Math.round(distanceMeters)} m`,
        load: async (from: number) => ({
          complete: false,
          points: [true, true, false].map((precise, i) => ({
            eventId: String(i), when: from + i * 60_000, latitude: 32.71 + i / 1_000, longitude: -117.16, precise, accuracy: 10,
          })),
        }),
      });
    });
    await expect(map).toHaveAttribute('data-track-point-count', '3');
    await expect(map.getByLabel('Track date')).toBeVisible();
    await expect(map.locator('.chatroom-map-track-coverage')).toHaveText('1 min · 111 m · Partial track · Approximate area');
    await page!.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.setMapDailyTrackSource(null));
    await expect(map).toHaveAttribute('data-track-point-count', '0');
    await expect(map.getByLabel('Track date')).toHaveCount(0);
    await expect(map.locator('.chatroom-map-track-coverage')).toHaveCount(0);
  });

  test('center on me keeps bottom navigation responsive', async () => {
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    await page!.evaluate(() => {
      (window as any).__iinpublic_app.getApp().uiManager.setMapUserDotSource({
        selfPoint: { latitude: 32.715, longitude: -117.16, precisionMeters: 400 },
        selfTraveler: true,
        load: async () => ({ dots: [], density: [] }),
      });
    });
    await map.locator('.chatroom-map-locate-self').click();
    await page!.locator('.nav-btn[data-view="settings"]').click({ timeout: 2_000 });
    await expect(page!.locator('.nav-btn[data-view="settings"]')).toHaveClass(/active/);
  });

  test('a picture of the world, then of my last view, stands in while the map starts', async () => {
    const map = page!.locator('[data-testid="chatroom-map"]');
    const cover = page!.locator('[data-testid="chatroom-map-cover"]');
    const saved = () => page!.evaluate(() => JSON.parse((window as any).__iinpublic_collection('settings')?.iinpublic_map_view || 'null'));
    const camera = () => map.evaluate((element) => {
      const live = (element as any).__iinpublicMap;
      return live ? { lng: live.getCenter().lng, zoom: live.getZoom() } : null;
    });
    await page!.evaluate(() => (window as any).__iinpublic_collection_edit('settings', { remove: ['iinpublic_map_view'] }));
    // The start-up copy too (core-storage.ts), and no map left to take a new picture.
    await page!.evaluate(() => localStorage.removeItem('iinpublic_map_view'));
    await page!.reload();
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    await expect(cover).toHaveAttribute('data-view', 'world');
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    await expect(cover).toHaveCount(0, { timeout: 20_000 });

    // Every place the map comes to rest is kept (at most one picture in 10 s).
    await page!.waitForTimeout(10_000);
    await map.evaluate((element) => (element as any).__iinpublicMap.jumpTo({ center: [-117.16, 32.7], zoom: 6 }));
    await expect.poll(async () => (await saved())?.zoom, { timeout: 20_000 }).toBeCloseTo(6, 1);
    expect((await saved()).picture).toMatch(/^data:image\/jpeg;base64,.{200,}/);

    await page!.reload();
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    await expect(cover).toHaveAttribute('data-view', 'saved');
    await expect.poll(camera, { timeout: 20_000 }).not.toBeNull();
    await expect(cover).toHaveCount(0, { timeout: 20_000 });
    // The map behind it stands there too, not on the world, while my list is still loading.
    expect((await camera())?.zoom).toBeCloseTo(6, 1);

    // "Center on me" while the saved view still stands: the map stays with me. With an empty list it
    // jumped out to the whole world up to 8 s after the map had started.
    await page!.evaluate(() => {
      (window as any).__iinpublic_app.getApp().uiManager.setMapUserDotSource({
        selfPoint: { latitude: 32.715, longitude: -117.16, precisionMeters: 400 },
        selfTraveler: true,
        load: async () => ({ dots: [], density: [] }),
      });
    });
    await map.locator('.chatroom-map-locate-self').click();
    await expect.poll(async () => (await camera())?.zoom).toBeGreaterThan(10);
    await page!.waitForTimeout(8_500); // longer than the saved view is kept: nothing may move the map
    expect((await camera())?.zoom).toBeGreaterThan(10);
  });

  test('leaving before the map has started drops it, and coming back starts it again', async () => {
    const map = page!.locator('[data-testid="chatroom-map"]');
    const live = () => map.evaluate((element) => Boolean((element as any).__iinpublicMap));
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    // Runs before the file's own style route: the style stays on its way until released.
    const hold = async (route: any) => { await held; await route.fallback(); };
    await page!.reload();
    await openList();
    // The map saved on this device would start without waiting for the style.
    await page!.evaluate(() => new Promise((done) => { indexedDB.deleteDatabase('iinpublic-map').onsuccess = done; }));
    await page!.route('https://tiles.openfreemap.org/styles/liberty*', hold);
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    await expect.poll(live, { timeout: 20_000 }).toBe(true);
    await page!.locator('.nav-btn[data-view="settings"]').click();
    await expect.poll(live).toBe(false);
    await expect(map.locator('canvas')).toHaveCount(0);

    release();
    await page!.unroute('https://tiles.openfreemap.org/styles/liberty*', hold);
    await page!.locator('.nav-btn[data-view="chatrooms"]').click();
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    await expect(page!.locator('[data-testid="chatroom-map-cover"]')).toHaveCount(0, { timeout: 20_000 });
    await expect(map.locator('canvas').first()).toBeVisible();
  });

  test('a map nobody can see draws nothing, and draws again once it is shown', async () => {
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    const frames = () => page!.evaluate(() => (window as any).__mapFrames as number);
    const askForFrame = () => map.evaluate((element) => (element as any).__iinpublicMap.triggerRepaint());
    await map.evaluate((element) => {
      (window as any).__mapFrames = 0;
      (element as any).__iinpublicMap.on('render', () => { (window as any).__mapFrames += 1; });
    });
    await expect.poll(async () => { await askForFrame(); return frames(); }, { timeout: 20_000 }).toBeGreaterThan(0);

    await page!.locator('.nav-btn[data-view="settings"]').click();
    await expect(map).toBeHidden();
    const hiddenAt = await frames();
    for (let i = 0; i < 5; i += 1) {
      await askForFrame();
      await page!.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    }
    expect(await frames()).toBe(hiddenAt);

    await page!.locator('.nav-btn[data-view="chatrooms"]').click();
    await expect(map).toBeVisible();
    await expect.poll(frames).toBeGreaterThan(hiddenAt);
  });

  test('broadcast event handlers animate the map and core exchange updates change match badges', async () => {
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    // Deterministic public points; exercise the real app/UI handlers without a second device.
    await page!.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const point = { latitude: 32.715, longitude: -117.16, precisionMeters: 400 };
      app.uiManager.setMapUserDotSource({
        selfPoint: point, selfTraveler: true,
        isCandidate: () => true,
        load: async () => ({ dots: [{ ...point, userId: 'map-eve', traveler: false }], density: [] }),
      });
    });
    await expect(map.locator('[data-testid="map-user-dot-self"]')).toHaveCount(1);
    await expect(map.locator('[data-testid="map-user-dot-room"]')).toHaveCount(1);

    await page!.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      app.startNearbyBroadcastProgress(app.getCurrentChatroomId(), ['map-qa-talk'], 1, ['map-eve']);
    });
    await expect(map.locator('[data-direction="outgoing"]')).toHaveCount(1);
    await page!.evaluate(() => {
      (window as any).__iinpublic_app.getApp().uiManager.displayIncomingTalk({
        id: 'map-incoming', title: 'Map test', authorName: 'Eve', type: 'tag',
        questionCount: 0, timestamp: new Date().toISOString(), isOwnTalk: false,
        fullTalk: { authorId: 'map-eve' },
      });
    });
    await expect(map.locator('[data-direction="incoming"]')).toHaveCount(1);
    await expect(map.locator('[data-event-id]')).toHaveCount(0, { timeout: 5_000 });

    await page!.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      app.recordLocalTalkExchange('map-eve', 'Eve', 'map-qa-talk', { title: 'Map test', type: 'tag' }, 'match');
    });
    await expect(map.locator('[data-user-id="map-eve"][data-match-count="1"]')).toHaveCount(1);
    await expect.poll(() => page!.evaluate(async () => {
      const records = await (window as any).__iinpublic_app.getApp().gunService.getBridge().core({ name: 'exchanges.snapshot' });
      return records.some((record: any) => record.peerId === 'map-eve' && record.outcome === 'match');
    })).toBe(true);
    // Loading/recording matches is data hydration, not another incoming broadcast animation.
    await expect(map.locator('[data-event-id]')).toHaveCount(0);
    await page!.evaluate(() => {
      (window as any).__iinpublic_app.getApp().recordLocalTalkExchange(
        'map-eve', 'Eve', 'map-qa-talk', { title: 'Map test', type: 'tag' }, 'mismatch',
      );
    });
    await expect(map.locator('[data-match-count]')).toHaveCount(0);
  });

  test('map nodes open Me and relationships; exchange lines open focused Talks and return to the same map', async () => {
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toHaveClass(/maplibregl-map/);
    await page!.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const point = { latitude: 32.715, longitude: -117.16, precisionMeters: 400 };
      app.uiManager.setMapUserDotSource({
        selfPoint: point, selfTraveler: true, isCandidate: (dot: any) => dot.userId === 'map-eve',
        load: async () => ({ dots: ['map-eve', 'map-stranger'].map((userId) => ({ ...point, userId, traveler: false })), density: [] }),
      });
      app.recordLocalTalkExchange('map-eve', 'Eve', 'map-qa-talk', { title: 'Map shared talk', type: 'flow' }, 'mismatch');
      (window as any).__iinpublic_collection_edit('myTalks', { set: {
        'map-qa-talk': { title: 'Map shared talk', type: 'flow', role: 'created', timestamp: new Date().toISOString(), fullTalk: { id: 'map-qa-talk', title: 'Map shared talk', type: 'flow', questions: [], status: 'active' } },
        'map-unrelated': { title: 'Unrelated map talk', type: 'flow', role: 'created', timestamp: new Date().toISOString(), fullTalk: { id: 'map-unrelated', title: 'Unrelated map talk', type: 'flow', questions: [], status: 'active' } },
      } });
    });
    // The camera must stand still before the next command: a tap on zoom while "center on me" is
    // still moving (500 ms) ends it halfway.
    const cameraStill = () => expect.poll(() => map.evaluate((element) => (element as any).__iinpublicMap.isMoving())).toBe(false);
    await map.locator('.chatroom-map-locate-self').click();
    await cameraStill();
    for (let i = 0; i < 4; i++) {
      await map.locator('.maplibregl-ctrl-zoom-in').click();
      await cameraStill();
    }
    const line = map.locator('[data-testid="map-talk-line-label"][data-peer-id="map-eve"]');
    await expect(line).toBeVisible();
    await expect(line).toHaveText('1 Talk');
    await expect(map.locator('[data-testid="map-talk-line"]')).toHaveCount(1);
    const self = map.locator('[data-testid="map-user-dot-self"]');
    const peer = map.locator('[data-testid="map-user-dot-room"][data-user-id="map-eve"]');
    const before = await peer.boundingBox();

    // One tap on my star opens Me, one on a person their page: no card in between (owner 2026-12-25).
    await self.click();
    await expect(page!.locator('.nav-btn[data-view="me"]')).toHaveClass(/active/);
    await page!.locator('#graph-back-btn').click();
    await expect(map).toBeVisible();
    await expect.poll(async () => {
      const box = await peer.boundingBox();
      return box && before ? Math.abs(box.x - before.x) + Math.abs(box.y - before.y) : Infinity;
    }).toBeLessThan(3);

    await peer.click();
    await expect(page!.locator('.nav-btn[data-view="contacts"]')).toHaveClass(/active/);
    await expect(page!.locator('#peer-detail-overlay')).toBeVisible();
    expect(await page!.evaluate(() => ((window as any).__iinpublic_app.getApp().currentUser?.knownPeople ?? [])
      .some((person: any) => person.userId === 'map-eve'))).toBe(false);
    await page!.locator('#back-from-peer-detail').click();
    await expect(map).toBeVisible();
    await expect(page!.locator('#peer-detail-overlay')).toBeHidden();

    // Double-click the actual broad SVG line target, away from its label and endpoint dots.
    const point = await map.locator('[data-testid="map-talk-line"][data-peer-id="map-eve"]').evaluate((element) => {
      const bounds = element.closest('svg')!.getBoundingClientRect();
      const x1 = Number(element.getAttribute('x1')); const x2 = Number(element.getAttribute('x2'));
      const y1 = Number(element.getAttribute('y1')); const y2 = Number(element.getAttribute('y2'));
      return { x: bounds.left + x1 + (x2 - x1) * 0.35, y: bounds.top + y1 + (y2 - y1) * 0.35 };
    });
    await page!.mouse.dblclick(point.x, point.y);
    await expect(page!.locator('.nav-btn[data-view="talks"]')).toHaveClass(/active/);
    await expect(page!.locator('#talks-focus-chip')).toContainText('With map-eve');
    await expect(page!.locator('#talks-list')).toContainText('Map shared talk');
    await expect(page!.locator('#talks-list')).not.toContainText('Unrelated map talk');
    await page!.locator('#graph-back-btn').click();
    await expect(map).toBeVisible();
    await expect(line).toBeVisible();
    await expect.poll(async () => {
      const box = await peer.boundingBox();
      return box && before ? Math.abs(box.x - before.x) + Math.abs(box.y - before.y) : Infinity;
    }).toBeLessThan(3);

    // The same on a phone, also for someone outside my Nearby.
    await page!.setViewportSize({ width: 390, height: 844 });
    await self.tap();
    await expect(page!.locator('.nav-btn[data-view="me"]')).toHaveClass(/active/);
    await page!.locator('#graph-back-btn').click();
    await map.locator('[data-user-id="map-stranger"][data-testid="map-user-dot-other"]').tap();
    await expect(page!.locator('#peer-detail-overlay')).toBeVisible();
    await page!.locator('#back-from-peer-detail').click();
    await expect(map).toBeVisible();
    // The legend shows for 6 s of each visit to the map: a new visit, so that it is there now.
    await clickAppBarActionAt(page!, '#chatroom-list-view-btn');
    await clickAppBarActionAt(page!, '#chatroom-map-view-btn');
    const legend = map.locator('.chatroom-map-user-legend');
    await expect(legend).toBeVisible();
    await line.tap();
    // The panel has the bottom of the map to itself: neither the legend nor the credits lie over it.
    await expect(legend).toBeHidden();
    const openTalks = page!.locator('[data-testid="map-connection-open"]');
    expect(await openTalks.locator('xpath=..').evaluate((panel) => {
      const box = panel.getBoundingClientRect();
      return [0.05, 0.5, 0.95].flatMap((x) => [0.1, 0.5, 0.9].map((y) => [x, y] as const))
        .every(([x, y]) => panel.contains(document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)));
    })).toBe(true);
    await openTalks.tap();
    await expect(page!.locator('#talks-focus-chip')).toBeVisible();
    await page!.locator('#talks-focus-chip .focus-chip-clear').click();
    await expect(page!.locator('#talks-focus-chip')).toBeHidden();
    await expect(page!.locator('#talks-list')).toContainText('Unrelated map talk');
    await page!.setViewportSize({ width: 900, height: 1100 });
  });

  test('the map holds everyone on my list; people close together are one icon that opens as I zoom', async () => {
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    await page!.evaluate(() => {
      const point = { latitude: 32.7157, longitude: -117.1611, precisionMeters: 1000 };
      // Two in my square; three in Los Angeles, of whom two share one point.
      const list = [
        { ...point, userId: 'near-1' }, { ...point, userId: 'near-2' },
        { ...point, latitude: 34.05, longitude: -118.24, userId: 'la-1' }, { ...point, latitude: 34.05, longitude: -118.24, userId: 'la-2' },
        { ...point, latitude: 34.1, longitude: -118.3, userId: 'la-3' },
      ].map((dot) => ({ ...dot, traveler: false }));
      const visited = [{ latitude: 33.4, longitude: -117.6, precisionMeters: 10_000 }];
      (window as any).__iinpublic_app.getApp().uiManager.setMapUserDotSource({
        selfPoint: point, selfTraveler: false, isCandidate: () => true,
        listPoints: () => list, load: async () => ({ dots: list, density: [], visited }),
      });
    });
    await map.locator('.chatroom-map-locate-self').click();
    const counts = () => map.locator('[data-testid="map-user-dot-room"]').evaluateAll((dots) => dots.map((dot) => Number((dot as HTMLElement).dataset.count)).sort());
    // Everyone fits: two beside my star, three in Los Angeles, and nobody off the screen.
    await expect.poll(counts, { timeout: 10_000 }).toEqual([2, 3]);
    const frame = (await map.boundingBox())!;
    for (const dot of await map.locator('.chatroom-map-user-dot:not(.chatroom-map-user-legend-swatch)').all()) {
      const box = (await dot.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(frame.x);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
      expect(box.y).toBeGreaterThanOrEqual(frame.y);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
    }
    // A city someone once came to has a mark of its own, and the legend says what it is.
    await expect(map.getByTestId('map-visited-city')).toHaveCount(1);
    await expect(map.locator('.chatroom-map-user-legend')).toContainText('Someone has been in this city');

    // A tap on the crowd looks closer until its people stand apart; those at one point are listed.
    await map.locator('[data-testid="map-user-dot-room"][data-count="3"]').click();
    // (The two in my square now stand apart on its border, off this screen.)
    await expect.poll(counts, { timeout: 10_000 }).toEqual([1, 1, 1, 2]);
    await map.locator('[data-testid="map-user-dot-room"][data-count="2"]').click();
    const names = map.locator('[data-testid="map-people-list"] [data-testid="map-person"]');
    await expect(names).toHaveCount(2);
    await names.first().click();
    await expect(page!.locator('#peer-detail-overlay')).toBeVisible();
    await page!.locator('#back-from-peer-detail').click();
    await expect(map).toBeVisible();
    // My position button: the whole list again.
    await map.locator('.chatroom-map-locate-self').click();
    await expect.poll(counts, { timeout: 10_000 }).toEqual([2, 3]);
  });

  test('I am at the centre of the map, with my list in view, and it follows me when I move', async () => {
    // Spec 39 phones (2026-12-12): the fit put me off-centre, and after a location update my star
    // and cell box left the screen because the camera stayed where I had been.
    await openList();
    await page!.locator('[data-testid="chatroom-map-view-btn"]').click();
    const map = page!.locator('[data-testid="chatroom-map"]');
    await expect(map).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
    const place = (lat: number, lng: number) => page!.evaluate(([la, ln]) => {
      const list = [{ latitude: la + 0.01, longitude: ln + 0.02, precisionMeters: 1000 }, { latitude: la + 0.015, longitude: ln + 0.01, precisionMeters: 1000 }];
      (window as any).__iinpublic_app.getApp().uiManager.setMapUserDotSource({
        selfPoint: { latitude: la, longitude: ln, precisionMeters: 1000 },
        selfGpsPoint: { latitude: la, longitude: ln },
        selfTraveler: false,
        listPoints: () => list,
        load: async () => ({ dots: [], density: [] }),
      });
    }, [lat, lng] as const);
    const offCentre = async (): Promise<number> => {
      const box = (await map.boundingBox())!;
      const star = await map.locator('[data-testid="map-user-dot-self"]').boundingBox();
      if (!star) return Infinity;
      return Math.hypot(star.x + star.width / 2 - (box.x + box.width / 2), star.y + star.height / 2 - (box.y + box.height / 2));
    };
    await place(32.91, -117.14);
    // The test before zoomed by hand; "center on me" hands the view back to the default.
    await map.locator('.chatroom-map-locate-self').click();
    await expect.poll(offCentre, { timeout: 10_000 }).toBeLessThan(30);
    await place(32.7157, -117.1611);
    await expect.poll(offCentre, { timeout: 10_000 }).toBeLessThan(30);
    // The ideal view (owner 2026-12-12): me at the centre and my 1 km cell's box about 2/3 of the
    // screen, so the people in my cell stand on its edges (three phones on one desk showed a city).
    const boxShare = async (): Promise<number> => {
      const zoom = Number(await map.getAttribute('data-map-zoom'));
      const box = (await map.boundingBox())!;
      const metersPerPixel = 40_075_016.686 * Math.cos(32.712 * Math.PI / 180) / (512 * 2 ** zoom);
      return (1000 / metersPerPixel) / Math.min(box.width, box.height);
    };
    const sameCell = (me: { latitude: number; longitude: number }, neighbours = 2) => page!.evaluate(([gps, count]) => {
      const near = Array.from({ length: count }, () => ({ latitude: 32.712001, longitude: -117.163947, precisionMeters: 1000 }));
      (window as any).__iinpublic_app.getApp().uiManager.setMapUserDotSource({
        selfPoint: { latitude: 32.712001, longitude: -117.163947, precisionMeters: 1000 },
        selfGpsPoint: gps, selfTraveler: false, listPoints: () => near,
        load: async () => ({ dots: [], density: [] }),
      });
    }, [me, neighbours] as const);
    await sameCell({ latitude: 32.712001, longitude: -117.163947 });
    await expect.poll(boxShare, { timeout: 10_000 }).toBeGreaterThan(0.55);
    expect(await boxShare()).toBeLessThan(0.8);
    await expect.poll(offCentre, { timeout: 10_000 }).toBeLessThan(30);
    // Near the edge of my cell (and someone else arrives, so the view refits): still at the
    // centre, and the whole box stays on the screen.
    await sameCell({ latitude: 32.7157, longitude: -117.1611 }, 3);
    await expect.poll(offCentre, { timeout: 10_000 }).toBeLessThan(30);
    await expect.poll(boxShare, { timeout: 10_000 }).toBeLessThan(0.6);
    const defaultShare = await boxShare();

    // Moved by hand, the map stays where the user put it, even when the list changes...
    const box = (await map.boundingBox())!;
    await page!.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page!.mouse.down();
    await page!.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2 + 120, { steps: 8 });
    await page!.mouse.up();
    await expect.poll(offCentre, { timeout: 5_000 }).toBeGreaterThan(150);
    await sameCell({ latitude: 32.7157, longitude: -117.1611 }, 4);
    await page!.waitForTimeout(1_000);
    expect(await offCentre()).toBeGreaterThan(150);
    // ...until "center on me" brings the default view back: me at the centre, my whole cell.
    await map.locator('.chatroom-map-locate-self').click();
    await expect.poll(offCentre, { timeout: 10_000 }).toBeLessThan(30);
    expect(Math.abs(await boxShare() - defaultShare)).toBeLessThan(0.05);

    // On the move (a car): I cross into the next cell, only ~400 m on; the view refits to it.
    await page!.evaluate(() => {
      const cell = { latitude: 32.721001, longitude: -117.163947, precisionMeters: 1000 };
      (window as any).__iinpublic_app.getApp().uiManager.setMapUserDotSource({
        selfPoint: cell, selfGpsPoint: { latitude: 32.7193, longitude: -117.1611 }, selfTraveler: false,
        // The same list as before: only my cell changes.
        listPoints: () => Array.from({ length: 4 }, () => ({ latitude: 32.712001, longitude: -117.163947, precisionMeters: 1000 })),
        load: async () => ({ dots: [], density: [] }),
      });
    });
    // On the same redraw (without the cell rule the star sat ~190 px off centre for seconds). A
    // poll would pass on its first sample, before the redraw moved anything, so wait one redraw.
    await page!.waitForTimeout(1_000);
    expect(await offCentre()).toBeLessThan(30);
  });

  test('list puts me first and Places last, with downward sending and upward receiving waves', async () => {
    await openList();
    await page!.setViewportSize({ width: 390, height: 844 });
    await page!.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      app.uiManager.updateChatroomMembers([
        { userId: 'list-eve', stageName: 'Eve' },
        { userId: app.currentUser.id, stageName: app.currentUser.stageName },
        { userId: 'list-bob', stageName: 'Bob' },
      ], app.currentUser.id);
      app.uiManager.setActiveRooms({ totalOnline: 5, totalRooms: 1, hasMore: false, rooms: [
        { roomId: 'place_32.71_-117.17_abcdefabcdef', kind: 'place', name: 'Coffee Place', memberCount: 2, latitude: 32.71, longitude: -117.17, distanceMeters: 100, bearingDegrees: 0 },
      ] });
    });
    const list = page!.locator('#chatroom-list');
    const self = list.getByTestId('nearby-self-row');
    await expect(self).toBeVisible();
    await expect(list.getByTestId('nearby-person-row')).toHaveText([/Eve/, /Bob/]);
    expect(await list.locator('[data-testid="nearby-people-section"] > :first-child').getAttribute('data-testid')).toBe('nearby-self-row');
    const place = list.getByTestId('rooms-near-you-section');
    await expect(place).toContainText('Coffee Place');
    expect((await place.boundingBox())!.y).toBeGreaterThan((await list.getByTestId('nearby-person-row').last().boundingBox())!.y);

    await page!.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      app.startNearbyBroadcastProgress(app.getCurrentChatroomId(), ['list-qa-talk'], 2, ['list-eve', 'list-bob']);
      app.uiManager.displayIncomingTalk({
        id: 'list-incoming', title: 'List test', authorName: 'Eve', type: 'tag',
        questionCount: 0, timestamp: new Date().toISOString(), isOwnTalk: false,
        fullTalk: { authorId: 'list-eve' },
      });
    });
    const effects = list.getByTestId('list-broadcast-effects');
    await expect(effects.locator('[data-direction="outgoing"] line')).toHaveCount(2);
    await expect(effects.locator('[data-direction="incoming"] line')).toHaveCount(1);
    expect(await effects.locator('line').evaluateAll((lines) => lines.every((line) => {
      const delta = Number(line.getAttribute('y2')) - Number(line.getAttribute('y1'));
      return line.parentElement!.getAttribute('data-direction') === 'outgoing' ? delta > 0 : delta < 0;
    }))).toBe(true);
    await expect(effects).toContainText('Sending ↓Receiving ↑');
    await expect(place.locator('svg')).toHaveCount(0);
    await page!.screenshot({ path: '/tmp/iinpublic-list-broadcast-mobile.png' });
    // A roster refresh reattaches the existing overlay rather than restarting the event.
    const ids = await effects.locator('[data-event-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-event-id')));
    await page!.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.setNearbyCount(2));
    expect(await effects.locator('[data-event-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-event-id')))).toEqual(ids);
    await expect(effects.locator('[data-event-id]')).toHaveCount(0, { timeout: 5_000 });
    await self.tap();
    await expect(page!.locator('.nav-btn[data-view="me"]')).toHaveClass(/active/);
    await page!.locator('#graph-back-btn').click();
    await expect(list).toBeVisible();
    await expect(self).toBeVisible();
    expect(await page!.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page!.setViewportSize({ width: 900, height: 1100 });
  });


  test('Place member lists also keep me first and animate toward members', async () => {
    await openList();
    const placeId = 'place_32.71_-117.17_abcdefabcdef';
    await page!.evaluate((id) => (window as any).__iinpublic_app.getApp().uiManager.showChatroomDetail(id), placeId);
    await page!.waitForTimeout(500);
    const members = page!.locator('#chatroom-members-list');
    const effects = members.getByTestId('list-broadcast-effects');
    // A Place's member list is its Nearby roster: the first real roster push (only me) can land
    // after the fake member below and redraw the list without her, within the 2.6 s animation.
    // Inject and check again until one animation plays on an undisturbed list.
    await expect(async () => {
      await page!.evaluate((id) => {
        const app = (window as any).__iinpublic_app.getApp();
        app.uiManager.updateChatroomMembers([
          { userId: app.currentUser.id, stageName: app.currentUser.stageName },
          { userId: 'place-eve', stageName: 'Eve in Place' },
        ], app.currentUser.id);
        app.uiManager.animateMapBroadcast('outgoing', app.currentUser.id, id, ['place-eve']);
        app.uiManager.animateMapBroadcast('incoming', 'place-eve', id);
      }, placeId);
      await expect(members.getByTestId('nearby-self-row')).toBeVisible({ timeout: 1_000 });
      await expect(members.locator('.chatroom-member-item')).toHaveCount(1, { timeout: 1_000 });
      await expect(effects.locator('[data-direction="outgoing"] line')).toHaveCount(1, { timeout: 1_500 });
      await expect(effects.locator('[data-direction="incoming"] line')).toHaveCount(1, { timeout: 1_500 });
      expect(await effects.locator('[data-direction="outgoing"] line').evaluate((line) =>
        Number(line.getAttribute('y2')) > Number(line.getAttribute('y1')))).toBe(true);
    }).toPass({ timeout: 20_000, intervals: [800] });
    await page!.screenshot({ path: '/tmp/iinpublic-list-broadcast-place.png' });
    await expect(effects.locator('[data-event-id]')).toHaveCount(0, { timeout: 5_000 });
  });
});
