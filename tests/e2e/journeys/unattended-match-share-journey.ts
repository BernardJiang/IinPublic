/**
 * Step B of "everything goes into the node" (owner 2026-12-07): an answer to my Talk while my app
 * is closed. Alice publishes a Talk carrying a file and closes her app; her node stays on Bob's
 * list. Bob answers with the match. With no window, Alice's node makes the conversation exist and
 * sends Bob the file (an IPFS_SHARE DM, and a mailbox copy); Bob's node fetches the file from
 * hers. When Alice opens her app again it runs its own match step, which must not share twice.
 */
import { expect } from '@playwright/test';
import { createSimpleFlowTalk, goToChatrooms } from '../helpers/broadcast-cancellation-helpers';
import { clickBroadcastUntilBulkAck, enableAuthoredTalkBroadcast, readCreatedTalkFromMyTalks } from '../helpers/talk-demo-ui';
import { openIncomingTalkModal, openIncomingTalkModalByTalkId, waitForResponseModalClosed } from '../helpers/talks-matching-flow';
import type { TestActor } from '../helpers/test-actor';
import { currentRoomId, memberItem, openCurrentRoom, userId } from '../phone-path/phone-path-helpers';

type Page = TestActor['page'];

const MATCH_ANSWER = 'Yes, send the menu';

/** The IPFS_SHARE messages in a conversation, from this device's graph. */
function shareMessages(page: Page, conversationId: string): Promise<string[]> {
  return page.evaluate(async (id) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const rows = await app?.coreRequest?.({ name: 'graph.conversationMessages', conversationId: id, limit: 200 }).catch(() => []);
    return (Array.isArray(rows) ? rows : []).map((row: any) => String(row?.text || '')).filter((text: string) => text.startsWith('IPFS_SHARE:'));
  }, conversationId);
}

function hasConversationWith(page: Page, peerId: string): Promise<boolean> {
  return page.evaluate((pid) => Object.values((window as any).__iinpublic_collection?.('myConversations') ?? {})
    .some((c: any) => c?.otherUserId === pid), peerId);
}

export async function unattendedMatchShareJourney(
  alice: TestActor,
  bob: TestActor,
  app: { close(): Promise<void>; reopen(): Promise<Page> },
  options: { automaticPublication?: boolean } = {},
): Promise<{ timings: Record<string, number> }> {
  const timings: Record<string, number> = {};
  const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];
  expect(await alice.page.evaluate(() => (window as any).__iinpublic_peer_host?.()?.inNode), `${alice.id}'s app must drive its node's peer host`).toBe(true);
  const conversationId = `conv_pair_${[aliceId, bobId].sort().join('_')}`;

  await expect.poll(async () => (await currentRoomId(alice.page)) === (await currentRoomId(bob.page)) && (await currentRoomId(bob.page)) !== '',
    { timeout: 90_000, message: `${alice.id} and ${bob.id} are not in the same Nearby room` }).toBe(true);
  await openCurrentRoom(alice.page);
  await openCurrentRoom(bob.page);
  await expect(memberItem(alice.page, bobId)).toBeAttached({ timeout: 120_000 });
  await expect(memberItem(bob.page, aliceId)).toBeAttached({ timeout: 120_000 });

  // Alice's Talk, with a file attached in the editor (her node keeps the bytes).
  const title = `Menu talk ${Date.now()}`;
  const fileText = `menu bytes ${Date.now()}`;
  await createSimpleFlowTalk(alice.page, title, MATCH_ANSWER, 'No thanks', {
    isPublic: false, attachment: { name: 'menu.txt', mimeType: 'text/plain', buffer: Buffer.from(fileText, 'utf8') },
  });
  let attachment = { cid: '', sizeBytes: 0 };
  await expect.poll(async () => {
    attachment = await alice.page.evaluate((wanted) => {
      const mine = ((window as any).__iinpublic_collection?.('myTalks') ?? {}) as Record<string, any>;
      const entry = Object.values(mine).find((row: any) => row?.role === 'created' && row?.title === wanted) as any;
      const file = (entry?.fullTalk ?? entry)?.ipfsAttachments?.[0];
      return { cid: String(file?.cid || ''), sizeBytes: Number(file?.sizeBytes) || 0 };
    }, title);
    return attachment.cid;
  }, { timeout: 60_000, message: `${alice.id}'s Talk has no attached file` }).not.toBe('');
  expect(attachment.cid).toBeTruthy();

  const { talkId } = await readCreatedTalkFromMyTalks(alice.page, title);
  const publishStarted = Date.now();
  if (options.automaticPublication) {
    await enableAuthoredTalkBroadcast(alice.page, talkId);
    await expect.poll(() => alice.page.evaluate(async (id) => {
      const mine = await (window as any).__iinpublic_app.getApp().coreRequest({ name: 'collection.snapshot', collection: 'myTalks' });
      return mine[id]?.disabled === false;
    }, talkId), { timeout: 30_000 }).toBe(true);
    await openIncomingTalkModalByTalkId(bob.page, talkId, title);
  } else {
    await goToChatrooms(alice.page);
    await openCurrentRoom(alice.page);
    await clickBroadcastUntilBulkAck(alice.page, { talkIds: [talkId] });
    await openIncomingTalkModal(bob.page, title);
  }
  timings.publishToReceivedMs = Date.now() - publishStarted;

  // Alice closes her app; Bob answers with the match.
  const closedAt = Date.now();
  await app.close();
  await bob.page.locator(`input.choice-radio[data-answer-text="${MATCH_ANSWER}"][data-mode="manual"]`).first().click();
  await waitForResponseModalClosed(bob.page);
  const answeredAt = Date.now();

  // Alice's node sends Bob the file with her app closed; his node keeps it.
  await expect.poll(async () => (await shareMessages(bob.page, conversationId)).length, {
    timeout: 240_000, message: `${alice.id}'s node did not share her Talk's file with her app closed`,
  }).toBeGreaterThanOrEqual(1);
  timings.answerToShareMs = Date.now() - answeredAt;
  timings.closedToShareMs = Date.now() - closedAt;
  await expect.poll(() => bob.page.evaluate(async (cid) => {
    const bytes = await (window as any).__iinpublic_app.getApp().contentNodeService.readLocalBlock(cid);
    return bytes ? bytes.length : 0;
  }, attachment.cid), { timeout: 120_000, message: `${bob.id}'s node did not keep the shared file` }).toBe(attachment.sizeBytes);
  timings.answerToFileMs = Date.now() - answeredAt;

  // Alice opens her app again: the conversation is there, and the file was shared once.
  const reopenedAt = Date.now();
  const page = await app.reopen();
  await expect.poll(() => hasConversationWith(page, bobId), { timeout: 120_000, message: `${alice.id} has no conversation with ${bob.id} after reopening` }).toBe(true);
  timings.reopenToConversationMs = Date.now() - reopenedAt;
  // Her window's own match step has had its chance to share again (it must not).
  await page.waitForTimeout(15_000);
  expect(await shareMessages(page, conversationId), 'the file was shared more than once').toHaveLength(1);
  expect(await shareMessages(bob.page, conversationId), `${bob.id} got the file share more than once`).toHaveLength(1);
  return { timings };
}
