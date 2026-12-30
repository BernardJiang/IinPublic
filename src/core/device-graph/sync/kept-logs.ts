/**
 * What an erased device still has to know when its ID stays (FEAT-14): where the log with each person
 * stood. The two logs of a pair are numbered and each entry names the one before (`graph-sync.ts`). With
 * the same ID and no positions, my next entry would be number 0 again, which the others refuse for good
 * ("does not follow"), and they would send me everything of theirs from the start: the Talks, answers and
 * messages just erased.
 *
 * Only the positions stay, and not whose they are: each is kept under a name made of my own private key
 * and the other person's ID, which nobody without that key can tell. A person's position goes back to its
 * place the first time I have to do with them again (`takeUp`).
 */
import { portableSha256Hex } from '../../../shared/portable-sha256';
import type { GraphNode, NodeStore } from '../node-store';

/** By name: `n`, `hash`, `okAt` of my log for them, `next`, `inHash`, `sub`, `broken` of theirs for me. */
export type KeptLogs = Record<string, GraphNode>;

const outSoul = (prefix: string, userId: string) => `${prefix}sync/out/${encodeURIComponent(userId)}`;
const inSoul = (prefix: string, userId: string) => `${prefix}sync/in/${encodeURIComponent(userId)}`;
const keptSoul = (prefix: string, name: string) => `${prefix}sync/kept/${name}`;
const nameOf = (privateKey: string, userId: string) => portableSha256Hex(`iinpublic-kept-log-v1:${privateKey}:${userId}`);

/** The start of every record that says where a log stands: what `listSouls` is asked for. */
export const logPositionPrefix = (prefix = 'local/') => `${prefix}sync/`;

const present = (node: GraphNode): GraphNode =>
  Object.fromEntries(Object.entries(node).filter(([, value]) => value !== null && value !== undefined));

/** Read before the erase, once nothing writes any more. `souls`: at least those under `logPositionPrefix`. */
export async function readLogPositions(store: NodeStore, souls: string[], privateKey: string, prefix = 'local/'): Promise<KeptLogs> {
  const kept: KeptLogs = {};
  const add = (name: string, fields: GraphNode) => { kept[name] = { ...kept[name], ...present(fields) }; };
  const under = (kind: string) => souls.filter((soul) => soul.startsWith(`${prefix}sync/${kind}/`))
    .map((soul) => ({ soul, rest: soul.slice(`${prefix}sync/${kind}/`.length) }));
  // Left from an erase before this one, by people not met since. What came after it counts more.
  await Promise.all(under('kept').map(async ({ soul, rest }) => add(rest, (await store.get(soul)) ?? {})));
  await Promise.all(under('out').map(async ({ soul, rest }) => {
    const { n, hash, okAt } = (await store.get(soul)) ?? {};
    if (typeof n === 'number') add(nameOf(privateKey, decodeURIComponent(rest)), { n, hash: hash ?? null, okAt: okAt ?? null });
  }));
  await Promise.all(under('in').map(async ({ soul, rest }) => {
    const { next, hash, sub, broken } = (await store.get(soul)) ?? {};
    if (typeof next !== 'number' && typeof broken !== 'string') return;
    add(nameOf(privateKey, decodeURIComponent(rest)), { next: next ?? null, inHash: hash ?? null, sub: sub ?? null, broken: broken ?? null });
  }));
  for (const [name, fields] of Object.entries(kept)) if (!Object.keys(fields).length) delete kept[name];
  return kept;
}

/** Into the empty store, before anyone is met again. */
export async function writeKeptLogs(store: NodeStore, kept: KeptLogs, prefix = 'local/'): Promise<void> {
  const rows = Object.entries(kept);
  if (!rows.length) return;
  await Promise.all(rows.map(([name, fields]) => store.put(keptSoul(prefix, name), fields)));
  await store.put(`${prefix}sync/kept`, { any: true });
  await store.durable?.();
}

/**
 * Puts a person's position back, where this device has none for them. `beforeOut` runs before my log may go
 * on: it writes the signed checkpoint that lets them skip what they had not read, which is erased.
 */
export function keptLogs(store: NodeStore, privateKey: string, prefix = 'local/') {
  let any: Promise<boolean> | undefined;
  /** Once per person: a second pass could put the old position over the one after my next entry. */
  const done = new Map<string, Promise<void>>();

  async function putBack(userId: string, beforeOut: (last: { n: number; hash: string }) => Promise<void>): Promise<void> {
    // Most devices were never erased: one read for all people then.
    any ??= store.get(`${prefix}sync/kept`).then((node) => node?.any === true).catch((error) => { any = undefined; throw error; });
    if (!await any) return;
    const [kept, out, incoming] = await Promise.all([
      store.get(keptSoul(prefix, nameOf(privateKey, userId))), store.get(outSoul(prefix, userId)), store.get(inSoul(prefix, userId)),
    ]);
    if (!kept) return;
    if ((typeof kept.next === 'number' || typeof kept.broken === 'string') && typeof incoming?.next !== 'number' && typeof incoming?.broken !== 'string') {
      await store.put(inSoul(prefix, userId), present({ next: kept.next ?? null, hash: kept.inHash ?? null, sub: kept.sub ?? null, broken: kept.broken ?? null }));
    }
    if (typeof kept.n === 'number' && typeof out?.n !== 'number') {
      const hash = typeof kept.hash === 'string' ? kept.hash : '';
      await beforeOut({ n: kept.n, hash });
      await store.put(outSoul(prefix, userId), present({ n: kept.n, hash, okAt: kept.okAt ?? null }));
    }
  }

  return {
    takeUp(userId: string, beforeOut: (last: { n: number; hash: string }) => Promise<void>): Promise<void> {
      const running = done.get(userId) ?? putBack(userId, beforeOut).catch((error) => { done.delete(userId); throw error; });
      done.set(userId, running);
      return running;
    },
  };
}
