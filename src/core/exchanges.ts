/**
 * The exchange log in the device core (OPEN-88 part 2, OPEN-91 P1): one node per exchange — who, which
 * Talk, which way, the outcome, where — under `local/exchanges/`, which never leaves the device
 * (docs/design/data-sharing-privacy-rules.md). Contacts, the tag graph, 👥 counts, places and
 * statistics are all derived from it.
 */
import type { GraphStore } from './graph-store';

export const EXCHANGES_PATH = 'local/exchanges';

export type ExchangeRecord = {
  peerId: string;
  peerName: string;
  talkId: string;
  title: string;
  outcome: 'match' | 'mismatch' | 'ignore';
  direction: 'sent' | 'received';
  date: string;
  responseId?: string;
  version?: number;
  talkVersionId?: string;
  respondedAt?: string;
  type?: string;
  language?: string;
  answerMode?: 'auto' | 'manual';
  answers?: Array<{ questionId: string; answerId: string; answerText: string }>;
  /** The physical-world collection outing that caused this author-side exchange. */
  collectionSessionId?: string;
  collectionLabel?: string;
  collectionStartedAt?: string;
  /** Where it happened (OPEN-89): the room I was in — Nearby or a Place — and its name then. */
  roomId?: string;
  roomName?: string;
};

/** A reply stored without a number of its own: one per person and Talk. The outcome, its details and the lists all name it so. */
export const unnumberedResponseId = (talkId: string, peerId: string): string => `resp_${talkId}_${peerId}`;

/** One record per person, Talk and direction (OPEN-88 part 1). */
export function exchangeKey(record: Pick<ExchangeRecord, 'peerId' | 'talkId' | 'direction'>): string {
  return `${record.peerId}::${record.talkId}::${record.direction || 'sent'}`;
}

/** Gun stores flat records: the whole exchange travels as one JSON field (answers are an array). */
const nodePath = (key: string): string => `${EXCHANGES_PATH}/${encodeURIComponent(key)}`;

function decode(node: Record<string, unknown> | null): ExchangeRecord | null {
  if (!node || typeof node.json !== 'string') return null;
  try {
    const record = JSON.parse(node.json) as ExchangeRecord;
    return record?.peerId && record?.talkId ? record : null;
  } catch {
    return null;
  }
}

export class ExchangeStore {
  constructor(private readonly store: GraphStore) {}

  async all(): Promise<ExchangeRecord[]> {
    // No exchange yet means no node, and a missing node waits out storage's not-found grace
    // period; `local` lists `exchanges` once there is one (see CollectionStore.all).
    if (!(await this.store.childKeys('local')).includes('exchanges')) return [];
    const keys = await this.store.childKeys(EXCHANGES_PATH);
    const records = await Promise.all(keys.map(async (key) => decode(await this.store.get(`${EXCHANGES_PATH}/${key}`))));
    return records.filter((record): record is ExchangeRecord => !!record);
  }

  /** Exchanges being saved, by record key: they are not listed in storage yet. */
  private readonly saving = new Map<string, { peerId: string; saves: number }>();

  /** Writes each record whole; the caller has already merged it with what it replaces. */
  async upsert(records: ExchangeRecord[]): Promise<number> {
    await Promise.all(records.map(async (record) => {
      const key = exchangeKey(record);
      const entry = this.saving.get(key) ?? { peerId: record.peerId, saves: 0 };
      entry.saves += 1;
      this.saving.set(key, entry);
      try {
        await this.store.put(nodePath(key), { json: JSON.stringify(record), peerId: record.peerId });
      } finally {
        entry.saves -= 1;
        if (entry.saves === 0) this.saving.delete(key);
      }
    }));
    return records.length;
  }

  /**
   * Forgets everything exchanged with these people (the Contacts cap's prune). An exchange still
   * being saved is not listed yet: it was missed here and stayed (e2e stage1/94, 2026-12-24).
   */
  async removePeers(peerIds: string[]): Promise<number> {
    const drop = new Set(peerIds);
    const unlisted = [...this.saving].filter(([, entry]) => drop.has(entry.peerId)).map(([key]) => key);
    const removed = unlisted.map((key) => this.store.put(nodePath(key), null));
    const doomed = new Set(unlisted);
    const listed = (await Promise.all([this.all(), ...removed]))[0]
      .filter((record) => drop.has(record.peerId)).map(exchangeKey).filter((key) => !doomed.has(key));
    await Promise.all(listed.map((key) => this.store.put(nodePath(key), null)));
    return doomed.size + listed.length;
  }
}
