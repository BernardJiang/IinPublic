/**
 * Messaging semantics (merged: 29-messaging-concurrent-order, 30-messaging-read-state,
 * 31-messaging-history-order). One pair of browser launches + one Gun clear instead of
 * three; each test still creates its OWN matched DM pair (distinct stage names), torn
 * down in afterEach, so tests stay independent on the shared Gun graph.
 *
 * - Concurrent order: A and B interleave 3 sends each; both sides converge to one order.
 * - Clocks: with one clock 30 s ahead an answer still stands below its question.
 * - Read state: unread badge appears, clears on open, stays cleared after reload, also when the
 *   sender's app sends a read message once more.
 * - History order: 12 alternating sends render in full identical order; 50+ row deep
 *   history scrolls; order survives B reloading and re-opening the conversation.
 */
import { chromium, Browser, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless, afterAction, reloadAppReady } from '../../helpers/timing';
import {
  setupFastMatchedDm,
  teardownFastDmPair,
  FastDmPair,
  sendConversationMessage,
  waitForMessageVisible,
} from '../../helpers/fast-dm-setup';
import { openConversationViaServer } from '../../helpers/conversation-e2e';
import { TECHSUPPORT_ROOT_USER_ID } from '../../../../src/shared/techsupport';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';

const MESSAGE_COUNT = 12;
const BULK_MESSAGE_COUNT = 40;

async function readConversationClassification(page: Page, conversationId: string) {
  return page.evaluate(
    ({ cid, techSupportId }) => {
      const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
      const pairConversation = conversations[cid] || null;
      const supportConversations = Object.values(conversations).filter(
        (conversation: any) =>
          conversation?.supportChannel === true &&
          conversation?.otherUserId === techSupportId,
      ) as any[];
      return {
        pairExists: !!pairConversation,
        pairOtherUserId: String(pairConversation?.otherUserId || ''),
        pairSupportChannel: pairConversation?.supportChannel === true,
        supportConversationCount: supportConversations.length,
      };
    },
    { cid: conversationId, techSupportId: TECHSUPPORT_ROOT_USER_ID },
  );
}

test.describe('Messaging semantics — concurrent order, read state, history order (merged)', () => {
  let browserA: Browser;
  let browserB: Browser;
  let pair: FastDmPair | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browserA = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=0,0', '--window-size=640,1100'] });
    browserB = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=640,0', '--window-size=640,1100'] });
  });

  // Each test builds its own pair; tear it down between tests so overlays/pages
  // never leak into the next test.
  test.afterEach(async () => {
    if (pair) await teardownFastDmPair(pair);
    pair = undefined;
  });

  test.afterAll(async () => {
    await browserA?.close().catch(() => {});
    await browserB?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('A and B interleave 3 messages each; both sides converge to the same 6-message order', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'ConcA', 'ConcB');
    const { pageA, pageB, conversationId, userIdA, userIdB } = pair;

    const aTexts = ['A-msg-1', 'A-msg-2', 'A-msg-3'];
    const bTexts = ['B-msg-1', 'B-msg-2', 'B-msg-3'];

    // Fire all 6 sends concurrently (interleaved across both users) — no awaiting between
    // individual sends on either side. Promise.all races them against each other; the
    // in-flight order is intentionally nondeterministic.
    await Promise.all([
      ...aTexts.map((text) => sendConversationMessage(pageA, conversationId, userIdA, text)),
      ...bTexts.map((text) => sendConversationMessage(pageB, conversationId, userIdB, text)),
    ]);

    // All 6 must become visible on both sides.
    for (const text of [...aTexts, ...bTexts]) {
      await waitForMessageVisible(pageA, text, 20_000);
      await waitForMessageVisible(pageB, text, 20_000);
    }

    const readOrder = (page: typeof pageA) =>
      page.locator('#conversation-messages .message-text').allTextContents();

    // Poll until both sides report exactly 6 rendered message rows (avoids reading mid-render).
    await expect
      .poll(async () => (await readOrder(pageA)).length, { timeout: 15_000 })
      .toBe(6);
    await expect
      .poll(async () => (await readOrder(pageB)).length, { timeout: 15_000 })
      .toBe(6);

    const orderA = await readOrder(pageA);
    const orderB = await readOrder(pageB);

    expect(new Set(orderA)).toEqual(new Set([...aTexts, ...bTexts]));
    expect(orderB).toEqual(orderA);
  });

  // Two real phones' clocks were 1.4 s apart (2026-12-25): a quick answer stood above its question.
  test('an answer stands below its question although the other clock runs ahead', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'ClockA', 'ClockB');
    const { pageA, pageB, conversationId, userIdA, userIdB } = pair;
    await pageA.evaluate((ahead) => {
      const Real = Date;
      (window as any).Date = class extends Real {
        constructor(...args: any[]) {
          if (args.length) super(...(args as [number]));
          else super(Real.now() + ahead);
        }
        static now() { return Real.now() + ahead; }
      };
    }, 30_000);

    const talk = [['A', 'Are you coming?'], ['B', 'Yes'], ['B', 'at six'], ['A', 'Good']] as const;
    for (const [who, text] of talk) {
      await sendConversationMessage(who === 'A' ? pageA : pageB, conversationId, who === 'A' ? userIdA : userIdB, text);
      await waitForMessageVisible(who === 'A' ? pageB : pageA, text, 20_000);
    }
    for (const page of [pageA, pageB]) {
      await expect.poll(() => page.locator('#conversation-messages .message-text').allTextContents(), { timeout: 15_000 })
        .toEqual(talk.map(([, text]) => text));
    }
  });

  test('unread badge lifecycle survives a reload via persisted read cursor', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'ReadA', 'ReadB');
    const { pageA, pageB, conversationId, userIdA } = pair;

    // Both overlays are open after setup — close B's so the incoming messages register as
    // unread (displayConversationMessages/syncConversationMessageSummary only counts a
    // conversation unread when it is NOT the currently-open one).
    await pageB.click('#back-from-conversation');
    await afterAction();

    await sendConversationMessage(pageA, conversationId, userIdA, 'Read-state message 1');
    await sendConversationMessage(pageA, conversationId, userIdA, 'Read-state message 2');

    const meNavB = pageB.locator('.nav-btn[data-view="me"]');
    await pageB.click('.nav-btn[data-view="me"]');

    // Badge appears once B's preview subscription (wired on conversationAdded/ingest) picks
    // up both new messages.
    await expect(meNavB.locator('.notification-badge')).toBeVisible({ timeout: 20_000 });

    // Opening the conversation clears the badge (records the read cursor).
    await pageB.evaluate((cid: string) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      app?.uiManager?.showConversationDetail?.(cid);
    }, conversationId);
    await expect(pageB.locator('#conversation-detail-overlay')).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(
        () =>
          pageB
            .locator('#conversation-messages .message-text')
            .filter({ hasText: 'Read-state message 2' })
            .first()
            .isVisible()
            .catch(() => false),
        { timeout: 20_000 },
      )
      .toBe(true);

    await pageB.click('#back-from-conversation');
    await afterAction();
    await expect(meNavB.locator('.notification-badge')).not.toBeVisible({ timeout: 10_000 });

    // Reload while settings and conversation changes may still be in the recovery journal.
    await reloadAppReady(pageB);
    await expect.poll(() => pageB.evaluate(() => ['settings', 'myConversations'].filter((collection) =>
      localStorage.getItem(`iinpublic_core_unsaved_${collection}_v1`) !== null)), { timeout: 20_000 }).toEqual([]);
    await pageB.click('.nav-btn[data-view="me"]');
    await afterAction();
    await expect(meNavB.locator('.notification-badge')).not.toBeVisible({ timeout: 15_000 });
  });

  // A message whose confirmation did not reach its sender is sent once more, through the mailbox. The
  // reader's app had read it, got the copy at its next start and showed it as unread (BUG-28, 2026-12-27).
  for (const saved of [true, false]) {
    test(`a read message sent again after a reload stays read (${saved ? 'saved, history slower than the mail' : 'closed before it was saved'})`, async () => {
      pair = await setupFastMatchedDm(browserA, browserB, 'AgainA', 'AgainB');
      const { pageA, pageB, conversationId, userIdA } = pair;
      // B's confirmations never reach A, and B collects no mail before the restart.
      await pageA.evaluate(() => {
        const transport = (window as any).__iinpublic_app.getApp().conversationService.transport;
        const sessionFor = transport.sessionFor.bind(transport);
        transport.sessionFor = async (...args: unknown[]) => Object.assign(await sessionFor(...args), { waitForDmAck: async () => false });
      });
      const mail = /\/api\/mailbox\//;
      await pageB.route(mail, (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()));
      if (!saved) {
        await pageB.evaluate(() => {
          (window as any).__iinpublic_app.getApp().conversationProjectionEffects.writeMessages = () => new Promise(() => undefined);
        });
      }
      await sendConversationMessage(pageA, conversationId, userIdA, 'Again 1');
      await sendConversationMessage(pageA, conversationId, userIdA, 'Again 2');
      await waitForMessageVisible(pageB, 'Again 2', 20_000);
      await pageB.click('#back-from-conversation');
      const badge = pageB.locator('.nav-btn[data-view="me"] .notification-badge');
      await expect(badge).toHaveCount(0);

      await pageB.addInitScript(({ cid, slowHistory }) => {
        // How many copies came again, counted where every arriving message passes; and a history that is
        // read slower than the mail, as on a busy device.
        const timer = setInterval(() => {
          const transport = (window as any).__iinpublic_app?.getApp?.()?.conversationService?.transport;
          if (!transport) return;
          clearInterval(timer);
          const publish = transport.persistAndPublishRemoteMessage.bind(transport);
          transport.persistAndPublishRemoteMessage = async (id: string, ...rest: unknown[]) => {
            if (id === cid) (window as any).__copies = ((window as any).__copies ?? 0) + 1;
            return publish(id, ...rest);
          };
          if (!slowHistory) return;
          const history = transport.loggedMessages.bind(transport);
          transport.loggedMessages = async (...args: unknown[]) => {
            await new Promise((resolve) => setTimeout(resolve, 3_000));
            return history(...args);
          };
        }, 5);
      }, { cid: conversationId, slowHistory: saved });
      await expect.poll(() => pageA.locator('#conversation-messages').innerText(), { timeout: 20_000 }).toMatch(/Queued for delivery[\s\S]*Queued for delivery/);
      await pageB.unroute(mail);
      await reloadAppReady(pageB);
      await expect.poll(() => pageB.evaluate(() => (window as any).__copies ?? 0), { timeout: 60_000, message: 'both copies came by mail' }).toBeGreaterThanOrEqual(2);
      await afterAction();
      await pageB.click('.nav-btn[data-view="me"]');
      await expect(badge).toHaveCount(0);
      // One that is new still counts.
      await sendConversationMessage(pageA, conversationId, userIdA, 'New one');
      await expect(badge).toHaveText('1', { timeout: 20_000 });
    });
  }

  test('alternating messages render in full and in order on both sides', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'HistA', 'HistB');
    const { pageA, pageB, conversationId, userIdA, userIdB } = pair;

    await expect.poll(async () => readConversationClassification(pageA, conversationId)).toEqual({
      pairExists: true,
      pairOtherUserId: userIdB,
      pairSupportChannel: false,
      supportConversationCount: 1,
    });
    await expect.poll(async () => readConversationClassification(pageB, conversationId)).toEqual({
      pairExists: true,
      pairOtherUserId: userIdA,
      pairSupportChannel: false,
      supportConversationCount: 1,
    });

    const texts: string[] = [];
    for (let i = 0; i < MESSAGE_COUNT; i++) texts.push(`hist-${i}-${i % 2 === 0 ? 'A' : 'B'}`);

    // Each side's first send pays a one-off ~8s WebRTC connect-timeout before its transport's
    // 15s post-failure cooldown kicks in (see p2p-webrtc-session.ts P2P_WEBRTC_RETRY_COOLDOWN_MS);
    // subsequent sends on that side reject fast and fall through to the (always-authoritative)
    // Gun write + offline mailbox. Paying that ~8s once per side *in parallel* up front — rather
    // than absorbing it serially inside the alternating loop below — is what keeps 16 sequential
    // sends inside budget in this sandbox (no real WebRTC connectivity between browser contexts).
    await Promise.all([
      sendConversationMessage(pageA, conversationId, userIdA, 'warmup-A'),
      sendConversationMessage(pageB, conversationId, userIdB, 'warmup-B'),
    ]);

    // Strictly sequential — alternating sender — so there is exactly one correct order.
    for (let i = 0; i < MESSAGE_COUNT; i++) {
      const sender = i % 2 === 0 ? pageA : pageB;
      const senderId = i % 2 === 0 ? userIdA : userIdB;
      await sendConversationMessage(sender, conversationId, senderId, texts[i]);
    }

    // Two warmup messages (raced concurrently, order among themselves not asserted) precede
    // the strictly-ordered history; filter them out before comparing the ordered tail.
    const readHistoryOrder = async (page: typeof pageA) => {
      const all = await page.locator('#conversation-messages .message-text').allTextContents();
      return all.filter((t) => t.startsWith('hist-'));
    };

    await expect.poll(async () => (await readHistoryOrder(pageA)).length, { timeout: 15_000 }).toBe(MESSAGE_COUNT);
    await expect.poll(async () => (await readHistoryOrder(pageB)).length, { timeout: 15_000 }).toBe(MESSAGE_COUNT);

    const orderA = await readHistoryOrder(pageA);
    const orderB = await readHistoryOrder(pageB);
    expect(orderA).toEqual(texts);
    expect(orderB).toEqual(texts);

    // Newest reachable at default (bottom) scroll position.
    const messagesA = pageA.locator('#conversation-messages');
    await expect(messagesA.locator('.message-text').filter({ hasText: texts[MESSAGE_COUNT - 1] })).toBeVisible();

    // Oldest reachable by scrolling to top.
    await messagesA.evaluate((el) => { el.scrollTop = 0; });
    await expect(messagesA.locator('.message-text').filter({ hasText: texts[0] })).toBeVisible();

    const bulkMessages = Array.from({ length: BULK_MESSAGE_COUNT }, (_, i) => ({
      id: `bulk-history-${i.toString().padStart(2, '0')}`,
      text: `bulk-history-${i.toString().padStart(2, '0')}`,
      senderId: i % 2 === 0 ? userIdA : userIdB,
      timestamp: new Date(Date.now() + 10_000 + i).toISOString(),
    }));
    const deepHistoryMessages = [
      { id: 'warmup-A', text: 'warmup-A', senderId: userIdA, timestamp: new Date(Date.now()).toISOString() },
      { id: 'warmup-B', text: 'warmup-B', senderId: userIdB, timestamp: new Date(Date.now() + 1).toISOString() },
      ...texts.map((text, i) => ({
        id: `render-${text}`,
        text,
        senderId: i % 2 === 0 ? userIdA : userIdB,
        timestamp: new Date(Date.now() + 100 + i).toISOString(),
      })),
      ...bulkMessages,
    ];

    const expectedTotalRows = 2 + MESSAGE_COUNT + BULK_MESSAGE_COUNT;
    const renderDeepHistory = (page: typeof pageA) => page.evaluate(
      async ({ cid, messages }) => {
        const app = (window as any).__iinpublic_app?.getApp?.();
        await app?.uiManager?.displayConversationMessages?.(
          cid,
          messages.map((message: any) => ({
            ...message,
            timestamp: new Date(message.timestamp),
            channel: 'public',
            readBy: [],
          })),
        );
        // Inspect in the same task as the awaited render. The real live subscription remains
        // active and may legitimately restore the 14 durable messages on its next emission;
        // letting that race this synthetic renderer check made the assertion load-dependent.
        const container = document.getElementById('conversation-messages');
        const texts = Array.from(container?.querySelectorAll('.message-text') || [])
          .map((node) => node.textContent || '');
        const maxScrollTop = container
          ? Math.max(0, container.scrollHeight - container.clientHeight)
          : 0;
        const renderedAtBottom = !!container && Math.abs(container.scrollTop - maxScrollTop) <= 1;
        if (container) container.scrollTop = 0;
        return {
          count: texts.length,
          hasOldest: texts.includes('warmup-A'),
          hasNewest: texts.includes('bulk-history-39'),
          renderedAtBottom,
          reachedTop: container?.scrollTop === 0,
        };
      },
      { cid: conversationId, messages: deepHistoryMessages },
    );
    const [deepHistoryA, deepHistoryB] = await Promise.all([
      renderDeepHistory(pageA),
      renderDeepHistory(pageB),
    ]);
    expect(deepHistoryA).toEqual({
      count: expectedTotalRows,
      hasOldest: true,
      hasNewest: true,
      renderedAtBottom: true,
      reachedTop: true,
    });
    expect(deepHistoryB).toEqual(deepHistoryA);

    // Conversation message edit/delete is intentionally unsupported right now: the overlay has
    // only navigation, sharing, deal-confirmation and send controls, and message rows
    // expose no action buttons. Media-gallery tab buttons carry no id, so they are identified
    // by their data-media-tab value. `conversation-confirm-deal-btn` (spec §30.2) is always in
    // the DOM but `display:none` unless the conversation's talk declares a Pair-tag question
    // (`isDealEligibleTalk`, app.ts) — this plain messaging conversation never shows it, but the
    // button element still exists.
    const overlayButtonIds = await pageA
      .locator('#conversation-detail-overlay button')
      .evaluateAll((buttons) => buttons
        .map((button) => (button as HTMLButtonElement).id
          || `tab:${(button as HTMLElement).dataset.mediaTab || 'unknown'}`)
        .sort());
    expect(overlayButtonIds).toEqual([
      'back-from-conversation',
      'back-from-media',
      'conversation-attach-btn',
      'conversation-confirm-deal-btn',
      'conversation-location-btn',
      'conversation-media-btn',
      'send-conversation-message',
      'tab:files',
      'tab:links',
      'tab:media',
    ].sort());
    await expect(pageA.locator('#conversation-messages .message button')).toHaveCount(0);

    await reloadAppReady(pageB);
    await openConversationViaServer(pageB, userIdB, pair.nameA, userIdA);
    await expect.poll(async () => (await readHistoryOrder(pageB)).length, { timeout: 25_000 }).toBe(MESSAGE_COUNT);
    expect(await readHistoryOrder(pageB)).toEqual(texts);
  });
});
