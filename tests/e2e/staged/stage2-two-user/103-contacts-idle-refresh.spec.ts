import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser, type Page } from '@playwright/test';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { openCollapsedFilters } from '../../helpers/filter-bar';
import { expect, test } from '../../helpers/fixtures';
import { sendConversationMessage } from '../../helpers/fast-dm-setup';
import { prepareDirectP2PConversation } from '../../helpers/p2p-transport-e2e';
import { broadcastFromGlobalChatroom, createTagTalkViaEditor } from '../../helpers/talk-demo-ui';
import { bootstrapUser, clickIncomingTagDecision, waitForIncomingTalkCluster, waitForTabActive } from '../../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { userId } from '../../phone-path/phone-path-helpers';

async function measureIdleComputations(page: Page) {
  // Count both the immediate list computation and the pass after enrichment.
  // Calls to displayContactsList also record the source of the request for diagnosis.
  await page.evaluate(() => {
    const ui = (window as any).__iinpublic_app.getApp().uiManager;
    const stats = { computations: 0, supportSummaries: 0, callers: {} as Record<string, number> };
    const syncSummary = ui.syncConversationMessageSummary.bind(ui);
    ui.syncConversationMessageSummary = (conversationId: string, ...args: unknown[]) => {
      if (conversationId.startsWith('conv_support_')) stats.supportSummaries++;
      return syncSummary(conversationId, ...args);
    };
    const makeDeps = ui.contactsViewDeps.bind(ui);
    ui.contactsViewDeps = (...args: unknown[]) => {
      const deps = makeDeps(...args);
      const read = deps.getMyConversations;
      deps.getMyConversations = () => { stats.computations++; return read(); };
      return deps;
    };
    const display = ui.displayContactsList.bind(ui);
    ui.displayContactsList = () => {
      const frames = (new Error().stack ?? '').split('\n').slice(2, 7).join('\n');
      stats.callers[frames] = (stats.callers[frames] ?? 0) + 1;
      return display();
    };
    (window as any).__contactsIdleStats = stats;
  });
  // The hub is no longer asked for the chat with TechSupport (UI-45), so nothing replays its
  // summary by itself: an unchanged one is handed in here, as a second copy of a letter would.
  const replayed = await page.evaluate(() => {
    const { uiManager: ui, currentUser } = (window as any).__iinpublic_app.getApp();
    const [id, chat] = Object.entries(ui.getMyConversations() as Record<string, any>).find(([key]) => key.startsWith('conv_support_')) ?? [];
    if (!id || !chat?.lastMessage) return false;
    ui.syncConversationMessageSummary(id, [{ id: 'replayed', senderId: chat.otherUserId, text: chat.lastMessage, timestamp: new Date(chat.lastMessageTime) }], currentUser.id);
    return true;
  });
  expect(replayed, 'an unchanged TechSupport summary to replay').toBe(true);
  await delay(60_000);
  return page.evaluate(() => (window as any).__contactsIdleStats as {
    computations: number;
    supportSummaries: number;
    callers: Record<string, number>;
  });
}

test('Contacts stays idle and responds to a match, presence, and a new message', async ({}, testInfo) => {
  test.setTimeout(180_000);
  await clearGunForStage2Spec();
  const browsers: Browser[] = [];
  const open = async (name: string) => {
    const browser = await chromium.launch({ headless: process.env.PW_HEADED !== '1', args: WEBRTC_CHROMIUM_ARGS });
    browsers.push(browser);
    return (await bootstrapUser(browser, name, name)).page;
  };

  try {
    const alice = await open('Alice');
    const bob = await open('Bob');
    const [aliceId, bobId] = await Promise.all([userId(alice), userId(bob)]);
    const bobRow = alice.locator('#contacts-list .contact-item[data-contact-user-id="' + bobId + '"]');
    const title = 'Contacts refresh ' + Date.now();
    await createTagTalkViaEditor(alice, { title });
    await broadcastFromGlobalChatroom(alice);
    await waitForIncomingTalkCluster(bob, title);
    await waitForTabActive(alice, 'contacts');
    await expect(bobRow).not.toHaveAttribute('data-matched-talks', '1');
    await clickIncomingTagDecision(bob, title, 'like');
    await expect(bobRow).toHaveAttribute('data-matched-talks', '1', { timeout: 10_000 });

    const conversationId = await prepareDirectP2PConversation(alice, bob, aliceId, bobId, 'Bob', 'Alice');
    for (const [overlay, back] of [
      ['#conversation-detail-overlay', '#back-from-conversation'],
      ['#peer-detail-overlay', '#back-from-peer-detail'],
    ]) {
      if (await alice.locator(overlay).isVisible()) await alice.locator(back).click();
    }
    await waitForTabActive(alice, 'contacts');
    await expect(bobRow).toBeVisible();
    // Let match delivery and the first enrichment pass settle before measuring idle.
    await delay(5_000);
    const idle = await measureIdleComputations(alice);
    await testInfo.attach('idle Contacts computations', { body: JSON.stringify(idle, null, 2), contentType: 'application/json' });
    console.log('[contacts idle minute]', JSON.stringify(idle));
    expect(idle.supportSummaries, 'TechSupport summaries in the idle minute: only the one replayed here').toBe(1);
    expect.soft(idle.computations, 'unchanged Contacts computations in one idle minute').toBe(0);

    const interaction = bobRow.locator('.contact-item-last-interaction');
    const beforeMessage = await interaction.getAttribute('title');
    await sendConversationMessage(bob, conversationId, bobId, 'A new message while Contacts is open');
    await expect(interaction).not.toHaveAttribute('title', beforeMessage ?? '', { timeout: 10_000 });

    // Drive the presence consumer directly, so this UI assertion can distinguish
    // an update that happens immediately from one that waits for the next hub poll.
    const setPresence = (ids: string[]) => alice.evaluate((online) => {
      const app = (window as any).__iinpublic_app.getApp();
      app.refreshConversationPresence = async () => {};
      app.uiManager.setConversationOnlineStatus(new Set(online));
    }, ids);
    await setPresence([]);
    await expect(bobRow.locator('.presence-indicator')).toHaveClass(/away/);
    await openCollapsedFilters(alice, 'contacts-filter-toggle');
    await alice.locator('#contacts-filter-presence').selectOption('online');
    await expect(bobRow).toHaveCount(0);
    await setPresence([bobId]);
    await expect(bobRow.locator('.presence-indicator')).toHaveClass(/online/, { timeout: 3_000 });
  } finally {
    await Promise.allSettled(browsers.map((browser) => browser.close()));
  }
});

test('a person whose Talk arrives while Contacts is open shows there', async () => {
  test.setTimeout(120_000);
  await clearGunForStage2Spec();
  const browsers: Browser[] = [];
  const open = async (name: string) => {
    const browser = await chromium.launch({ headless: process.env.PW_HEADED !== '1', args: WEBRTC_CHROMIUM_ARGS });
    browsers.push(browser);
    return (await bootstrapUser(browser, name, name)).page;
  };
  try {
    const alice = await open('Alice');
    const bob = await open('Bob');
    const bobRow = alice.locator('#contacts-list .contact-item[data-contact-user-id="' + await userId(bob) + '"]');
    await createTagTalkViaEditor(bob, { title: 'Arrives in Contacts ' + Date.now() });
    await waitForTabActive(alice, 'contacts');
    await alice.waitForTimeout(3_000); // the redraw that comes with opening the tab is over
    await expect(bobRow).toHaveCount(0);
    await broadcastFromGlobalChatroom(bob);
    await expect(bobRow).toBeVisible({ timeout: 20_000 });
  } finally {
    await Promise.allSettled(browsers.map((browser) => browser.close()));
  }
});
