/**
 * The hub passes a write on only to the devices that asked for that record, and a read only to
 * devices that could answer it.
 *
 * Gun's mesh passes every message on to every connection. An app throws away what it did not ask
 * for (`filterIncomingGunMessage`, sharing-policy.ts), so all of that was for nothing, and it grew
 * with the square of the number of people: whoever was online got 47 KB for each person who arrived
 * and about 20 KB for each two who linked up (measured 2027-01-01).
 *
 * What a device asked for is known from its reads on this connection: a subscription starts with a
 * read, and after a reconnect Gun reads everything again. Replies (`@`) go to the one who asked, as
 * before. `IINPUBLIC_HUB_FLOOD=1` brings the old way back.
 *
 * A record the hub does not have may still be on someone's device (after a restart of the hub, whose
 * Gun keeps nothing on disk), so the devices are asked, but not by every reader anew: one round in
 * ten seconds, and an answer goes to all who asked meanwhile.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { soulLeavesDevice } from '../../core/sharing-policy';

/** More than any app asks for; the oldest go first. */
const MAX_PATHS_PER_DEVICE = 5_000;
const SIGNAL_ROOT = 'p2p-signal/';
/** How long the answer to "does anyone have this record?" counts for everyone who asks. */
const ASKED_AROUND_MS = 10_000;

/** `soul` for a whole record, `soul/field` for one field of it. */
export function readPath(get: any): string | null {
  const soul = get?.['#'];
  if (typeof soul !== 'string' || !soul) return null;
  return typeof get['.'] === 'string' && get['.'] ? `${soul}/${get['.']}` : soul;
}

/** Every path under which someone may have asked for something in this write. */
export function writtenPaths(put: any): string[] {
  const paths = new Set<string>();
  for (const [soul, node] of Object.entries<any>(put ?? {})) {
    paths.add(soul);
    for (const field of Object.keys(node ?? {})) if (field !== '_') paths.add(`${soul}/${field}`);
    // A signal comes as channel → entry → frame, each a record of its own. Who waits at the channel
    // gets all three at once and need not ask for the next one twice, while a link waits for it.
    if (soul.startsWith(SIGNAL_ROOT)) {
      const end = soul.indexOf('/', SIGNAL_ROOT.length);
      if (end > 0) paths.add(soul.slice(0, end));
    }
  }
  return [...paths];
}

export type HubRoutingCounts = { writesSent: number; writesHeld: number; readsSent: number; readsHeld: number };

/** Install on a hub's Gun, not on a phone's node: there the page and nearby phones depend on it. */
export function routeWritesToAskers(gun: any, now: () => number = Date.now): () => HubRoutingCounts {
  const counts: HubRoutingCounts = { writesSent: 0, writesHeld: 0, readsSent: 0, readsHeld: 0 };
  const root = gun?._;
  const mesh = root?.opt?.mesh;
  if (!mesh || typeof mesh.say !== 'function' || typeof mesh.hear?.one !== 'function' || mesh.askersOnly) return () => counts;

  const asked = new WeakMap<object, Set<string>>();
  const pathsOf = new WeakMap<object, string[]>();
  /** Rounds of the last ten seconds, oldest first: which read went round, and who asked after it. */
  const rounds = new Map<string, { at: number; read: string; waiting: Set<any> }>();

  const hear = mesh.hear.one;
  mesh.hear.one = function (this: any, msg: any, peer: any, ...rest: any[]) {
    const path = msg && typeof msg === 'object' && peer ? readPath(msg.get) : null;
    if (path) {
      let paths = asked.get(peer);
      if (!paths) asked.set(peer, paths = new Set());
      paths.delete(path);
      paths.add(path);
      if (paths.size > MAX_PATHS_PER_DEVICE) paths.delete(paths.values().next().value as string);
    }
    const result = hear.call(this, msg, peer, ...rest);
    if (msg?.['@'] && msg.put && rounds.size) {
      const late = new Set<any>();
      for (const written of writtenPaths(msg.put)) for (const asker of rounds.get(written)?.waiting ?? []) late.add(asker);
      for (const asker of late) if (asker !== peer) mesh.say({ put: msg.put }, asker);
    }
    return result;
  };

  /** True if this read is not to go round: another one for the same record did, moments ago. */
  const wentRound = (msg: any): boolean => {
    const path = readPath(msg.get);
    if (!path) return false;
    const time = now();
    for (const [old, { at }] of rounds) { if (time - at < ASKED_AROUND_MS) break; rounds.delete(old); }
    const round = rounds.get(path);
    if (!round) { rounds.set(path, { at: time, read: msg['#'], waiting: new Set() }); return false; }
    if (round.read === msg['#']) return false; // the same read, on its way to the next device
    if (msg._?.via) round.waiting.add(msg._.via);
    return true;
  };

  const wants = (peer: object, put: object): boolean => {
    const paths = asked.get(peer);
    if (!paths) return false;
    let written = pathsOf.get(put);
    if (!written) pathsOf.set(put, written = writtenPaths(put));
    return written.some((path) => paths.has(path));
  };
  /** Nobody else is asked for what the hub itself has, nor for what no app would give out. */
  const answeredHere = (get: any): boolean => {
    const soul = get?.['#'];
    if (typeof soul !== 'string' || !soulLeavesDevice(soul)) return true;
    const node = root.graph?.[soul];
    return !!node && (typeof get['.'] !== 'string' || node[get['.']] !== undefined);
  };

  const say = mesh.say;
  mesh.say = function (this: any, msg: any, peer: any, ...rest: any[]) {
    // Without a peer this is the round to everyone: it comes back here once for each of them.
    if (peer?.id && msg && typeof msg === 'object' && !msg['@'] && msg._?.via !== peer) {
      if (msg.put) {
        if (!wants(peer, msg.put)) { counts.writesHeld += 1; return false; }
        counts.writesSent += 1;
      } else if (msg.get) {
        if (answeredHere(msg.get) || wentRound(msg)) { counts.readsHeld += 1; return false; }
        counts.readsSent += 1;
      }
    }
    return say.call(this, msg, peer, ...rest);
  };
  mesh.askersOnly = () => counts;
  return () => counts;
}
