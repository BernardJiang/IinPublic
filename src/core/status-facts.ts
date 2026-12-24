/**
 * What the top bar can tell that the bottom bar cannot (UI-15): one fact at a time, newest first,
 * each about my own exchanges on this device. Pure over the exchange log and the tag graph; the
 * window only draws the result (`src/web/ui/status-facts-line.ts`).
 */
import type { ExchangeRecord } from './exchanges';
import type { TagGraph } from './tag-graph';
import { personSimilarity } from './tag-stats';

export type StatusFactId = 'new-answers' | 'last-match' | 'waiting' | 'most-alike' | 'top-tag' | 'online';

export type StatusFact = {
  id: StatusFactId;
  count: number;
  /** The person the fact is about. */
  person?: { id: string; name: string };
  /** The tag's or Talk's title. */
  title?: string;
  /** Everyone and every Talk the fact counts: what a tap on it opens. */
  peerIds?: string[];
  talkIds?: string[];
};

export type StatusFactsInput = {
  exchanges: readonly ExchangeRecord[];
  graph: TagGraph | null;
  /** Talks from people that wait for my answer. */
  waiting: number;
  /** People online anywhere, me included; undefined while unknown. */
  online?: number;
  now: number;
  /** Not people: the starter tags' source, TechSupport. */
  notPeople: ReadonlySet<string>;
  /** The newest name of a person. */
  nameOf: (peerId: string, fallback: string) => string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const when = (record: ExchangeRecord): number => Date.parse(record.respondedAt || record.date) || 0;

export function prepareStatusFacts(input: StatusFactsInput): StatusFact[] {
  const facts: StatusFact[] = [];
  const people = input.exchanges.filter((record) => record.peerId && !input.notPeople.has(record.peerId));

  // Someone else's answer to a Talk of mine.
  const answers = people.filter((record) => record.direction !== 'received' && when(record) > input.now - DAY_MS);
  if (answers.length) {
    facts.push({ id: 'new-answers', count: answers.length, talkIds: [...new Set(answers.map((record) => record.talkId))] });
  }

  if (input.waiting > 0) facts.push({ id: 'waiting', count: input.waiting });

  const last = people.reduce<ExchangeRecord | null>(
    (best, record) => (record.outcome === 'match' && (!best || when(record) > when(best)) ? record : best), null);
  if (last) {
    facts.push({
      id: 'last-match', count: 1, title: last.title,
      person: { id: last.peerId, name: input.nameOf(last.peerId, last.peerName) },
    });
  }

  if (input.graph) {
    const nodes = Array.from(new Set(input.graph.tags.values()));
    const alike = Array.from(personSimilarity(input.graph)).find(([peerId, row]) => row.rank === 1 && !input.notPeople.has(peerId));
    if (alike) {
      const known = nodes.find((node) => node.likers.has(alike[0]))?.likers.get(alike[0]) ?? '';
      facts.push({ id: 'most-alike', count: alike[1].shared, person: { id: alike[0], name: input.nameOf(alike[0], known) } });
    }
    const liked = nodes
      .map((node) => ({ node, peerIds: Array.from(node.likers.keys()).filter((peerId) => !input.notPeople.has(peerId)) }))
      .sort((a, b) => b.peerIds.length - a.peerIds.length || a.node.label.localeCompare(b.node.label))[0];
    // One person's liking says nothing about a tag.
    if (liked && liked.peerIds.length > 1) {
      facts.push({ id: 'top-tag', count: liked.peerIds.length, title: liked.node.label, peerIds: liked.peerIds });
    }
  }

  if ((input.online ?? 0) > 1) facts.push({ id: 'online', count: input.online! });
  return facts;
}
