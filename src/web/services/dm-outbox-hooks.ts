/**
 * The page side of the DM outbox (`src/core/dm-outbox.ts`): the transport's records to and from the
 * device core's entries. Kept out of app.ts (architecture budget).
 */
import type { CoreRequest } from '../../core/protocol';
import type { DmOutboxEntry } from '../../core/dm-outbox';
import type { ConversationMessageWire } from './gun-message-store';
import type { DmOutboxRecord } from './direct-p2p-conversation-transport';

type CoreRequester = (request: CoreRequest) => Promise<unknown>;

/** The core entry saved with a sent message. */
export function dmOutboxEntryOf(record: DmOutboxRecord): DmOutboxEntry {
  return {
    v: 1,
    conversationId: record.conversationId,
    otherUserId: record.otherUserId,
    senderId: record.senderId,
    text: record.text,
    channel: record.channel,
    ...(record.talkId ? { talkId: record.talkId } : {}),
    wireJson: JSON.stringify(record.wire),
    createdAt: record.createdAt,
  };
}

/** `listOutbox` / `outboxDone` for the transport's message-log hooks. */
export function dmOutboxHooks(core: () => CoreRequester | undefined, me: () => string | undefined) {
  return {
    listOutbox: async (): Promise<DmOutboxRecord[]> => {
      const request = core();
      const userId = me();
      if (!request || !userId) return [];
      const entries = await request({ name: 'graph.dmOutbox' }) as Array<DmOutboxEntry & { messageId: string }>;
      return entries.flatMap((entry) => {
        if (entry.senderId !== userId) return [];
        try {
          const wire = JSON.parse(entry.wireJson) as ConversationMessageWire;
          if (!wire?.id || wire.id !== entry.messageId) return [];
          const { v: _v, wireJson: _json, messageId: _id, ...rest } = entry;
          return [{ ...rest, wire }];
        } catch {
          return [];
        }
      });
    },
    outboxDone: async (messageIds: string[]): Promise<void> => {
      const request = core();
      if (!request) throw new Error('Device graph is unavailable');
      await request({ name: 'graph.dmOutboxDone', messageIds });
    },
  };
}
