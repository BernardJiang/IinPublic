/** Local Results evidence. A committed offer and a verified receipt have independent lifetimes. */
import { putKeyed, readKeyed } from '../keyed-buckets';
import type { NodeStore } from '../node-store';
import { graphSouls } from '../talk-structure';
import type { TalkOfferCoverage, TalkOfferCursor } from '../../../shared/talk-stats';
import { portableSha256Hex } from '../../../shared/portable-sha256';

export type OfferPosition = { n: number; hash: string };

const MAX_OFFER_CHECKS = 100;
const offerSoul = (prefix: string, talkId: string) => graphSouls(prefix).index(`offer-position/${talkId}`);

export function recordOfferPositions(store: NodeStore, prefix: string, talkId: string, versionId: string,
  positions: ReadonlyArray<readonly [string, OfferPosition]>,
): Promise<void> {
  return putKeyed(store, offerSoul(prefix, talkId), Object.fromEntries(positions.map(([peer, position]) =>
    [peer, JSON.stringify({ versionId, ...position })])));
}

function parseObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  }
  catch { return undefined; }
}

/** Compare the same committed log entry to the stored verified receipt. A missing or pruned
 * position, older untracked offer, or receipt only for a later entry leaves coverage incomplete. */
export async function readOfferCoverage(store: NodeStore, prefix: string, talkId: string, versionId: string,
  excludedPeers: readonly string[], cursor?: TalkOfferCursor,
): Promise<TalkOfferCoverage | null> {
  const [sent, positions] = await Promise.all([
    readKeyed(store, `${prefix}sync/sent/${talkId}`), readKeyed(store, offerSoul(prefix, talkId)),
  ]);
  const excluded = new Set(excludedPeers);
  const peers = Object.keys(sent).filter((peer) => sent[peer] === versionId && !excluded.has(peer)).sort();
  const scope = portableSha256Hex(JSON.stringify([versionId, peers.map((peer) => [peer, positions[peer] ?? null])]));
  if (cursor && cursor.scope !== scope) return null;
  const remaining = cursor ? peers.filter((peer) => peer > cursor.after) : peers;
  const confirmed: string[] = [];
  const sample = remaining.slice(0, MAX_OFFER_CHECKS);
  const souls = graphSouls(prefix);
  for (let index = 0; index < sample.length; index += 16) {
    const checks = await Promise.all(sample.slice(index, index + 16).map(async (peer) => {
      const position = parseObject(positions[peer]);
      if (position?.versionId !== versionId || typeof position.n !== 'number' || typeof position.hash !== 'string') return undefined;
      const receipts = await store.get(souls.index(`ack/${encodeURIComponent(peer)}`));
      const receipt = parseObject(receipts?.[String(position.n)]);
      return receipt?.n === position.n && receipt.hash === position.hash ? peer : undefined;
    }));
    for (const peer of checks) if (peer) confirmed.push(peer);
  }
  const next = remaining.length > MAX_OFFER_CHECKS ? { after: sample[sample.length - 1]!, scope } : undefined;
  return { versionId, offered: peers.length, confirmed, ...(next ? { next } : {}) };
}
