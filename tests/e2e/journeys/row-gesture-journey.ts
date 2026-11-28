/**
 * Talks row gestures with a finger, checked on the author's side (J-ROW-01, OPEN-121), written once
 * against TestActor: phone-path/20 runs it on phone nodes with touch screens, native-app/44 on two
 * real phones. stage1/83 covers every gesture on one screen; this proves what the author's device
 * makes of them.
 *
 * Alice makes two tag Talks and sends them; Bob has both in his Talks list. He swipes one right
 * (Like) and the other left (Pass). Bob's own list shows the Like as kept and the Pass as passed;
 * Alice's device decides Bob's Like as a match and the two get a conversation; the Pass sends her
 * nothing.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { waitForServerConversationBetween } from '../helpers/conversation-e2e';
import { dismissNotificationOverlays } from '../helpers/durable-ui';
import { touchSwipeTalkRow, waitForTabActive } from '../helpers/talks-matching-flow';
import type { TestActor } from '../helpers/test-actor';
import { userId } from '../phone-path/phone-path-helpers';
import { createTagTalk, waitForIncomingTalk } from './nearby-ring-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type SwipeRow = (page: Page, row: Locator, direction: 'left' | 'right') => Promise<void>;

function myTalkRole(page: Page, talkId: string): Promise<string> {
  return page.evaluate((id) => String(((window as any).__iinpublic_collection?.('myTalks') ?? {})[id]?.role || ''), talkId);
}

/** How the author's device decided this person's answer to the Talk (`ix/outcome`), or null. */
function outcomeFor(page: Page, talkId: string, responderId: string): Promise<any> {
  return page.evaluate(async ({ tId, rId }) => {
    const doc: any = await (window as any).__iinpublic_app?.getApp?.()?.getExchangesForE2e?.([tId]);
    return doc?.outcomes?.[tId]?.[rId] ?? null;
  }, { tId: talkId, rId: responderId });
}

export async function rowGestureJourney(alice: TestActor, bob: TestActor, swipe: SwipeRow = touchSwipeTalkRow): Promise<void> {
  const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];
  const runId = `rows-${Date.now()}`;

  // Alice's two Talks reach Bob.
  const liked = await createTagTalk(alice, `${runId} like me`);
  const passed = await createTagTalk(alice, `${runId} pass me`);
  const sent = await alice.page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.deliverPendingBroadcastTalksForE2e?.(1));
  expect(sent?.talksSent ?? 0, `${alice.id} sent nothing`).toBeGreaterThan(0);
  expect(await waitForIncomingTalk(bob.page, bob.id, liked.title)).toBe(liked.talkId);
  expect(await waitForIncomingTalk(bob.page, bob.id, passed.title)).toBe(passed.talkId);

  // Bob swipes them in his Talks list, as a person would.
  await bob.page.locator('.nav-btn[data-view="talks"]').evaluate((element) => (element as HTMLButtonElement).click());
  await waitForTabActive(bob.page, 'talks');
  const row = (title: string) => bob.page.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: title });
  await expect(row(passed.title)).toBeVisible({ timeout: 30_000 });
  // Toasts ("New Talk from …") sit over the top rows for a moment; a person would wait them out.
  await dismissNotificationOverlays(bob.page);
  await swipe(bob.page, row(passed.title), 'left');
  await expect.poll(() => myTalkRole(bob.page, passed.talkId), { timeout: 15_000, message: `${bob.id}: swipe left did not pass` }).toBe('ignored');
  await expect(row(passed.title)).toHaveCount(0);
  // The "passed" toast sits over the list for a moment; a person would wait it out.
  await dismissNotificationOverlays(bob.page);
  await expect(row(liked.title)).toBeVisible({ timeout: 30_000 });
  await swipe(bob.page, row(liked.title), 'right');
  await expect.poll(() => myTalkRole(bob.page, liked.talkId), { timeout: 15_000, message: `${bob.id}: swipe right did not like` }).toBe('copied');

  // Alice's device decides the Like as a match, and both get the conversation.
  await expect.poll(() => outcomeFor(alice.page, liked.talkId, bobId), {
    timeout: 90_000, message: `${alice.id}: ${bob.id}'s Like was not decided`,
  }).not.toBeNull();
  await Promise.all([
    waitForServerConversationBetween(alice.page, aliceId, bobId),
    waitForServerConversationBetween(bob.page, bobId, aliceId),
  ]);
  // A Pass sends nothing: by the time the Like is decided, the passed Talk has no outcome for Bob.
  expect(await outcomeFor(alice.page, passed.talkId, bobId), `${alice.id}: ${bob.id}'s Pass reached the author`).toBeNull();
}
