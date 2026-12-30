/**
 * "Erase my data, keep my ID" (FEAT-14) and the messages others still have. They are not told, and to
 * their app mine only seems to lack the old chat: it sends all of it again when our link opens, and what
 * was still on its way comes from the outbox or the mailbox (BUG-45). A mark of each message I had stays:
 * not the text, nor when it was or whose. A message I never had has none, and still arrives.
 */
import { messageMark } from '../../shared/conversation-reconcile';
import { portableSha256Hex } from '../../shared/portable-sha256';
import type { CoreRequest } from '../../core/protocol';
import type { GraphConversationMessage, GraphTabSnapshot } from '../../core/device-graph/sync/graph-host';

export type CoreRequester = (request: CoreRequest) => Promise<unknown>;

/** App data, one item per chat; the chat is named by my private key and its ID (`kept-logs.ts`). */
export const ERASED_MESSAGES = 'iinpublic_erased_messages_v1:';
const itemOf = (privateKey: string, conversationId: string) =>
  ERASED_MESSAGES + portableSha256Hex(`iinpublic-erased-chat-v1:${privateKey}:${conversationId}`);

/** The other app sends the newest 200 of a chat at most. Twice that, for the two lists are not quite the same. */
const PAGE = 200;
const PAGES = 2;
/** With those of the erases before. */
const MARKS_MAX = 800;
const CHATS_AT_ONCE = 8;

const marksIn = (item: string | undefined): string[] => {
  try {
    const marks = JSON.parse(item || '[]') as unknown;
    return Array.isArray(marks) ? marks.filter((mark): mark is string => typeof mark === 'string') : [];
  } catch { return []; }
};

/** Before the erase: `stays`, which has the marks of an earlier one, with those of now. */
export async function markMyMessages(core: CoreRequester, privateKey: string, stays: Record<string, string>): Promise<Record<string, string>> {
  const kept = { ...stays };
  const snapshot = await core({ name: 'graph.tabSnapshot', talkLimit: 1, peopleLimit: 1, scopeLimit: 1, conversationLimit: 1_000 }) as GraphTabSnapshot;
  // In the chat with TechSupport nobody compares what the two sides have, so nothing old comes back (spec §19.7).
  const chats = snapshot.conversations.map((chat) => chat.conversationId).filter((chat) => !chat.startsWith('conv_support_'));
  await Promise.all(Array.from({ length: CHATS_AT_ONCE }, async () => {
    for (let chat = chats.shift(); chat !== undefined; chat = chats.shift()) {
      const marks: string[] = [];
      let beforeEventId: string | undefined;
      for (let page = 0; page < PAGES; page += 1) {
        const rows = await core({
          name: 'graph.conversationMessages', conversationId: chat, limit: PAGE, ...(beforeEventId ? { beforeEventId } : {}),
        }) as GraphConversationMessage[];
        marks.push(...rows.map((row) => messageMark(row.sourceMessageId || row.eventId)));
        if (rows.length < PAGE) break;
        beforeEventId = rows[rows.length - 1]!.eventId;
      }
      const item = itemOf(privateKey, chat);
      const all = [...new Set([...marks, ...marksIn(kept[item])])].slice(0, MARKS_MAX);
      if (all.length) kept[item] = JSON.stringify(all);
    }
  }));
  return kept;
}

/**
 * `erasedMarks` of the message-log hooks. Read once: only an erase writes them, and it starts the app and
 * its node again. When the storage does not answer this fails, and the message is taken later.
 */
export function erasedMarksHook(core: () => CoreRequester | undefined, privateKey: () => string | undefined) {
  let items: Promise<Map<string, string[]>> | undefined;
  const readAll = async (): Promise<Map<string, string[]>> => {
    const request = core();
    if (!request) throw new Error('Device graph is unavailable');
    const all = await request({ name: 'collection.snapshot', collection: 'appData' }) as Record<string, unknown>;
    return new Map(Object.entries(all).filter(([name]) => name.startsWith(ERASED_MESSAGES)).map(([name, item]) => [name, marksIn(String(item))]));
  };
  return {
    erasedMarks: async (conversationId: string): Promise<string[]> => {
      items ??= readAll().catch((error) => { items = undefined; throw error; });
      const all = await items;
      const key = privateKey();
      // Nearly every device was never erased.
      return all.size && key ? all.get(itemOf(key, conversationId)) ?? [] : [];
    },
  };
}
