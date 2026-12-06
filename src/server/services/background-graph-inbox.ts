import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import SEA from 'gun/sea';
import type { GraphEvent, GraphPull } from '../../core/device-graph/sync/graph-host';

type Pair = { pub: string; priv: string; epub: string; epriv: string };
type Item<T> = { index: number; value: T };
export type BackgroundGraphBatch = {
  generation: string;
  seq: number;
  frames: Array<Item<{ to: string; raw: string }>>;
  /** Independently acknowledged by the service and the Activity's event projection. */
  events: Array<Item<GraphEvent>>;
  pageEvents: Array<Item<GraphEvent>>;
};
type Snapshot = { version: 1; owner: string; generation: string; captured: number; batches: BackgroundGraphBatch[] };

/**
 * Encrypted handoff for one Android identity. One host pump is the sole writer: page event
 * consumers and the transport acknowledge individual items, never the graph pull cursor.
 * This store does not start a pump or claim ownership of an existing page's graph stream.
 */
export class BackgroundGraphInbox {
  private state: Snapshot | undefined;
  private lane: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  private readonly owner: string;

  constructor(directory: string, userId: string, private readonly pair: Pair,
    private readonly maxBytes = 4 * 1024 * 1024) {
    if (!userId || !pair.pub || !pair.priv || !pair.epub || !pair.epriv) throw new Error('invalid graph inbox identity');
    const key = createHash('sha256').update(JSON.stringify([userId, pair.pub])).digest('hex');
    this.owner = key;
    this.file = path.join(directory, `background-graph-${key}.sea`);
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.lane.then(run, run);
    this.lane = next.catch(() => undefined);
    return next;
  }

  private async load(): Promise<Snapshot> {
    if (this.state) return this.state;
    let ciphertext: string;
    try { ciphertext = await fs.readFile(this.file, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return this.state = { version: 1, owner: this.owner, generation: '', captured: 0, batches: [] };
    }
    const decrypted = await SEA.decrypt(ciphertext, this.pair as any);
    let parsed: any;
    try { parsed = typeof decrypted === 'string' ? JSON.parse(decrypted) : decrypted; }
    catch { throw new Error('invalid encrypted graph inbox'); }
    if (!parsed || parsed.version !== 1 || parsed.owner !== this.owner || typeof parsed.generation !== 'string'
      || !Number.isSafeInteger(parsed.captured) || parsed.captured < 0 || !Array.isArray(parsed.batches)
      || !parsed.batches.every((batch: any) => batch && typeof batch.generation === 'string'
        && Number.isSafeInteger(batch.seq) && batch.seq > 0
        && Array.isArray(batch.frames) && batch.frames.every((item: any) => Number.isSafeInteger(item?.index)
          && item.index >= 0 && typeof item.value?.to === 'string' && typeof item.value?.raw === 'string')
        && Array.isArray(batch.events) && batch.events.every((item: any) => Number.isSafeInteger(item?.index)
          && item.index >= 0 && typeof item.value?.type === 'string')
        && Array.isArray(batch.pageEvents) && batch.pageEvents.every((item: any) => Number.isSafeInteger(item?.index)
          && item.index >= 0 && typeof item.value?.type === 'string'))) {
      throw new Error('invalid encrypted graph inbox');
    }
    this.state = parsed as Snapshot;
    return this.state;
  }

  private async persist(next: Snapshot): Promise<void> {
    const plain = JSON.stringify(next);
    if (Buffer.byteLength(plain, 'utf8') > this.maxBytes) throw new Error('graph inbox full');
    const encrypted = await SEA.encrypt(plain, this.pair as any);
    if (typeof encrypted !== 'string') throw new Error('graph inbox encryption failed');
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    const file = await fs.open(temporary, 'w', 0o600);
    try { await file.writeFile(encrypted, 'utf8'); await file.sync(); }
    finally { await file.close(); }
    await fs.rename(temporary, this.file);
    const directory = await fs.open(path.dirname(this.file), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
    this.state = next;
  }

  /** The host coordinator activates a new core generation before its sole pump starts. */
  activate(generation: string): Promise<void> {
    return this.serial(async () => {
      if (!generation) throw new Error('invalid core generation');
      const state = await this.load();
      if (state.generation === generation) return;
      await this.persist({ ...state, generation, captured: 0 });
    });
  }

  /** Cursor already committed for this exact running core; never reuse it after core restart. */
  cursor(generation: string): Promise<number | undefined> {
    return this.serial(async () => {
      const state = await this.load();
      if (state.generation !== generation) throw new Error('stale core generation');
      return state.captured > 0 ? state.captured : undefined;
    });
  }

  /** Persist the whole batch before allowing its sequence to be acknowledged to graph.pull. */
  capture(generation: string, pull: GraphPull): Promise<void> {
    return this.serial(async () => {
      if (!generation || !Array.isArray(pull.out) || !Array.isArray(pull.events)
        || (pull.seq !== undefined && (!Number.isSafeInteger(pull.seq) || pull.seq < 0))) throw new Error('invalid graph batch');
      const state = await this.load();
      if (state.generation !== generation) throw new Error('stale core generation');
      const seq = pull.seq ?? 0;
      if (!seq && (pull.out.length || pull.events.length)) throw new Error('unsequenced graph batch');
      if (seq <= state.captured) return;
      if (!pull.out.length && !pull.events.length) return;
      if (!pull.out.every((frame) => typeof frame?.to === 'string' && typeof frame.raw === 'string')
        || !pull.events.every((event) => typeof event?.type === 'string')) throw new Error('invalid graph batch');
      const batch: BackgroundGraphBatch = {
        generation, seq,
        frames: pull.out.map((value, index) => ({ index, value: structuredClone(value) })),
        events: pull.events.map((value, index) => ({ index, value: structuredClone(value) })),
        pageEvents: pull.events.map((value, index) => ({ index, value: structuredClone(value) })),
      };
      await this.persist({ ...state, captured: seq, batches: [...state.batches, batch] });
    });
  }

  pending(): Promise<BackgroundGraphBatch[]> {
    return this.serial(async () => structuredClone((await this.load()).batches));
  }

  /** Complete only the named delivery: the other consumer's items remain independently pending. */
  complete(generation: string, seq: number, kind: 'frames' | 'events' | 'pageEvents', indexes: number[]): Promise<void> {
    return this.serial(async () => {
      const state = await this.load();
      const ids = new Set(indexes.filter(Number.isSafeInteger));
      const batches = state.batches.map((batch) => {
        if (batch.generation !== generation || batch.seq !== seq) return batch;
        return { ...batch, [kind]: batch[kind].filter((item) => !ids.has(item.index)) };
      }).filter((batch) => batch.frames.length || batch.events.length || batch.pageEvents.length);
      await this.persist({ ...state, batches });
    });
  }
}

const pumpLanes = new WeakMap<BackgroundGraphInbox, Promise<unknown>>();
const uncommitted = new WeakMap<BackgroundGraphInbox, { generation: string; batch: GraphPull }>();

/** Capture a core batch first; the next pull is the first time its cursor can be acknowledged. */
export async function captureGraphPull(
  inbox: BackgroundGraphInbox,
  generation: string,
  pull: (ack: number | undefined) => Promise<GraphPull>,
): Promise<void> {
  const prior = pumpLanes.get(inbox) ?? Promise.resolve();
  const next = prior.catch(() => undefined).then(async () => {
    const held = uncommitted.get(inbox);
    if (held) {
      if (held.generation !== generation) throw new Error('uncommitted batch from a different core generation');
      await inbox.capture(generation, held.batch);
      uncommitted.delete(inbox);
      return;
    }
    const ack = await inbox.cursor(generation);
    const batch = await pull(ack);
    // When a write fails, retain the exact batch and retry it before making another pull. The
    // core's in-memory unacknowledged buffer is bounded and repeated pulls could evict old work.
    uncommitted.set(inbox, { generation, batch: structuredClone(batch) });
    await inbox.capture(generation, batch);
    uncommitted.delete(inbox);
  });
  pumpLanes.set(inbox, next);
  try { await next; }
  finally { if (pumpLanes.get(inbox) === next) pumpLanes.delete(inbox); }
}
