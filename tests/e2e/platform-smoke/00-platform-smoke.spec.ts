/**
 * Platform smoke set (@smoke) — catalog Part 6 / TODO item G.
 *
 * A compact, single-browser pass that runs on desktop (chromium project) and on
 * the mobile device-profile projects (iphone-webkit, android-chromium) when
 * E2E_DEVICE_PROFILES=1. Covers the cross-platform-invariant surface:
 *   - tab sweep with no horizontal clipping (T2/T7)
 *   - AppBar ⋯ overflow reachability (T1/T2)
 *   - a full-screen-takeover dialog opens and closes (§8)
 *   - settings persistence across a reload (R2/R4)
 *
 * The two-user match round-trip and cross-platform presence live in the
 * cross-platform harness (X1/X2) and native-app suites — this file is the part
 * that is meaningful on a single emulated device.
 */
import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../helpers/clear-database';
import { newestMessageInSight } from '../helpers/conversation-e2e';
import { clearGunForStage1Spec } from '../helpers/e2e-stage-pipeline';
import { afterNav, afterSync, afterLoad, waitForAppReady } from '../helpers/timing';
import { webBaseURL } from '../helpers/ports';
import { openSettingsSection, SETTINGS_SECTION } from '../helpers/settings-nav';
import { clickAppBarAction } from '../phone-path/phone-path-helpers';

const VIEWS = ['chatrooms', 'contacts', 'talks', 'me', 'settings'];

/** Give the window another size and wait until the page has seen it: two sizes a few ms apart reach it as one, which no phone does. */
async function turnTo(page: Page, width: number, height: number): Promise<void> {
  const seen = page.evaluate(([w, h]) => new Promise<void>((done) => {
    const look = (): void => {
      if (window.innerWidth !== w || window.innerHeight !== h) return;
      window.removeEventListener('resize', look);
      requestAnimationFrame(() => done());
    };
    window.addEventListener('resize', look);
    look();
  }), [width, height]);
  await page.setViewportSize({ width, height });
  await seen;
}

test.describe('@smoke platform smoke set', () => {
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext();
    page = await context.newPage();
    await injectIdbClear(page);
    // test:all runs this (webkit + firefox, PW_WORKERS=1) inside wave 2 alongside several
    // other concurrent phases (mesh-batch/mesh-isolated/find-similar/isolated/heavy-staged)
    // sharing the same machine — the default 10s app-ready budget is tuned for an
    // uncontended run and has been observed to time out under that shared load even though
    // this spec itself is lightweight (see the identical "oversubscribed" rationale on
    // waitForAppReady in helpers/timing.ts). 30s matches the precedent already used by
    // other concurrency-sensitive specs (00k-capacity-regional-spread.spec.ts,
    // lan-browser-participant.spec.ts) — an upper bound, not a fixed wait, so it doesn't
    // slow down the fast/uncontended path (chromium in the light wave, device profiles).
    await gotoWebApp(page, webBaseURL(), 30_000);
    await afterLoad();
  });

  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('tab sweep, overflow, dialog takeover, settings persistence', async () => {
    const p = page!;

    // Tab sweep — no horizontal clipping, bottom nav present.
    for (const view of VIEWS) {
      await p.locator(`.nav-btn[data-view="${view}"]`).click({ timeout: 30_000 });
      await afterNav();
      await expect(p.locator(`#${view}-view`)).toBeVisible({ timeout: 15000 });
      await expect(p.locator('.bottom-nav')).toBeVisible();
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `view ${view} overflow`).toBeLessThanOrEqual(2);
    }

    // ⋯ overflow reachability: the create-talk action is reachable inline or via ⋯.
    await p.locator('.nav-btn[data-view="chatrooms"]').click();
    await afterNav();
    const createInline = await p.locator('[data-testid="create-talk-btn"]:visible').count();
    const overflowBtn = p.locator('[data-testid="app-bar-overflow-btn"]:visible');
    if (createInline === 0 && (await overflowBtn.count())) {
      await overflowBtn.first().click();
      await afterNav();
      expect(
        await p.locator('[data-testid="create-talk-btn-overflow"], [data-testid="create-talk-btn"]').count(),
      ).toBeGreaterThan(0);
      await p.keyboard.press('Escape').catch(() => {});
    }

    // A full-screen-takeover dialog (Talk Editor, size-xl) opens and closes.
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkEditorDialog?.());
    await afterNav();
    await expect(p.locator('#talk-editor-modal')).toBeVisible({ timeout: 8000 });
    await p.locator('#close-talk-editor-btn').click();
    await afterNav();
    await expect(p.locator('#talk-editor-modal')).toHaveCount(0);

    // Settings persistence across reload: toggle the grammar filter, reload, verify.
    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.contentFilters);
    await p.waitForSelector('#settings-grammar-filter');
    const grammar = p.locator('#settings-grammar-filter');
    const was = await grammar.isChecked();
    await grammar.click();
    await grammar.dispatchEvent('change');
    await afterSync();
    await p.reload();
    await afterLoad();
    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.contentFilters);
    await p.waitForSelector('#settings-grammar-filter');
    await expect(p.locator('#settings-grammar-filter')).toBeChecked({ checked: !was });
  });

  test('a chat keeps the cursor in the field after Send, and an empty Send brings it back', async () => {
    const p = page!;
    await p.locator('.nav-btn[data-view="contacts"]').click({ timeout: 30_000 });
    await p.locator('.contact-item[data-support-contact="true"] .contact-item-name').first().click({ timeout: 30_000 });
    // The list is redrawn between press and release, as when a message comes in: the tap must count (BUG-29).
    const thread = p.locator('#peer-detail-overlay .peer-thread-item').first();
    await thread.waitFor({ state: 'visible', timeout: 15_000 });
    // Lost once in WebKit (2026-12-29), not again in 500 tries: a repeat has to say where the tap went.
    await p.evaluate(() => {
      const log: string[] = (window as any).__tapLog = [];
      const say = (what: string) => {
        const row = document.querySelector('#peer-conversations-section .peer-thread-item')?.getBoundingClientRect();
        log.push(`${Math.round(performance.now())} ${what}, row ${row ? `${Math.round(row.top)}-${Math.round(row.bottom)}` : 'gone'}`);
      };
      for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'popstate']) {
        window.addEventListener(type, (event) => say(`${type} on ${(event.target as Element | null)?.outerHTML?.slice(0, 80) ?? 'window'}`), true);
      }
      for (const id of ['peer-conversations-section', 'peer-detail-overlay', 'conversation-detail-overlay']) {
        const element = document.getElementById(id)!;
        new MutationObserver(() => say(`${id} changed, display "${element.style.display}"`)).observe(element, { childList: true, attributes: true });
      }
    });
    await thread.hover();
    await p.mouse.down();
    // The row under the finger. Asked for only now: until the press a redraw may put a new one in its place.
    const pressed = await thread.elementHandle();
    await p.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.refreshOpenPeerThreadList());
    expect(await pressed?.evaluate((row) => row.isConnected)).toBe(true);
    await p.mouse.up();
    await pressed?.dispose();
    const field = p.locator('#conversation-message-input');
    const send = p.locator('#send-conversation-message');
    if (!await field.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false)) {
      throw new Error(`The tap opened no chat:\n${(await p.evaluate(() => (window as any).__tapLog as string[])).join('\n')}`);
    }
    await field.click();
    await p.keyboard.type('hello');
    await send.click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await p.keyboard.type("How are you? I'm fine");
    await send.click();
    await expect(p.locator('#conversation-messages .message-text').filter({ hasText: "How are you? I'm fine" }).first()).toBeVisible({ timeout: 15_000 });
    await expect(field).toBeFocused();
    await field.evaluate((element) => (element as HTMLElement).blur());
    await send.click();
    await expect(field).toBeFocused();
  });

  test('landscape tablet tabs fit, and a chat stays usable when the keyboard opens and rotates', async () => {
    const p = page!;
    await p.setViewportSize({ width: 1280, height: 800 });
    for (const view of VIEWS) {
      await p.locator(`.nav-btn[data-view="${view}"]`).click();
      await expect(p.locator(`#${view}-view`)).toBeVisible();
      const fits = await p.evaluate(() => {
        const active = document.querySelector<HTMLElement>('.view-panel.active')!;
        return active.scrollWidth <= active.clientWidth + 2 && document.documentElement.scrollWidth <= innerWidth + 2;
      });
      expect(fits, `${view} fits on a landscape tablet`).toBe(true);
    }

    await p.setViewportSize({ width: 400, height: 820 });
    await p.locator('.nav-btn[data-view="contacts"]').click();
    await p.locator('.contact-item[data-support-contact="true"] .contact-item-name').first().click();
    await p.locator('#peer-detail-overlay .peer-thread-item').first().click();
    const field = p.locator('#conversation-message-input');
    await field.focus();
    await turnTo(p, 400, 430);
    await expect(p.locator('.bottom-nav')).toBeHidden();
    await turnTo(p, 820, 200);
    await expect(p.locator('.bottom-nav')).toBeHidden();
    await expect(field).toBeInViewport();
    await expect(p.locator('#send-conversation-message')).toBeInViewport();
    await turnTo(p, 820, 400);
    await expect(p.locator('.bottom-nav')).toBeVisible();
    // A small phone on its side: its keyboard leaves about 100px (the FRD 103, UI-44). All of it is for the message.
    // The sizes in the order the phone gives them: upright, keyboard, turned.
    await turnTo(p, 360, 574);
    await expect(p.locator('.bottom-nav')).toBeVisible();
    await turnTo(p, 360, 201);
    await expect(p.locator('.bottom-nav')).toBeHidden();
    await turnTo(p, 598, 103);
    await expect(p.locator('.bottom-nav')).toBeHidden();
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(p.locator('#send-conversation-message')).toBeInViewport({ ratio: 1 });
    await field.fill('written on its side');
    await p.locator('#send-conversation-message').click();
    await expect(p.locator('#conversation-messages .message-text').filter({ hasText: 'written on its side' })).toHaveCount(1);
    await expect.poll(() => newestMessageInSight(p)).toBe(true);
    await turnTo(p, 598, 336);
    await expect(p.locator('.bottom-nav')).toBeVisible();
    await expect(p.locator('#back-from-conversation')).toBeInViewport({ ratio: 1 });
  });

  test('a phone on its side shows the whole map, a tablet on its side keeps everything in the reading width', async () => {
    const p = page!;
    // The FRD between its bars (UI-8): the map was 320px high there, and its legend and credits lay under the tabs.
    await p.setViewportSize({ width: 598, height: 336 });
    await p.locator('.nav-btn[data-view="chatrooms"]').click();
    await clickAppBarAction(p, '#chatroom-map-view-btn');
    await expect(p.locator('#chatroom-map')).toBeVisible();
    await expect.poll(() => p.evaluate(() => {
      const bottom = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().bottom;
      return bottom('#chatroom-map') - document.querySelector('.bottom-nav')!.getBoundingClientRect().top;
    })).toBeLessThanOrEqual(1);
    await clickAppBarAction(p, '#chatroom-list-view-btn');

    await p.setViewportSize({ width: 1280, height: 724 });
    const between = (selector: string) => p.locator(selector).first().evaluate((element) => {
      const { paddingLeft, paddingRight } = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return [Math.round(rect.left + parseFloat(paddingLeft)), Math.round(rect.right - parseFloat(paddingRight))];
    });
    const [left, right] = [(1280 - 860) / 2, (1280 + 860) / 2];
    const within = async (selector: string) => {
      const [from, to] = await between(selector) as [number, number];
      expect(from, `${selector} starts left of the reading width`).toBeGreaterThanOrEqual(left - 9);
      expect(to, `${selector} ends right of the reading width`).toBeLessThanOrEqual(right + 9);
    };
    await within('.nearby-browser-list');
    await p.locator('.nav-btn[data-view="me"]').click();
    await within('.me-identity-header');
    await p.locator('.nav-btn[data-view="contacts"]').click();
    // Six filters in two rows, not one under the other.
    expect(await p.locator('.contacts-action-bar').evaluate((bar) => bar.getBoundingClientRect().height)).toBeLessThan(110);
    await p.locator('.contact-item[data-support-contact="true"] .contact-item-name').first().click();
    await within('.peer-detail-header');
    await within('.peer-detail-body');
  });

  test('a notice takes no tap meant for what it slides over, and finds its place when the window turns (TEST-12)', async () => {
    const p = page!;
    const notice = p.locator('.notification').filter({ hasText: 'Something happened' });
    const show = () => p.evaluate(() =>
      (window as any).__iinpublic_app.getApp().uiManager.showNotification('Something happened', 'info', { durationMs: 10_000 }));
    await p.setViewportSize({ width: 400, height: 820 });
    await p.locator('.nav-btn[data-view="settings"]').click();
    await expect(p.locator('#settings-view')).toBeVisible();
    // The welcome notices of a new user stand in the same place.
    await expect(p.locator('.notification')).toHaveCount(0, { timeout: 15_000 });

    const at = await p.evaluate(() => {
      const w = window as any;
      const point = { x: 60, y: Math.round(document.querySelector('.bottom-nav')!.getBoundingClientRect().top) - 28 };
      w.__pressed = document.elementFromPoint(point.x, point.y);
      w.__taps = [];
      document.addEventListener('click', (event) => w.__taps.push(w.__pressed.contains(event.target) ? 'what was pressed' : 'something else'), true);
      return point;
    });
    await p.mouse.move(at.x, at.y);
    await p.mouse.down();
    await show();
    await expect.poll(async () => {
      const box = await notice.boundingBox();
      return !!box && box.x < at.x && box.y < at.y && box.y + box.height > at.y;
    }, { message: 'the notice never came under the finger' }).toBe(true);
    await p.mouse.up();
    expect(await p.evaluate(() => (window as any).__taps)).toEqual(['what was pressed']);
    // From now on a tap is meant for the notice.
    await notice.click();
    await expect(notice).toHaveCount(0);

    await p.setViewportSize({ width: 1280, height: 800 });
    await show();
    await expect(notice).toBeVisible();
    await p.setViewportSize({ width: 400, height: 820 });
    await expect.poll(async () => {
      const [box, nav] = [await notice.boundingBox(), await p.locator('.bottom-nav').boundingBox()];
      return Math.round(nav!.y - box!.y - box!.height);
    }, { message: 'after the turn the notice stands just above the tabs' }).toBe(8);
  });

  test('HTTP, WebSocket, localStorage, IndexedDB, and Gun work together', async () => {
    const p = page!;
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const network = await p.evaluate(async () => {
      const webPort = Number(window.location.port || (window.location.protocol === 'https:' ? '443' : '80'));
      const gunPort = webPort - 3001 + 8080;
      const healthUrl = `${window.location.protocol}//${window.location.hostname}:${gunPort}/health`;
      const websocketUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.hostname}:${gunPort}/gun`;

      const response = await fetch(healthUrl, { cache: 'no-store' });
      const websocketOpened = await new Promise<boolean>((resolve) => {
        const socket = new WebSocket(websocketUrl);
        const timeoutId = window.setTimeout(() => {
          socket.close();
          resolve(false);
        }, 5_000);
        socket.addEventListener('open', () => {
          window.clearTimeout(timeoutId);
          socket.close();
          resolve(true);
        }, { once: true });
        socket.addEventListener('error', () => {
          window.clearTimeout(timeoutId);
          resolve(false);
        }, { once: true });
      });

      return { healthOk: response.ok, websocketOpened };
    });
    expect(network).toEqual({ healthOk: true, websocketOpened: true });

    await p.evaluate(async (id) => {
      localStorage.setItem('iinpublic-e2e-browser-compat', id);

      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('iinpublic-e2e-browser-compat', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('checks');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction('checks', 'readwrite');
          transaction.objectStore('checks').put(id, 'run-id');
          transaction.onerror = () => reject(transaction.error);
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
        };
      });

      const app = (window as any).__iinpublic_app?.getApp?.();
      if (!app?.gunService) throw new Error('IinPublic Gun service is unavailable');
      await app.gunService.put(`e2e/browser-compat/${id}`, { id, writtenAt: Date.now() });
    }, runId);

    await p.reload();
    // Gun exists only once the app has booted again; a fixed wait lost that race in Firefox under
    // test:all load ("this.gun is undefined", 2026-12-14).
    await waitForAppReady(p, 30_000);

    const persisted = await p.evaluate(async (id) => {
      const indexedDbValue = await new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('iinpublic-e2e-browser-compat', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction('checks', 'readonly');
          const getRequest = transaction.objectStore('checks').get('run-id');
          getRequest.onerror = () => reject(getRequest.error);
          getRequest.onsuccess = () => {
            database.close();
            resolve(String(getRequest.result || ''));
          };
        };
      });

      const app = (window as any).__iinpublic_app?.getApp?.();
      const gunValue = await app?.gunService?.get?.(`e2e/browser-compat/${id}`);
      return {
        localStorageValue: localStorage.getItem('iinpublic-e2e-browser-compat'),
        indexedDbValue,
        gunValueId: String(gunValue?.id || ''),
      };
    }, runId);

    expect(persisted).toEqual({
      localStorageValue: runId,
      indexedDbValue: runId,
      gunValueId: runId,
    });
  });

  // Closes the "reconnect... behavior" half of docs/TODO.md's Firefox gap (Stage 1.2: "Verify
  // local storage, IndexedDB, permissions, WebSocket, and reconnect behavior" — HTTP/WebSocket/
  // localStorage/IndexedDB were already covered by the test above; reconnect was not). Runs on
  // every engine this file's project matrix already covers (chromium/webkit/firefox via
  // test:e2e:browsers), not just Firefox, since the behavior itself isn't Firefox-specific.
  test('recovers Gun/WebSocket connectivity after a simulated network drop', async () => {
    const p = page!;
    const c = context!;
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    // context().setOffline(true) drops any already-open WebSocket at the network layer —
    // give the browser a moment to actually notice before flipping back online, otherwise this
    // could pass trivially because the socket never had time to close.
    await c.setOffline(true);
    await p.waitForTimeout(500);
    await c.setOffline(false);

    // Gun's own reconnect logic re-establishes the socket without any app-level intervention —
    // poll for a fresh round-trip succeeding rather than assume the network is back the instant
    // setOffline(false) resolves.
    await expect
      .poll(
        () =>
          p.evaluate(async (id) => {
            try {
              const app = (window as any).__iinpublic_app?.getApp?.();
              if (!app?.gunService) return false;
              await app.gunService.put(`e2e/reconnect-check/${id}`, { id, writtenAt: Date.now() });
              const readBack = await app.gunService.get(`e2e/reconnect-check/${id}`);
              return readBack?.id === id;
            } catch {
              return false;
            }
          }, runId),
        { timeout: 30_000, message: 'Gun read/write should succeed again once back online' },
      )
      .toBe(true);
  });
});
