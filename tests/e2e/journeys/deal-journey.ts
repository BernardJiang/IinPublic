/**
 * J-DEAL-01 — buy/sell Talks whose price ranges overlap (not equal) match through the chatbot
 * and open one conversation between the two people (spec §30.2/§30.3; OPEN-121 follow-on,
 * 2026-11-29). The Talk-building steps are shared with the web spec
 * stage2/87-price-overlap-buy-sell-match; phone-path/22 runs the whole journey through two phone
 * nodes, where the chatbot's answer and the match run in each phone's node core.
 *
 * Adam buys an iPhone for $500–600 and sells a notebook for $300–400; Eve sells the iPhone for
 * $550–650 and buys the notebook for $350–450. Only Adam broadcasts; Eve's Talks only give her
 * chatbot the values it answers with. Both sides end with exactly one conversation, each other.
 */
import { expect, type Page } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { waitForTabActive } from '../helpers/talks-matching-flow';
import { clickBroadcastUntilBulkAck, fillPairTagQuestion, submitTalkEditorAndWaitForOut } from '../helpers/talk-demo-ui';
import { goToChatrooms } from '../helpers/broadcast-cancellation-helpers';
import { openSettingsSection, SETTINGS_SECTION } from '../helpers/settings-nav';
import { openTalkEditor } from '../helpers/open-talk-editor';
import { currentRoomId, openCurrentRoom, userId } from '../phone-path/phone-path-helpers';

/** Creates (does not broadcast) a 2-question flow Talk: a Pair-tag `tag` question, then a builtIn price range. */
export async function createDealTalk(
  page: Page,
  title: string,
  priceQuestionText: string,
  priceMin: number,
  priceMax: number,
  tag: 'buy' | 'sell',
): Promise<void> {
  const counterpartTag = tag === 'buy' ? 'sell' : 'buy';
  await page.locator('.nav-btn[data-view="talks"]').evaluate((element) => (element as HTMLElement).click());
  await waitForTabActive(page, 'talks');
  await openTalkEditor(page);
  await page.waitForSelector('#talk-editor-form');
  await page.fill('#talk-title', title);
  await page.selectOption('#talk-type', 'flow');

  await page.click('#add-question-btn');
  await fillPairTagQuestion(page, 0, tag, counterpartTag, 'q_1');
  const q2 = page.locator('.question-item[data-question-index="1"]');
  await q2.locator('.question-text').fill(priceQuestionText);
  // Advanced fields sit in a collapsed <details> (talk-editor-form-helpers.ts).
  await q2.locator('.question-advanced').evaluate((el) => {
    (el as HTMLDetailsElement).open = true;
  });
  await q2.locator('.builtin-kind').selectOption('priceRange');
  await expect(q2.locator('.builtin-pricerange-min')).toBeVisible();
  await q2.locator('.builtin-pricerange-min').fill(String(priceMin));
  await q2.locator('.builtin-pricerange-max').fill(String(priceMax));

  // "Send to Chatroom" would broadcast at once, before the other side has its own Talk; the
  // journey broadcasts explicitly instead.
  await page.locator('#talk-send-to-chatroom').setChecked(false);

  await submitTalkEditorAndWaitForOut(page, title);
  await expect(page.locator('#talk-validation-errors')).not.toBeVisible();
}

export async function enableChatbot(page: Page): Promise<void> {
  await page.locator('.nav-btn[data-view="settings"]').evaluate((element) => (element as HTMLElement).click());
  await openSettingsSection(page, SETTINGS_SECTION.talkBehavior);
  const chatbotCheckbox = page.locator('#settings-chatbot-enabled');
  if (!(await chatbotCheckbox.isChecked())) await chatbotCheckbox.click();
  await expect(chatbotCheckbox).toBeChecked();
  await page.locator('.nav-btn[data-view="talks"]').evaluate((element) => (element as HTMLElement).click());
  await waitForTabActive(page, 'talks');
}

/** The other people this user has a (non-support) conversation with. */
export function conversationPartnerIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
    return Object.values(conversations)
      .filter((c: any) => c && c.supportChannel !== true)
      .map((c: any) => String(c.otherUserId || ''))
      .filter(Boolean);
  });
}

export function dealTalks(runId: number | string) {
  return {
    iphoneTitle: `Used iPhone Deal ${runId}`,
    notebookTitle: `Used Notebook Deal ${runId}`,
    iphonePriceQuestion: `What's the price range for the used iPhone? (${runId})`,
    notebookPriceQuestion: `What's the price range for the used notebook? (${runId})`,
  };
}

/** Both create their deal Talks and turn the chatbot on; neither broadcasts yet. */
export async function prepareDealTalks(adam: Page, eve: Page, runId: number | string): Promise<void> {
  const t = dealTalks(runId);
  await createDealTalk(adam, t.iphoneTitle, t.iphonePriceQuestion, 500, 600, 'buy');
  await createDealTalk(adam, t.notebookTitle, t.notebookPriceQuestion, 300, 400, 'sell');
  await createDealTalk(eve, t.iphoneTitle, t.iphonePriceQuestion, 550, 650, 'sell');
  await createDealTalk(eve, t.notebookTitle, t.notebookPriceQuestion, 350, 450, 'buy');
  await enableChatbot(adam);
  await enableChatbot(eve);
}

/** The whole journey for two people already open in the same Nearby room (any route). */
export async function dealJourney(adam: TestActor, eve: TestActor, options: { timeoutMs?: number } = {}): Promise<void> {
  const timeout = options.timeoutMs ?? 60_000;
  const [adamId, eveId] = [await userId(adam.page), await userId(eve.page)];
  expect(adamId, 'Adam has no identity').toBeTruthy();
  expect(eveId, 'Eve has no identity').toBeTruthy();
  await expect.poll(async () => (await currentRoomId(adam.page)) !== '' && (await currentRoomId(adam.page)) === (await currentRoomId(eve.page)),
    { timeout: 60_000, message: `${adam.id} and ${eve.id} are not in the same Nearby room` }).toBe(true);

  // A phone node keeps its device core across specs (clear-database does not wipe it), so count only
  // conversations this journey opened.
  const [adamBefore, eveBefore] = [await conversationPartnerIds(adam.page), await conversationPartnerIds(eve.page)];
  const added = async (page: Page, before: string[]) => (await conversationPartnerIds(page)).filter((id) => !before.includes(id));

  await prepareDealTalks(adam.page, eve.page, Date.now());

  await goToChatrooms(adam.page);
  await openCurrentRoom(adam.page);
  await clickBroadcastUntilBulkAck(adam.page);

  await expect.poll(() => added(adam.page, adamBefore), { timeout, message: `${adam.id} never got the deal conversation` }).toContain(eveId);
  await expect.poll(() => added(eve.page, eveBefore), { timeout, message: `${eve.id} never got the deal conversation` }).toContain(adamId);
  // Two Talk-level matches between the same pair land in one conversation, and with nobody else.
  expect(await added(adam.page, adamBefore)).toEqual([eveId]);
  expect(await added(eve.page, eveBefore)).toEqual([adamId]);
}
