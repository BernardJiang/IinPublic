/**
 * DM outbox (2026-11-30, phone-path/26, native-app/45): a sent DM is saved with a "still to
 * deliver" record in the same write, and the record is removed only once the other app
 * acknowledged the message or the mailbox stored it. Until then the record is re-sent at start
 * (and while the app runs), so a phone that dies right after Send no longer loses a message it
 * had saved. Delivery state used to live only in memory: a sender killed during the recipient's
 * key lookup kept the message but never sent it.
 *
 * The record holds the wire (already end-to-end encrypted when the recipient's key was known)
 * and the plaintext the sender's own history already holds; it lives in the device graph's own
 * `mine/` souls, which the sharing policy never sends to the hub.
 */
import type { NodeValue } from './device-graph/node-store';

export type DmOutboxEntry = {
  v: 1;
  conversationId: string;
  otherUserId: string;
  senderId: string;
  text: string;
  channel: string;
  talkId?: string;
  /** The ConversationMessageWire, as sent (JSON). */
  wireJson: string;
  createdAt: number;
};

/** A recipient who has not been reachable for this long is not tried again. */
export const DM_OUTBOX_TTL_MS = 14 * 24 * 60 * 60_000;
/** At most this many entries are handed back for resending. */
export const DM_OUTBOX_MAX_ENTRIES = 500;

export const dmOutboxSoul = (prefix: string) => `${prefix}mine/dm-outbox`;

export function serializeDmOutboxEntry(entry: DmOutboxEntry): string {
  return JSON.stringify(entry);
}

export function parseDmOutboxEntry(raw: NodeValue | undefined): DmOutboxEntry | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const entry = JSON.parse(raw) as Partial<DmOutboxEntry>;
    if (entry?.v !== 1
      || typeof entry.conversationId !== 'string'
      || typeof entry.otherUserId !== 'string'
      || typeof entry.senderId !== 'string'
      || typeof entry.text !== 'string'
      || typeof entry.wireJson !== 'string'
      || typeof entry.createdAt !== 'number') return undefined;
    return { channel: 'public', ...entry } as DmOutboxEntry;
  } catch {
    return undefined;
  }
}

/** Live entries oldest first, and the keys of the expired or unreadable ones to remove. */
export function liveDmOutboxEntries(
  stored: Record<string, NodeValue>,
  nowMs: number,
): { entries: Array<DmOutboxEntry & { messageId: string }>; expired: string[] } {
  const entries: Array<DmOutboxEntry & { messageId: string }> = [];
  const expired: string[] = [];
  for (const [messageId, raw] of Object.entries(stored)) {
    const entry = parseDmOutboxEntry(raw);
    if (!entry || nowMs - entry.createdAt > DM_OUTBOX_TTL_MS) expired.push(messageId);
    else entries.push({ ...entry, messageId });
  }
  entries.sort((a, b) => a.createdAt - b.createdAt || a.messageId.localeCompare(b.messageId));
  return { entries: entries.slice(0, DM_OUTBOX_MAX_ENTRIES), expired };
}
