/**
 * Gun keeps every record it has written or read in memory for the life of the process (`graph`,
 * and the chain cache `next`). The device graph's event log grows all day: two phones lying near
 * each other write an encounter event per person every `NEARBY_REPEAT_WINDOW_MS` (15 min), each with
 * a `gps/<eventId>` sidecar. Overnight a P30 near four phones went 31 → 155 event records and its
 * node heap 59 → 73 MB in 8.3 h with nothing else growing (OPEN-125, 2026-12-12).
 *
 * Events and gps sidecars are written once and kept on disk (Radisk); trim.ts removes old days.
 * So are a Talk's structure and its texts, named by their content: with 500 received Talks they and
 * the events were half of the 7,100 records in a phone node's memory (BUG-3, 2026-12-25).
 * This sweep forgets a record from Gun's memory once nothing has written it for `COLD_AFTER_MS`
 * and nobody listens on its chain. A later read goes to disk, as for any record not yet loaded.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Write-once device-graph records: an event, the exact-location sidecar of one, a Talk's structure, a question's and an answer's text. */
export const COLD_RECORD_PREFIXES = ['local/ev/', 'local/gps/', 'local/rev/', 'local/q/', 'local/a/'] as const;
export const COLD_AFTER_MS = 10 * 60_000;
const SWEEP_EVERY_MS = 60_000;

function newestWrite(node: any): number | undefined {
  const states = node?._?.['>'];
  if (!states || typeof states !== 'object') return undefined;
  let newest = 0;
  for (const value of Object.values(states)) if (typeof value === 'number' && value > newest) newest = value;
  return newest || undefined;
}

// Not `ask`: Gun leaves `ask['']` (and `ask[field]`) on a chain for good after a single `once()`, as
// a note that the node was requested. Counting it kept every event the device graph had read in
// memory (1.0.354 on three phones: 23–27 events, all "watched", up to 84 min old; OPEN-125).
const listening = (cat: any): boolean => !!cat && (
  (cat.any && typeof cat.any === 'object' && Object.keys(cat.any).length > 0)
  || (cat.echo && typeof cat.echo === 'object' && Object.keys(cat.echo).length > 0)
);

/** A chain someone still reads from: its own listeners or a field chain's. */
function watched(cat: any): boolean {
  if (!cat || typeof cat !== 'object') return false;
  if (listening(cat)) return true;
  const fields = cat.next;
  if (fields && typeof fields === 'object') for (const key of Object.keys(fields)) if (listening(fields[key]?._ ?? fields[key])) return true;
  return false;
}

/** Why each cold-prefix record in memory is kept or would go (debug: /api/debug/gun-memory?cold=1). */
export function describeColdGunRecords(gun: any, now = Date.now(), coldAfterMs = COLD_AFTER_MS): Array<{ soul: string; ageMs: number | null; watched: boolean; cold: boolean }> {
  const root = gun?._;
  const graph = root?.graph && typeof root.graph === 'object' ? root.graph : {};
  const next = root?.next && typeof root.next === 'object' ? root.next : {};
  return Object.keys(graph).filter((soul) => COLD_RECORD_PREFIXES.some((prefix) => soul.startsWith(prefix))).map((soul) => {
    const written = newestWrite(graph[soul]);
    const chain = next[soul];
    const isWatched = watched(chain?._ ?? chain);
    const ageMs = written === undefined ? null : now - written;
    return { soul, ageMs, watched: isWatched, cold: ageMs !== null && ageMs >= coldAfterMs && !isWatched };
  });
}

/** Sweep counters for the debug route. */
export const coldSweepStats = { runs: 0, swept: 0, lastSweptAt: 0 };

/** Forget cold, unwatched write-once records from Gun's memory. Returns how many went. */
export function sweepColdGunRecords(gun: any, now = Date.now(), coldAfterMs = COLD_AFTER_MS): number {
  const root = gun?._;
  const graph = root?.graph;
  const next = root?.next;
  if (!graph || typeof graph !== 'object') return 0;
  let swept = 0;
  for (const soul of Object.keys(graph)) {
    if (!COLD_RECORD_PREFIXES.some((prefix) => soul.startsWith(prefix))) continue;
    const written = newestWrite(graph[soul]);
    if (written === undefined || now - written < coldAfterMs) continue;
    const chain = next && typeof next === 'object' ? next[soul] : undefined;
    if (watched(chain?._ ?? chain)) continue;
    delete graph[soul];
    if (chain) delete next[soul];
    swept += 1;
  }
  return swept;
}

/** Sweep every minute for the life of the process. */
export function startColdRecordSweep(gun: any, log?: (message: string) => void): () => void {
  let total = 0;
  const timer = setInterval(() => {
    const swept = sweepColdGunRecords(gun);
    total += swept;
    coldSweepStats.runs += 1;
    coldSweepStats.swept = total;
    if (swept) coldSweepStats.lastSweptAt = Date.now();
    if (swept >= 50) log?.(`[cold-sweep] forgot ${swept} cold device-graph records (${total} since start)`);
  }, SWEEP_EVERY_MS);
  (timer as { unref?: () => void }).unref?.();
  return () => clearInterval(timer);
}
