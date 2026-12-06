/**
 * J-AUTO-04 on the phone route (owner direction 2026-12-06, step 3): the app's node answers a Talk
 * while no window is open. Alice answers her own private Talk (so her chatbot knows the answer)
 * and closes her app; her phone node keeps its place on Bob's Nearby list. Bob publishes a Talk
 * asking the same question. With no window on Alice's phone, her node takes the Talk in, its
 * chatbot answers, and Bob's device records the match. When Alice opens her app again, it does its
 * own part of that answer: the conversation with Bob is there.
 */
import { expect, test, type Page } from '@playwright/test';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { closeUsers, currentRoomId, memberItem, openCurrentRoom, openUser, resetPhonePath, userId, type JourneyUser } from './phone-path-helpers';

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

test.describe('The node answers with no window open', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('J-AUTO-04: Alice\'s app is closed; her node\'s chatbot answers Bob\'s Talk', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];
    expect(await alice.page.evaluate(() => (window as any).__iinpublic_peer_host?.()?.inNode)).toBe(true);

    await expect.poll(async () => (await currentRoomId(alice!.page)) === (await currentRoomId(bob!.page)) && (await currentRoomId(bob!.page)) !== '',
      { timeout: 60_000, message: 'Alice and Bob are not in the same Nearby room' }).toBe(true);
    await openCurrentRoom(alice.page);
    await openCurrentRoom(bob.page);
    await expect(memberItem(alice.page, bobId)).toBeAttached({ timeout: 90_000 });
    await expect(memberItem(bob.page, aliceId)).toBeAttached({ timeout: 90_000 });

    // Alice answers her own private Talk: her chatbot learns the answer to QUESTION.
    const run = Date.now();
    await createSimpleFlowTalk(alice.page, `Unattended A ${run}`, MATCH_ANSWER, IGNORE_ANSWER, { isPublic: false, timeoutMs: 30_000, questionText: QUESTION });
    await myTalkId(alice.page, `Unattended A ${run}`);
    // Her device's chatbot knows it (the node answers from the same device graph).
    await expect.poll(() => chatbotKnows(alice!.page), { timeout: 60_000, message: 'Alice\'s chatbot never learnt her answer' }).toBe(true);

    // Alice closes her app. Her phone node keeps running (and stays on Bob's list).
    const closedAt = Date.now();
    await alice.page.close();

    const bobsTalk = `Unattended B ${run}`;
    await createSimpleFlowTalk(bob.page, bobsTalk, MATCH_ANSWER, IGNORE_ANSWER, { timeoutMs: 30_000, questionText: QUESTION });
    const bobsTalkId = await myTalkId(bob.page, bobsTalk);
    await expect.poll(() => matchedTalkIds(bob!.page, aliceId), { timeout: 180_000, message: 'Alice\'s node did not answer Bob\'s Talk with her app closed' })
      .toContain(bobsTalkId);
    test.info().annotations.push({ type: 'timing', description: JSON.stringify({ closedToMatchMs: Date.now() - closedAt }) });

    // Alice opens her app again: it does its own part of the node's answer.
    const reopened = await openUser(browser, 'Alice', 'phoneA', { context: alice.context, ...(alice.nodeUrl ? { baseUrl: alice.nodeUrl } : {}) });
    alice = { ...alice, page: reopened.page };
    await expect.poll(() => hasConversationWith(alice!.page, bobId), { timeout: 90_000, message: 'Alice has no conversation with Bob after reopening' }).toBe(true);
  });
});
