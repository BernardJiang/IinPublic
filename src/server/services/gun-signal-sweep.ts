/**
 * WebRTC signaling frames (`p2p-signal/<pair key>/<nonce>`, `gun-pubsub-signaler.ts`) are written
 * once per offer, answer and ICE candidate and never removed, and Gun keeps every record it has
 * seen in memory for good. A phone node opens links all day (Nearby swaps, DM links), so its heap
 * grew without end — idle, two local phone nodes went 35 → 52 MB in 40 min — and a C10 node died
 * of `FatalProcessOutOfMemory` four times in one night (2026-12-06). Each new session also replayed
 * every old frame of its pair through `.map().on()`.
 *
 * A frame is useless after its signaling lifetime (`SIGNALING_TTL_SECONDS`): verification rejects
 * it as stale. This sweep forgets older ones from Gun's memory (`graph` and the chain cache
 * `next`) and unlinks them from their pair's channel record.
 */
import { SIGNALING_TTL_SECONDS } from '../../shared/p2p-runtime';

/* eslint-disable @typescript-eslint/no-explicit-any */

const SIGNAL_ROOT = 'p2p-signal';
/** Kept for twice the signaling lifetime: a frame still in flight is never swept. */
export const SIGNAL_KEEP_MS = 2 * SIGNALING_TTL_SECONDS * 1000;
const SWEEP_EVERY_MS = 60_000;

/** The time a frame record was signed, or undefined when it cannot be read. */
function frameTime(node: any): number | undefined {
  const raw = typeof node?.frame === 'string' ? node.frame : undefined;
  if (!raw) return undefined;
  try {
    const time = new Date(JSON.parse(raw)?.timestamp).getTime();
    return Number.isFinite(time) ? time : undefined;
  } catch {
    return undefined;
  }
}

/** When each signal chain without a record was first seen empty, per Gun instance. */
const emptySince = new WeakMap<object, Map<string, number>>();

/**
 * Forget signal frames older than `keepMs` (and unreadable ones, which a reader drops anyway).
 * A frame whose fields have not all arrived yet (no `frame`) is left for the next sweep.
 */
export function sweepExpiredSignals(gun: any, now = Date.now(), keepMs = SIGNAL_KEEP_MS): number {
  const graph = gun?._?.graph;
  const next = gun?._?.next;
  if (!graph || typeof graph !== 'object') return 0;
  let swept = 0;
  const touched = new Set<string>();
  for (const soul of Object.keys(graph)) {
    const parts = soul.split('/');
    if (parts.length !== 3 || parts[0] !== SIGNAL_ROOT) continue;
    const node = graph[soul];
    if (typeof node?.frame !== 'string') continue;
    const time = frameTime(node);
    if (time !== undefined && now - time <= keepMs) continue;
    delete graph[soul];
    if (next && typeof next === 'object') delete next[soul];
    const parent = graph[`${SIGNAL_ROOT}/${parts[1]}`];
    if (parent && typeof parent === 'object') {
      delete parent[parts[2]!];
      if (parent._?.['>']) delete parent._['>'][parts[2]!];
      touched.add(parts[1]!);
    }
    swept += 1;
  }
  // A pair channel with no frames left goes too (its link from the root with it).
  for (const key of touched) {
    const soul = `${SIGNAL_ROOT}/${key}`;
    const parent = graph[soul];
    if (!parent || Object.keys(parent).some((field) => field !== '_')) continue;
    // Its chain (`next`) stays: a session may still listen on it, and it is one small object per pair.
    delete graph[soul];
    const root = graph[SIGNAL_ROOT];
    if (root && typeof root === 'object') {
      delete root[key];
      if (root._?.['>']) delete root._['>'][key];
    }
  }
  sweepEmptySignalChains(graph, next, now, keepMs);
  return swept;
}

/**
 * A peer replaying a pair channel that still lists old frames makes the signaler's
 * `.map().on()` follow each link and open a chain (`next`) for that frame; the store filter then
 * drops the stale frame, so the chain stays empty for good. On a P30 node idle with one other phone
 * these grew 8 → 33 → 50 → 73 in 90 min (2026-12-12, OPEN-125). A live frame lands within seconds,
 * so a chain still empty after `keepMs` is forgotten. Returns how many went.
 */
function sweepEmptySignalChains(graph: any, next: any, now: number, keepMs: number): number {
  if (!next || typeof next !== 'object') return 0;
  let seen = emptySince.get(next);
  if (!seen) emptySince.set(next, seen = new Map());
  const empty = new Set<string>();
  let forgotten = 0;
  for (const soul of Object.keys(next)) {
    const parts = soul.split('/');
    if (parts.length !== 3 || parts[0] !== SIGNAL_ROOT || graph[soul]) continue;
    empty.add(soul);
    const since = seen.get(soul);
    if (since === undefined) { seen.set(soul, now); continue; }
    if (now - since <= keepMs) continue;
    delete next[soul];
    seen.delete(soul);
    empty.delete(soul);
    forgotten += 1;
  }
  for (const soul of seen.keys()) if (!empty.has(soul)) seen.delete(soul);
  return forgotten;
}

/** Sweep every minute for the life of the process. */
export function startSignalSweep(gun: any, log?: (message: string) => void): () => void {
  let total = 0;
  const timer = setInterval(() => {
    const swept = sweepExpiredSignals(gun);
    total += swept;
    if (swept >= 50) log?.(`[signal-sweep] forgot ${swept} expired signaling frames (${total} since start)`);
  }, SWEEP_EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
