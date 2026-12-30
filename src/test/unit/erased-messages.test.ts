/**
 * After "Erase my data, keep my ID" the others still have the old chats and their apps send them again
 * (BUG-45). What stays is a mark of each message I had: enough to refuse it, too little to tell anything.
 */
import { computeMissingForPeer, messageMark } from '../../shared/conversation-reconcile';
import { hadBeforeErase } from '../../web/services/direct-p2p-conversation-transport';
import { ERASED_MESSAGES, erasedMarksHook, markMyMessages } from '../../web/services/erased-messages';

type Chats = Record<string, string[]>;
const id = (chat: string, n: number) => `msg_17985977${String(n).padStart(5, '0')}_${chat}`;
/** A device core with these chats, each its messages oldest first, and this app data. */
function core(chats: Chats, appData: Record<string, unknown> = {}) {
  const asked: any[] = [];
  const request = async (r: any) => {
    asked.push(r);
    if (r.name === 'collection.snapshot') { expect(r.collection).toBe('appData'); return appData; }
    if (r.name === 'graph.tabSnapshot') return { conversations: Object.keys(chats).map((conversationId) => ({ conversationId })) };
    expect(r.name).toBe('graph.conversationMessages');
    const rows = chats[r.conversationId]!.map((source, i) => ({ eventId: `e${String(i).padStart(5, '0')}`, sourceMessageId: source })).reverse();
    return rows.filter((row) => !r.beforeEventId || row.eventId < r.beforeEventId).slice(0, Math.min(200, r.limit));
  };
  return { request, asked };
}
const hooksOf = (request: (r: any) => Promise<any>, key = 'my-key') => ({ ...erasedMarksHook(() => request, () => key) }) as any;

it('knows the messages I had, in their chat, and no other', async () => {
  const kept = await markMyMessages(core({ 'conv_me_bob': [id('b', 1), id('b', 2)], 'conv_me_eva': [id('e', 1)], 'conv_support_me': [id('s', 1)], empty: [] }).request, 'my-key', { other: 'stays' });
  const names = Object.keys(kept).filter((name) => name.startsWith(ERASED_MESSAGES));
  expect(names).toHaveLength(2);
  expect(kept.other).toBe('stays');
  // Neither whose, nor when, nor which.
  expect(JSON.stringify(kept)).not.toMatch(/bob|eva|support|msg_|17985977/);

  const hooks = hooksOf(core({}, kept).request);
  expect(await hadBeforeErase(hooks, 'conv_me_bob', id('b', 2))).toBe(true);
  expect(await hadBeforeErase(hooks, 'conv_me_eva', id('e', 1))).toBe(true);
  // On its way when I erased, never here: it still arrives.
  expect(await hadBeforeErase(hooks, 'conv_me_bob', id('b', 3))).toBe(false);
  expect(await hadBeforeErase(hooks, 'conv_me_eva', id('b', 1))).toBe(false);
  expect(await hadBeforeErase(hooksOf(core({}, kept).request, 'another key'), 'conv_me_bob', id('b', 1))).toBe(false);
  expect(await hadBeforeErase(undefined, 'conv_me_bob', id('b', 1))).toBe(false);
});

it('covers all that the other app can send of a long chat, over a second erase too', async () => {
  const long = Array.from({ length: 450 }, (_, i) => id('b', i));
  const first = await markMyMessages(core({ chat: long }).request, 'my-key', {});
  const second = await markMyMessages(core({ chat: [id('b', 900)] }).request, 'my-key', first);
  const marks = await hooksOf(core({}, second).request).erasedMarks('chat');
  expect(marks).toContain(messageMark(id('b', 900)));
  // Their newest 200 of the old chat, and some to spare.
  for (const old of long.slice(-400)) expect(marks).toContain(messageMark(old));
});

it('is read once, and a storage that does not answer is not taken for "never had it"', async () => {
  const kept = await markMyMessages(core({ chat: [id('b', 1)] }).request, 'my-key', {});
  const good = core({}, kept);
  let answers = false;
  const hooks = hooksOf((r) => (answers ? good.request(r) : Promise.reject(new Error('timed out'))));
  await expect(hadBeforeErase(hooks, 'chat', id('b', 1))).rejects.toThrow('timed out');
  answers = true;
  expect(await hadBeforeErase(hooks, 'chat', id('b', 1))).toBe(true);
  expect(await hadBeforeErase(hooks, 'chat', id('b', 2))).toBe(false);
  expect(good.asked).toHaveLength(1);
});

it('the other app does not send again what I say I had', () => {
  const message = (n: number) => ({ id: id('b', n), senderId: 'bob', text: 't', timestamp: new Date(n).toISOString(), channel: 'known', transport: 'direct-p2p' });
  const theirs = [message(1), message(2), message(3)];
  const asked = { conversationId: 'chat', messageIds: [id('b', 3)] };
  expect(computeMissingForPeer('chat', theirs, asked).map((m) => m.id)).toEqual([id('b', 1), id('b', 2)]);
  expect(computeMissingForPeer('chat', theirs, { ...asked, had: [messageMark(id('b', 1))] }).map((m) => m.id)).toEqual([id('b', 2)]);
});
