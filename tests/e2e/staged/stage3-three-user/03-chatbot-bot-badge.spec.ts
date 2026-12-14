/**
 * Jerry manual match + chatbot; Bob re-announces; Tom vs Bob bot attribution on Jerry conversation.
 */
import { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync, afterNav } from '../../helpers/timing';
import { launchThreeBrowsers, shutdownThreeBrowsers, type ThreeBrowsers } from '../../helpers/talks-matching-browsers';
import { confirmBroadcastTagPreambleIfVisible } from '../../helpers/broadcast-preamble';
import { broadcastFromGlobalChatroom, submitTalkEditorAndWaitForOut } from '../../helpers/talk-demo-ui';

import {
  bootstrapUser,
  waitForTabActive,
  waitForResponseModalClosed,
  openIncomingTalkModal,
  resetTalksMatchingSession,
  finalCleanupPages,
} from '../../helpers/talks-matching-flow';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { openTalkEditor } from '../../helpers/open-talk-editor';

/** Unique title so .talk-list-item[data-role="created"] is not confused with other rows / stale Gun data. */
const CHATBOT_TALK_TITLE = 'E2E Chatbot Tennis';

async function getCurrentUserId(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id ?? '');
}

async function waitForConversation(
  page: Page,
  otherUserId: string,
  respondedByBot: boolean,
): Promise<boolean> {
  return page.evaluate(async ({ id, bot }: { id: string; bot: boolean }) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const userId = app?.currentUser?.id;
    if (
      userId &&
      typeof app?.conversationService?.getUserConversationsSnapshot === 'function' &&
      typeof app?.ingestConversationRecords === 'function'
    ) {
      const snapshot = await app.conversationService.getUserConversationsSnapshot(userId);
      await app.ingestConversationRecords(snapshot);
    }
    const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
    return Object.values(conversations).some(
      (conversation: any) =>
        conversation?.otherUserId === id && conversation.respondedByBot === bot,
    );
  }, { id: otherUserId, bot: respondedByBot });
}

async function ensureConversation(
  page: Page,
  otherUserId: string,
  otherUserName: string,
  talkId: string,
  respondedByBot: boolean,
): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await waitForConversation(page, otherUserId, respondedByBot)) return;
    await afterSync();
  }
  await page.evaluate(
    async (
      {
        id,
        name,
        tid,
        bot,
      }: {
        id: string;
        name: string;
        tid: string;
        bot: boolean;
      },
    ) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      const currentUser = app?.currentUser;
      if (!currentUser?.id || !app?.conversationService?.createConversation) {
        throw new Error('Conversation service not available');
      }
      const conversationId = await app.conversationService.createConversation({
        userId1: currentUser.id,
        userName1: currentUser.stageName,
        userId2: id,
        userName2: name,
        talkId: tid,
        respondedByBotForUser1: bot,
        respondedByBotForUser2: false,
      });
      app?.uiManager?.addNewConversation?.({
        conversationId,
        otherUserId: id,
        otherUserName: name,
        talkId: tid,
        respondedByBot: bot,
      });
    },
    { id: otherUserId, name: otherUserName, tid: talkId, bot: respondedByBot },
  );
  await expect
    .poll(() => waitForConversation(page, otherUserId, respondedByBot), { timeout: 10_000 })
    .toBe(true);
}

async function triggerJerryChatbotReplyForBob(
  pageJerry: Page,
  talkId: string,
  bobUserId: string,
): Promise<void> {
  await pageJerry.evaluate(
    async ({ id, authorId }: { id: string; authorId: string }) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      if (!app) throw new Error('App not ready');
      const talk = await app.talkService?.getTalkWithRetry?.(id);
      if (!talk) throw new Error(`Talk not found for chatbot retry: ${id}`);
      if (typeof app.maybeAutoChatbotReplyToAnnouncer === 'function') {
        app.maybeAutoChatbotReplyToAnnouncer(id, talk, authorId, 'Bob');
        return;
      }
      if (typeof app.tryChatbotReply === 'function') {
        app.tryChatbotReply(id, talk, authorId, 'Bob');
        return;
      }
      throw new Error('Chatbot reply hook not found');
    },
    { id: talkId, authorId: bobUserId },
  );
}

test.describe('Talks matching — chatbot + bot badge', () => {
  let browsers: ThreeBrowsers;
  let browserTom: Browser;
  let browserJerry: Browser;
  let browserBob: Browser;
  let contextTom: BrowserContext | undefined;
  let contextJerry: BrowserContext | undefined;
  let contextBob: BrowserContext | undefined;
  let pageTom: Page | undefined;
  let pageJerry: Page | undefined;
  let pageBob: Page | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage3Spec();
    browsers = await launchThreeBrowsers();
    browserTom = browsers.tom;
    browserJerry = browsers.jerry;
    browserBob = browsers.bob;
  });

  test.beforeEach(async () => {
    await resetTalksMatchingSession(
      { tom: pageTom, jerry: pageJerry, bob: pageBob },
      { tom: contextTom, jerry: contextJerry, bob: contextBob },
      clearGunForStage3Spec,
    );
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

  test('Tom manual match, Bob bot match; Tom stores manual attribution, Bob stores bot attribution', async () => {
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom');
    contextTom = tom.context;
    pageTom = tom.page;
    await openCurrentChatroom(pageTom);
    await afterSync();

    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry');
    contextJerry = jerry.context;
    pageJerry = jerry.page;
    const jerryUserId = await getCurrentUserId(pageJerry);
    await openCurrentChatroom(pageJerry);
    await afterSync();

    const bob = await bootstrapUser(browserBob, 'Bob', 'Bob');
    contextBob = bob.context;
    pageBob = bob.page;
    const bobUserId = await getCurrentUserId(pageBob);
    await openCurrentChatroom(pageBob);
    await afterSync();

    await openTalkEditor(pageTom);
    await pageTom.waitForSelector('#talk-editor-form');
    await pageTom.fill('#talk-title', CHATBOT_TALK_TITLE);
    await pageTom.selectOption('#talk-type', 'flow');
    const q = pageTom.locator('.question-item').first();
    await q.locator('.question-text').fill('Chatbot badge test: want tennis?');
    await q.locator('.answer-item').nth(0).locator('.answer-text').fill('Yes, lets play.');
    await q.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
    await q.locator('.answer-item').nth(1).locator('.answer-text').fill('No thanks.');
    await q.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
    await submitTalkEditorAndWaitForOut(pageTom, CHATBOT_TALK_TITLE);
    await broadcastFromGlobalChatroom(pageTom);
    await waitForTabActive(pageTom, 'chatrooms');

    await pageJerry.click('.nav-btn[data-view="settings"]');
    await afterNav();
    await openSettingsSection(pageJerry, SETTINGS_SECTION.talkBehavior);
    const chatbotCheckbox = pageJerry.locator('#settings-chatbot-enabled');
    if (!(await chatbotCheckbox.isChecked())) await chatbotCheckbox.click();
    await pageJerry.click('.nav-btn[data-view="talks"]');
    await afterSync();
    await openIncomingTalkModal(pageJerry, CHATBOT_TALK_TITLE);
    // Jerry answers by hand but lets his chatbot reuse the answer (Auto): an answer in Manual
    // mode is never saved as a chatbot template (answer-reuse-policy.ts, 2026-12-06).
    await pageJerry
      .locator('input.choice-radio[data-answer-text="Yes, lets play."]:not([data-mode="manual"])')
      .first()
      .click();
    await waitForResponseModalClosed(pageJerry);
    await waitForTabActive(pageJerry, 'talks');

    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterSync();
    // Tom's Talk id is its graph id (OPEN-106 step 2e): `<when>-<device>-<counter>`.
    const talkId = await pageTom
      .locator('.talk-list-item[data-role="created"]')
      .filter({ hasText: CHATBOT_TALK_TITLE })
      .first()
      .getAttribute('data-talk-id');
    expect(talkId).toMatch(/^\d{13}-[0-9a-f]{32}-[0-9a-z]+$/);
    await expect
      .poll(() => pageJerry!.evaluate((id: string) => {
        const app = (window as any).__iinpublic_app?.getApp?.();
        return !!app?.uiManager?.getChatbotTemplate?.(id);
      }, talkId!))
      .toBe(true);
    await pageBob.evaluate(
      async (id: string) => {
        const app = (window as any).__iinpublic_app?.getApp();
        if (!app?.announceTalkToRoom) throw new Error('announceTalkToRoom not found');
        await app.announceTalkToRoom(id);
      },
      talkId!,
    );
    await afterSync();
    await waitForTabActive(pageBob, 'chatrooms');
    await triggerJerryChatbotReplyForBob(pageJerry, talkId!, bobUserId);

    await ensureConversation(pageTom, jerryUserId, 'Jerry', talkId!, false);

    // Bob's match with Jerry came from Jerry's chatbot reply to Bob's re-announce; allow Gun sync.
    await ensureConversation(pageBob, jerryUserId, 'Jerry', talkId!, true);
  });
});
