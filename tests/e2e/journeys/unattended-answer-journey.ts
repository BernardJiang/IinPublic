/**
 * J-AUTO-04 (owner direction 2026-12-06, step 3): the app's node answers a Talk while no window is
 * open. Written once against TestActor; the phone-path spec (27) and two real phones (native-app/48)
 * each say how Alice's app is closed and opened again.
 *
 * Alice answers her own private Talk (so her chatbot knows the answer) and closes her app; her
 * node stays on Bob's Nearby list. Bob publishes a Talk asking the same question. With no window,
 * Alice's node takes it in and its chatbot answers; Bob's device records the match. When Alice
 * opens her app again it does its own part of that answer: the conversation with Bob is there.
 */
import { expect } from '@playwright/test';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { publishStarterTalk, receivedStarterTalk, selectStarterTalk, teachStarterFlow, type StarterTalkFixture } from '../helpers/starter-talk-fixture';
import type { TestActor } from '../helpers/test-actor';
import { currentRoomId, memberItem, openCurrentRoom, userId } from '../phone-path/phone-path-helpers';

type Page = TestActor['page'];

const QUESTION = 'Tea at the harbour on Sunday?';
const MATCH_ANSWER = 'Yes, count me in';
const IGNORE_ANSWER = 'Not this time';

async function myTalkId(page: Page, title: string): Promise<string> {
  let id = '';
  await expect.poll(async () => {
    id = await page.evaluate((wanted) => {
      const mine = ((window as any).__iinpublic_collection?.('myTalks') ?? {}) as Record<string, any>;
      return Object.keys(mine).find((key) => mine[key]?.role === 'created' && mine[key]?.title === wanted) ?? '';
    }, title);
    return id;
  }, { timeout: 30_000, message: `no created Talk "${title}"` }).not.toBe('');
  return id;
}

function matchedTalkIds(page: Page, responderId: string): Promise<string[]> {
  return page.evaluate(async (responder) => {
    const doc: any = await (window as any).__iinpublic_app?.getApp?.()?.getExchangesForE2e?.();
    return Object.entries(doc?.outcomes ?? {})
      .filter(([, byResponder]: [string, any]) => byResponder?.[responder]?.outcome === 'matched')
      .map(([talkId]) => talkId.split('__')[0]!);
  }, responderId);
}

/** Whether this device's chatbot answers a fresh Talk asking QUESTION (graph.chatbot, as the node asks). */
function chatbotKnows(page: Page): Promise<boolean> {
  return page.evaluate(async ({ question, yes, no }) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const view = await app?.coreRequest?.({ name: 'graph.chatbot', talk: { type: 'flow', language: 'en', title: 'probe', questions: [
      { id: 'p1', text: question, answers: [{ id: 'y', text: yes, isMatch: true, isTerminal: true }, { id: 'n', text: no, isIgnore: true, isTerminal: true }] },
    ] } }).catch(() => null);
    return Array.isArray(view?.answers) && view.answers.length > 0;
  }, { question: QUESTION, yes: MATCH_ANSWER, no: IGNORE_ANSWER });
}

function hasConversationWith(page: Page, peerId: string): Promise<boolean> {
  return page.evaluate((pid) => {
    const conversations = (window as any).__iinpublic_collection?.('myConversations') ?? {};
    return Object.values(conversations).some((c: any) => c?.otherUserId === pid);
  }, peerId);
}

type UnattendedAnswerApp = {
  close(): Promise<void>;
  reopen(): Promise<Page>;
  /** Questions Alice's node kept for her while closed (`GET /api/peer/waiting`), where reachable. */
  waiting?(): Promise<number>;
};

type PreparedUnattendedAnswer = {
  aliceId: string;
  bobId: string;
  run: number;
  bobsStarter?: StarterTalkFixture;
};

/** Prepare the preference before the Activity closes. The phone can also publish an attachment at this point. */
export async function prepareUnattendedAnswer(
  alice: TestActor,
  bob: TestActor,
  options: { useStarterTalk?: boolean } = {},
): Promise<PreparedUnattendedAnswer> {
  const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];
  expect(await alice.page.evaluate(() => (window as any).__iinpublic_peer_host?.()?.inNode), `${alice.id}'s app must drive its node's peer host`).toBe(true);

  await expect.poll(async () => (await currentRoomId(alice.page)) === (await currentRoomId(bob.page)) && (await currentRoomId(bob.page)) !== '',
    { timeout: 90_000, message: `${alice.id} and ${bob.id} are not in the same Nearby room` }).toBe(true);
  await openCurrentRoom(alice.page);
  await openCurrentRoom(bob.page);
  await expect(memberItem(alice.page, bobId)).toBeAttached({ timeout: 120_000 });
  await expect(memberItem(bob.page, aliceId)).toBeAttached({ timeout: 120_000 });

  const run = Date.now();
  const languages = options.useStarterTalk ? await Promise.all([alice, bob].map(({ page }) =>
    page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.getUiLanguage()))) : [];
  let bobsStarter: StarterTalkFixture | undefined;
  if (options.useStarterTalk && languages[0] === languages[1]) {
    const [alicesStarter, starter] = await Promise.all([selectStarterTalk(alice.page, 'coffee'), selectStarterTalk(bob.page, 'coffee')]);
    bobsStarter = starter;
    const expected = starter.talkData.questions!.map((question, index, all) => {
      const next = all[index + 1];
      const choice = question.answers.find((answer) => next ? answer.nextQuestionId === next.id : answer.isMatch === true);
      expect(choice).toBeDefined();
      return { questionId: question.id, answerId: choice!.id };
    });
    expect(expected).toHaveLength(2);
    const knownAnswers = () => alice.page.evaluate(async (talk) => {
      const app = (window as any).__iinpublic_app.getApp();
      const result = await app.coreRequest({ name: 'graph.chatbot', talk });
      return (result?.answers ?? []).map(({ questionId, answerId }: { questionId: string; answerId: string }) => ({ questionId, answerId }));
    }, starter.talkData);
    expect(await knownAnswers()).toEqual([]);
    expect(await receivedStarterTalk(alice.page, starter)).toBe(false);
    await teachStarterFlow(alice.page, alicesStarter);
    // The actual recipient's chatbot must know both answers to Bob's exact private starter
    // before the Activity closes. A catalog copy or a partial preference cannot satisfy this.
    await expect.poll(knownAnswers, { timeout: 90_000, message: `${alice.id}'s chatbot never learnt both starter answers` }).toEqual(expected);
    expect(await matchedTalkIds(bob.page, aliceId)).toEqual([]);
    expect(await hasConversationWith(alice.page, bobId)).toBe(false);
    expect(await hasConversationWith(bob.page, aliceId)).toBe(false);
  } else {
    if (options.useStarterTalk) console.log('[unattended] distinct UI languages; use the common authored question');
    await createSimpleFlowTalk(alice.page, `Unattended A ${run}`, MATCH_ANSWER, IGNORE_ANSWER, { isPublic: false, timeoutMs: 60_000, questionText: QUESTION });
    await myTalkId(alice.page, `Unattended A ${run}`);
    // Closing the app right after creating a Talk can beat its self-answer to the graph.
    await expect.poll(() => chatbotKnows(alice.page), { timeout: 90_000, message: `${alice.id}'s chatbot never learnt her answer` }).toBe(true);
  }
  return { aliceId, bobId, run, bobsStarter };
}

export async function unattendedAnswerJourney(
  alice: TestActor,
  bob: TestActor,
  app: UnattendedAnswerApp,
  options: { useStarterTalk?: boolean } = {},
): Promise<{ timings: Record<string, number> }> {
  const prepared = await prepareUnattendedAnswer(alice, bob, options);
  const closedAt = Date.now();
  await app.close();
  return answerWithClosedApp(alice, bob, prepared, app, closedAt);
}

/** Continue against the same running node once the Activity has closed. */
export async function answerWithClosedApp(
  alice: TestActor,
  bob: TestActor,
  prepared: PreparedUnattendedAnswer,
  app: Pick<UnattendedAnswerApp, 'reopen' | 'waiting'>,
  closedAt: number,
): Promise<{ timings: Record<string, number> }> {
  const timings: Record<string, number> = {};
  const { aliceId, bobId, run, bobsStarter } = prepared;
  let bobsTalkIds: string[];
  if (bobsStarter) {
    await publishStarterTalk(bob.page, bobsStarter);
    bobsTalkIds = [bobsStarter.talkId, bobsStarter.graphTalkId];
  } else {
    const bobsTalk = `Unattended B ${run}`;
    await createSimpleFlowTalk(bob.page, bobsTalk, MATCH_ANSWER, IGNORE_ANSWER, { timeoutMs: 60_000, questionText: QUESTION });
    bobsTalkIds = [await myTalkId(bob.page, bobsTalk)];
  }
  const publishedAt = Date.now();
  await expect.poll(async () => (await matchedTalkIds(bob.page, aliceId)).some((id) => bobsTalkIds.includes(id)),
    { timeout: 240_000, message: `${alice.id}'s node did not answer ${bob.id}'s Talk with her app closed` }).toBe(true);
  timings.closedToMatchMs = Date.now() - closedAt;
  timings.publishedToMatchMs = Date.now() - publishedAt;

  if (app.waiting) {
    // A Talk her chatbot cannot answer is kept for her, and her phone is told a question waits.
    await createSimpleFlowTalk(bob.page, `Unattended C ${run}`, 'Sure', 'No thanks', { timeoutMs: 60_000, questionText: 'Do you like jazz on Fridays?' });
    const keptAt = Date.now();
    await expect.poll(() => app.waiting!(), { timeout: 180_000, message: `${alice.id}'s node did not keep the question it could not answer` }).toBeGreaterThanOrEqual(1);
    timings.publishedToWaitingMs = Date.now() - keptAt;
  }

  // Alice opens her app again: it does its own part of the node's answer.
  const reopenedAt = Date.now();
  const page = await app.reopen();
  await expect.poll(() => hasConversationWith(page, bobId), { timeout: 120_000, message: `${alice.id} has no conversation with ${bob.id} after reopening` }).toBe(true);
  timings.reopenToConversationMs = Date.now() - reopenedAt;
  if (app.waiting) {
    // The question her node kept is hers to answer now, and the phone stops counting it.
    await expect.poll(() => incomingTitles(page), { timeout: 120_000, message: `${alice.id}'s kept question is not in her Talks after reopening` })
      .toContain(`Unattended C ${run}`);
    await expect.poll(() => app.waiting!(), { timeout: 60_000, message: `${alice.id}'s node still counts a waiting question with her app open` }).toBe(0);
  }
  return { timings };
}

/** Titles of the Talks waiting in this device's incoming list. */
function incomingTitles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const rows: any[] = (await app?.getLocalIncomingClustersForE2e?.()) ?? [];
    return rows.map((row) => String(row?.title ?? row?.latestTalk?.title ?? ''));
  });
}

/**
 * The same, with Alice's chatbot turned off before she closes her app (REQ-MOBILE-BG: respect the
 * auto-answer setting). Her node must not answer Bob's Talk even though her chatbot knows the
 * answer: it keeps it as a question waiting for her, and Bob records no match.
 */
export async function unattendedChatbotOffJourney(
  alice: TestActor,
  bob: TestActor,
  app: { close(): Promise<void>; reopen(): Promise<Page>; waiting(): Promise<number> },
): Promise<void> {
  const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];
  await expect.poll(async () => (await currentRoomId(alice.page)) === (await currentRoomId(bob.page)) && (await currentRoomId(bob.page)) !== '',
    { timeout: 90_000, message: `${alice.id} and ${bob.id} are not in the same Nearby room` }).toBe(true);
  await openCurrentRoom(alice.page);
  await openCurrentRoom(bob.page);
  await expect(memberItem(alice.page, bobId)).toBeAttached({ timeout: 120_000 });
  await expect(memberItem(bob.page, aliceId)).toBeAttached({ timeout: 120_000 });

  const run = Date.now();
  await createSimpleFlowTalk(alice.page, `Chatbot off A ${run}`, MATCH_ANSWER, IGNORE_ANSWER, { isPublic: false, timeoutMs: 60_000, questionText: QUESTION });
  await myTalkId(alice.page, `Chatbot off A ${run}`);
  await expect.poll(() => chatbotKnows(alice.page), { timeout: 90_000, message: `${alice.id}'s chatbot never learnt her answer` }).toBe(true);

  // Alice turns her chatbot off. The app sends its settings to the node every 5 s
  // (SETTINGS_PUSH_MS, src/peer-host/client.ts): one full period plus a margin before closing.
  await alice.page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.setChatbotEnabled(false));
  await alice.page.waitForTimeout(7_000);
  await app.close();

  const bobsTalk = `Chatbot off B ${run}`;
  await createSimpleFlowTalk(bob.page, bobsTalk, MATCH_ANSWER, IGNORE_ANSWER, { timeoutMs: 60_000, questionText: QUESTION });
  const bobsTalkId = await myTalkId(bob.page, bobsTalk);
  // Kept for her, not answered: the waiting count is the positive signal that it arrived.
  await expect.poll(() => app.waiting(), { timeout: 180_000, message: `${alice.id}'s node did not keep the Talk with her chatbot off` }).toBeGreaterThanOrEqual(1);
  expect(await matchedTalkIds(bob.page, aliceId), `${alice.id}'s node answered with her chatbot off`).not.toContain(bobsTalkId);

  const page = await app.reopen();
  await expect.poll(() => incomingTitles(page), { timeout: 120_000, message: `${alice.id}'s kept Talk is not in her Talks after reopening` }).toContain(bobsTalk);
  expect(await matchedTalkIds(bob.page, aliceId), `the reopened app answered with the chatbot off`).not.toContain(bobsTalkId);
}
