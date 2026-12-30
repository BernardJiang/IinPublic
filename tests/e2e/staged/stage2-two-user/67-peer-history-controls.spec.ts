/**
 * Peer history controls (catalog Part 5).
 *
 * Two matched users: open the shared User layout for the peer, then drive the
 * talk-history sort buttons (date/outcome), the direction filter tabs
 * (all/sent/received), and confirm the auto-mode checkbox persists its state.
 */
import { chromium, Browser } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless, afterNav, afterSync } from '../../helpers/timing';
import { setupFastMatchedDm, teardownFastDmPair, FastDmPair } from '../../helpers/fast-dm-setup';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { openPeerMore } from '../../helpers/peer-more';

test.describe('Peer history controls', () => {
  let browserA: Browser;
  let browserB: Browser;
  let pair: FastDmPair | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browserA = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=0,0', '--window-size=1000,1100'] });
    browserB = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=1000,0', '--window-size=800,1100'] });
  });

  test.afterAll(async () => {
    if (pair) await teardownFastDmPair(pair);
    await browserA?.close().catch(() => {});
    await browserB?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('Sent, Received, Match and Mismatch narrow the history and let go again', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'HistA', 'HistB');
    const { pageA, userIdB, nameB } = pair;

    // The fast-DM helper leaves the conversation overlay open; close it so it
    // doesn't cover the User layout's history controls.
    if (await pageA.locator('#conversation-detail-overlay').isVisible().catch(() => false)) {
      await pageA.click('#back-from-conversation');
      await afterNav();
    }

    // The conversation names the Talk by the id it travelled under, my exchange by my own id: still one Talk (BUG-26).
    await expect.poll(() => pageA.evaluate((id) => {
      const own = Object.keys((window as any).__iinpublic_collection?.('myTalks') ?? {});
      const conversations = Object.values((window as any).__iinpublic_app.getApp().uiManager.getMyConversations() ?? {}) as any[];
      return conversations.some((row) => row.otherUserId === id && row.talkId && !own.includes(row.talkId));
    }, userIdB), { timeout: 20_000 }).toBe(true);

    // Open the shared User layout for peer B directly.
    await pageA.evaluate(
      ({ id, name }) => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.openPeerDetailForUser?.(id, name),
      { id: userIdB, name: nameB },
    );
    await afterNav();
    await expect(pageA.locator('#peer-detail-overlay')).toBeVisible({ timeout: 10000 });

    // History controls appear once the pair has ≥1 exchanged talk.
    await openPeerMore(pageA);
    await expect(pageA.locator('#peer-history-controls')).toBeVisible({ timeout: 10000 });

    // Four toggles: what we have is one Talk I sent, matched.
    const rows = pageA.locator('.peer-history-item');
    const toggle = (name: string) => pageA.locator(`#peer-history-controls button[data-filter="${name}"], #peer-history-controls button[data-outcome="${name}"]`);
    await expect(rows).toHaveCount(1);
    for (const [name, left] of [['sent', 1], ['received', 0], ['match', 1], ['mismatch', 0]] as const) {
      await toggle(name).click();
      await expect(toggle(name)).toHaveAttribute('aria-pressed', 'true');
      await expect(rows).toHaveCount(left);
      // Tapped again it shows everything again.
      await toggle(name).click();
      await expect(toggle(name)).toHaveAttribute('aria-pressed', 'false');
      await expect(rows).toHaveCount(1);
    }
    // One direction at a time.
    await toggle('sent').click();
    await toggle('received').click();
    await expect(toggle('sent')).toHaveAttribute('aria-pressed', 'false');
    await expect(rows).toHaveCount(0);
  });
});
