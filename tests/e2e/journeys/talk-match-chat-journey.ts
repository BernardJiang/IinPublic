/**
 * The core loop between two people, written once against TestActor (docs/testing/
 * android-core-test-plan.md, conversion step 2): phone-path/02 runs it with host phone nodes and
 * native-app/37 with two real phones. Every step is checked on the receiving side.
 *
 *   J-ROOM-01  both are in the same Nearby room and see each other in it;
 *   J-TALK-01  A writes and broadcasts a talk;
 *   J-TALK-02  B receives it and gives the matching answer;
 *   J-TALK-03  both get the conversation and the direct P2P channel connects;
 *   J-CHAT-01  a message A sends appears on B's screen;
 *   J-CHAT-04  sending never makes anyone wait (dm-speed-journey.ts).
 */
import { expect } from '@playwright/test';
import { createSimpleFlowTalk, goToChatrooms } from '../helpers/broadcast-cancellation-helpers';
import { clickBroadcastUntilBulkAck, readCreatedTalkFromMyTalks } from '../helpers/talk-demo-ui';
import { openIncomingTalkModal, waitForResponseModalClosed } from '../helpers/talks-matching-flow';
import { openReceivedStarterTalk, publishStarterTalk, receivedStarterTalk, selectStarterTalk, type StarterTalkName } from '../helpers/starter-talk-fixture';
import { prepareDirectP2PConversation } from '../helpers/p2p-transport-e2e';
import { fetchUserConversations } from '../helpers/conversation-e2e';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import type { TestActor } from '../helpers/test-actor';
import { dmSpeedJourney } from './dm-speed-journey';
import { currentRoomId, memberItem, openCurrentRoom, stageName, userId } from '../phone-path/phone-path-helpers';

const MATCH_ANSWER = 'Yes match';
type MatchJourneyOptions = { afterBroadcast?: (title: string) => Promise<void>; starterTalk?: StarterTalkName };

export async function reopenConversationFromContacts(page: TestActor['page'], peerId: string): Promise<void> {
  const overlay = page.locator('#conversation-detail-overlay');
  if (await overlay.isVisible().catch(() => false)) {
    await page.locator('#back-from-conversation').click();
  }
  // A person view left open (it lies over the lists and the bottom bar) goes back first too.
  for (let i = 0; i < 3 && await page.locator('#peer-detail-overlay').isVisible().catch(() => false); i++) {
    await page.locator('#back-from-peer-detail').click();
  }
  // Clicked in the page: a person view's sort buttons can lie over the bottom bar at this size and
  // take a pointer click (seen in phone-path/16), as native-app/43 also found on phones.
  await page.locator('.nav-btn[data-view="contacts"]').evaluate((element) => (element as HTMLElement).click());
  await expect(page.locator('.nav-btn[data-view="contacts"].active')).toBeVisible({ timeout: 20_000 });
  const row = page
    .locator(`#contacts-list .contact-item[data-contact-user-id="${peerId}"]`)
    .first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.locator('.contact-item-name').click();
  if (!(await overlay.isVisible().catch(() => false))) {
    const peerDetail = page.locator('#peer-detail-overlay');
    await expect(peerDetail).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-testid="dm-thread-entry"]').click();
  }
  await expect(overlay).toBeVisible({ timeout: 20_000 });
}

/**
 * J-ROOM-01 .. J-TALK-03: both in the same Nearby room and seeing each other, A broadcasts a
 * Talk, B answers it as a match, both get the conversation with the direct link up, and both have
 * it open. Shared by the full journey below and journeys that start from a match
 * (dm-toast-journey.ts, phone-path/25).
 */
export async function matchIntoConversation(
  alice: TestActor,
  bob: TestActor,
  lap: (name: string) => void = () => undefined,
  options: MatchJourneyOptions = {},
): Promise<{ conversationId: string; aliceId: string; bobId: string }> {
  const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];

  await expect.poll(async () => (await currentRoomId(alice.page)) === (await currentRoomId(bob.page)) && (await currentRoomId(bob.page)) !== '',
    { timeout: 60_000, message: `${alice.id} and ${bob.id} are not in the same Nearby room` }).toBe(true);
  await openCurrentRoom(alice.page);
  await openCurrentRoom(bob.page);
  await expect(memberItem(alice.page, bobId)).toBeAttached({ timeout: 60_000 });
  await expect(memberItem(bob.page, aliceId)).toBeAttached({ timeout: 60_000 });
  lap('sameRoom');

  const starter = options.starterTalk ? await selectStarterTalk(alice.page, options.starterTalk) : undefined;
  const title = starter?.title ?? `Journey talk ${Date.now()}`;
  if (starter) {
    expect(await receivedStarterTalk(bob.page, starter)).toBe(false);
    lap('prepareStarter');
    await publishStarterTalk(alice.page, starter);
  } else {
    await createSimpleFlowTalk(alice.page, title, MATCH_ANSWER, 'No mismatch', { isPublic: false });
    lap('writeTalk');
    await goToChatrooms(alice.page);
    await openCurrentRoom(alice.page);
    const { talkId } = await readCreatedTalkFromMyTalks(alice.page, title);
    await clickBroadcastUntilBulkAck(alice.page, { talkIds: [talkId] });
  }
  await options.afterBroadcast?.(title);
  lap('broadcast');

  if (starter) await openReceivedStarterTalk(bob.page, starter);
  else await openIncomingTalkModal(bob.page, title);
  lap('received');
  if (starter) {
    const questions = starter.talkData.questions!;
    expect(questions.length).toBeGreaterThan(1);
    for (const [index, question] of questions.entries()) {
      const next = questions[index + 1];
      const answer = question.answers.find((choice) => next ? choice.nextQuestionId === next.id : choice.isMatch === true);
      expect(answer, `matching answer for ${question.text}`).toBeDefined();
      await expect(bob.page.locator('#talk-response-modal')).toContainText(question.text);
      await bob.page.locator(`#talk-response-modal input.choice-radio[data-answer-id="${answer!.id}"][data-mode="manual"]`).click();
    }
  } else {
    await bob.page.locator(`input.choice-radio[data-answer-text="${MATCH_ANSWER}"][data-mode="manual"]`).first().click();
  }
  // What each person sees after B's tap, timed from the tap (each polled at its own pace, ~100 ms
  // plus one page read over adb on phones): printed as [match-timeline].
  const tappedAt = Date.now();
  const timeline: Record<string, number> = {};
  // E2E_MATCH_TRACE=1: both pages' console lines, stamped with ms since the tap.
  const trace = process.env.E2E_MATCH_TRACE === '1';
  const traced = (who: string) => (message: { text(): string }) => {
    console.log(`[trace +${Date.now() - tappedAt}] ${who} ${message.text().slice(0, 220)}`);
  };
  const [aliceTrace, bobTrace] = [traced('A'), traced('B')];
  if (trace) { alice.page.on('console', aliceTrace); bob.page.on('console', bobTrace); }
  const when = async (name: string, seen: () => Promise<boolean>): Promise<void> => {
    await expect.poll(seen, { timeout: 120_000, intervals: [100], message: name }).toBe(true);
    timeline[name] = Date.now() - tappedAt;
  };
  const conversationWith = (page: TestActor['page'], me: string, other: string) => async () =>
    (await fetchUserConversations(page, me)).some((c) => c?.otherUserId === other);
  const rowFor = (page: TestActor['page'], other: string) => async () => page.evaluate((id) => {
    const rows = (window as any).__iinpublic_app?.getApp?.()?.uiManager?.getMyConversations?.() ?? {};
    return Object.values(rows).some((row: any) => row?.otherUserId === id);
  }, other);
  await Promise.all([
    waitForResponseModalClosed(bob.page).then(() => { timeline.bobAnswerClosed = Date.now() - tappedAt; }),
    when('bobSeesMatch', rowFor(bob.page, aliceId)),
    when('aliceSeesMatch', rowFor(alice.page, bobId)),
    when('bobHasConversation', conversationWith(bob.page, bobId, aliceId)),
    when('aliceHasConversation', conversationWith(alice.page, aliceId, bobId)),
  ]);

  const [bobName, aliceName] = [await stageName(bob.page), await stageName(alice.page)];
  const conversationId = await prepareDirectP2PConversation(
    alice.page, bob.page, aliceId, bobId, bobName, aliceName,
  );
  timeline.bothLinked = Date.now() - tappedAt;
  if (trace) { alice.page.off('console', aliceTrace); bob.page.off('console', bobTrace); }
  console.log(`[match-timeline] ${JSON.stringify(timeline)}`);
  await Promise.all([
    reopenConversationFromContacts(alice.page, bobId),
    reopenConversationFromContacts(bob.page, aliceId),
  ]);
  lap('matchAndP2P');
  return { conversationId, aliceId, bobId };
}

export async function talkMatchChatJourney(alice: TestActor, bob: TestActor, options: MatchJourneyOptions = {}): Promise<{ timings: Record<string, number> }> {
  const timings: Record<string, number> = {};
  const lap = (() => { let last = Date.now(); return (name: string) => { timings[name] = Date.now() - last; last = Date.now(); }; })();
  await matchIntoConversation(alice, bob, lap, options);

  const hello = `hello from ${alice.id} ${Date.now()}`;
  const composer = alice.page.locator('#conversation-message-input');
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await composer.fill(hello);
  await alice.page.locator('#send-conversation-message').click();
  await expect(composer).toHaveValue('');
  await waitForMessageVisible(bob.page, hello, 30_000);
  lap('dm');
  Object.assign(timings, await dmSpeedJourney(alice, bob));
  return { timings };
}
