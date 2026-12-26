import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { memoryNodeStore, type GraphNode } from '../../core/device-graph/node-store';

export type MemoryStore = ReturnType<typeof memoryNodeStore>;

/** A graph whose events are signed one after another, as in the app: whatever is written beside them overtakes them. */
export function signingGraph(store: MemoryStore) {
  const graph = createDeviceGraph(store, { randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i + 7) });
  graph.setChain({ pub: 'my-pub', sign: async (message) => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    return `sig-${message.length}`;
  } });
  return graph;
}

/**
 * What a killed process can leave of `work` (2026-12-26, a C10 lost ten Talks): only some of its writes.
 * The disk does not keep the order of the calls (Gun stores fields in an order of its own), so every
 * number of writes is tried from the first on and from the last on. `next` runs on what was left, as at the
 * next start, and says whether everything is there. Returns the cuts after which it is not.
 */
export async function cutsThatLose(options: {
  before?: (graph: ReturnType<typeof signingGraph>, store: MemoryStore) => Promise<unknown>;
  work: (graph: ReturnType<typeof signingGraph>, store: MemoryStore) => Promise<unknown>;
  next: (graph: ReturnType<typeof signingGraph>, store: MemoryStore) => Promise<boolean>;
}): Promise<{ writes: number; lost: string[] }> {
  const log: Array<[string, GraphNode]> = [];
  const recording = (store: MemoryStore, into: Array<[string, GraphNode]>): MemoryStore => ({ ...store, put: async (soul: string, node: GraphNode) => {
    into.push([soul, JSON.parse(JSON.stringify(node)) as GraphNode]);
    return store.put(soul, node);
  } });
  const base: Array<[string, GraphNode]> = [];
  const first = memoryNodeStore();
  const early = recording(first, base);
  if (options.before) await options.before(signingGraph(early), early);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const late = recording(first, log);
  await options.work(signingGraph(late), late);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const lost: string[] = [];
  for (const [order, writes] of [['first', log], ['last', [...log].reverse()]] as const) {
    for (let kept = 0; kept <= writes.length; kept += 1) {
      const store = memoryNodeStore();
      for (const [soul, node] of [...base, ...writes.slice(0, kept)]) await store.put(soul, node);
      if (!(await options.next(signingGraph(store), store))) lost.push(`${order} ${kept} of ${writes.length}`);
    }
  }
  return { writes: log.length, lost };
}
