/**
 * The map on this device (owner, 2026-12-31: "a few frequently used local maps should be saved so no need to
 * re-download automatically"). Every part of the map that was shown is kept here and shown from here the next
 * time, with or without a network. What was looked at on many days stays longest once the room is used up.
 *
 * Only what the user looks at is ever loaded: the map service forbids collecting its map automatically
 * (openfreemap.org/tos; an area may be loaded ahead only when the user starts it).
 *
 * It shows where I was, so it never leaves the device and is erased with it (device-wipe.ts).
 */
export const MAP_STORE_DATABASE = 'iinpublic-map';
export const MAP_PROTOCOL = 'iinpublic-map';
/** Room for several towns. */
export const MAP_STORE_MAX_BYTES = 60 * 1024 * 1024;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Each day an area was looked at keeps it this much longer than its last day alone would. */
const DAYS_PER_USE = 7;
const MAX_COUNTED_DAYS = 26;
/** Then a new copy is fetched for the next time, on a free network. The service renews its map weekly. */
const RENEW_LIST_MS = 7 * DAY_MS;
const RENEW_TILE_MS = 90 * DAY_MS;
/** A device's storage can be busy; the network is asked meanwhile. */
const STORE_PATIENCE_MS = 1_500;
/** The date in a tile's address: the same place has a new address every week, and is still the same place. */
const EDITION = /\/\d{8}_\d{6}[^/]*(?=\/)/;

type Use = { key: string; bytes: number; savedAt: number; day: number; days: number; keep: number };
type Saved = { data: ArrayBuffer; savedAt: number };
/** As it lies in the database: small, or as it came where that is not smaller (pictures). */
type Kept = ArrayBuffer | { gzip: ArrayBuffer };
/** What MapLibre says about a request (its ResourceType). */
type Kind = string;

const today = (): number => Math.floor(Date.now() / DAY_MS);
const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const through = (data: ArrayBuffer, change: CompressionStream | DecompressionStream): Promise<ArrayBuffer> =>
  new Response(new Blob([data]).stream().pipeThrough(change)).arrayBuffer();
/** The service sends its map compressed and the browser unpacks it: kept unpacked, a town takes twice the room. */
async function pack(data: ArrayBuffer): Promise<Kept> {
  if (typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') return data;
  const gzip = await through(data, new CompressionStream('gzip'));
  return gzip.byteLength < data.byteLength * 0.9 ? { gzip } : data;
}
const unpack = async (kept: Kept): Promise<ArrayBuffer> => ('gzip' in kept ? through(kept.gzip, new DecompressionStream('gzip')) : kept);
export const mapPartKey = (url: string): string => url.replace(EDITION, '');

export class MapStore {
  private opened: Promise<IDBDatabase | null> | null = null;
  private bytes = 0;
  private making = Promise.resolve();

  constructor(private readonly maxBytes = MAP_STORE_MAX_BYTES) {}

  private database(): Promise<IDBDatabase | null> {
    this.opened ??= (async () => {
      const request = indexedDB.open(MAP_STORE_DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('parts');
        request.result.createObjectStore('uses', { keyPath: 'key' }).createIndex('keep', 'keep');
      };
      const db = await settled(request);
      // Another tab, or this one, erases the device: let go at once.
      db.onversionchange = () => { db.close(); this.opened = Promise.resolve(null); };
      const uses = await settled(db.transaction('uses').objectStore('uses').getAll() as IDBRequest<Use[]>);
      this.bytes = uses.reduce((sum, use) => sum + use.bytes, 0);
      return db;
    })().catch(() => null);
    return this.opened;
  }

  async read(key: string): Promise<Saved | null> {
    const db = await this.database();
    if (!db) return null;
    const look = db.transaction(['parts', 'uses']);
    const [kept, use] = await Promise.all([
      settled(look.objectStore('parts').get(key) as IDBRequest<Kept | undefined>),
      settled(look.objectStore('uses').get(key) as IDBRequest<Use | undefined>),
    ]);
    if (!kept || !use) return null;
    if (use.day !== today()) {
      db.transaction('uses', 'readwrite').objectStore('uses').put(used({ ...use, days: use.days + 1 }));
    }
    return { data: await unpack(kept), savedAt: use.savedAt };
  }

  async write(key: string, data: ArrayBuffer): Promise<void> {
    const db = await this.database();
    if (!db) return;
    const kept = await pack(data);
    const bytes = ('gzip' in kept ? kept.gzip : kept).byteLength;
    const change = db.transaction(['parts', 'uses'], 'readwrite');
    const uses = change.objectStore('uses');
    const before = await settled(uses.get(key) as IDBRequest<Use | undefined>);
    uses.put(used({ key, bytes, savedAt: Date.now(), day: 0, days: before?.days ?? 1, keep: 0 }));
    change.objectStore('parts').put(kept, key);
    await new Promise<void>((resolve, reject) => {
      change.oncomplete = () => resolve();
      change.onabort = () => reject(change.error);
    });
    this.bytes += bytes - (before?.bytes ?? 0);
    if (this.bytes > this.maxBytes) await (this.making = this.making.then(() => this.makeRoom(db)));
  }

  /** Drops what was used longest ago and on the fewest days, down to nine tenths of the room. */
  private async makeRoom(db: IDBDatabase): Promise<void> {
    if (this.bytes <= this.maxBytes) return;
    const change = db.transaction(['parts', 'uses'], 'readwrite');
    await new Promise<void>((resolve, reject) => {
      const walk = change.objectStore('uses').index('keep').openCursor();
      walk.onsuccess = () => {
        const at = walk.result;
        if (!at || this.bytes <= this.maxBytes * 0.9) return;
        const use = at.value as Use;
        change.objectStore('parts').delete(use.key);
        at.delete();
        this.bytes -= use.bytes;
        at.continue();
      };
      change.oncomplete = () => resolve();
      change.onabort = () => reject(change.error);
    });
  }
}

function used(use: Use): Use {
  const day = today();
  return { ...use, day, keep: day + DAYS_PER_USE * Math.min(use.days, MAX_COUNTED_DAYS) };
}

type Loaded = { data: ArrayBuffer };
type Problem = Error & { status?: number };

/** Answers MapLibre's requests: from this device if the part is here, else from the network, and keeps it. */
export class SavedMap {
  /** The lists that name the tiles' addresses, as loaded in this session. */
  private readonly lists = new Set<string>();
  /** Asked for once in a session. */
  private readonly renewing = new Set<string>();
  private newLists: Promise<string[]> | null = null;
  private missed = false;
  /** Pieces of the map handed out so far. */
  tiles = 0;
  private readonly onBack = new Set<() => void>();

  constructor(
    private readonly store: Pick<MapStore, 'read' | 'write'> = new MapStore(),
    private readonly get: typeof fetch = (...args) => fetch(...args),
    private readonly costsMoney: () => boolean = onMobileData,
  ) {}

  /** Called when parts that could not be loaded may be there now. Returns how to stop. */
  whenBack(listener: () => void): () => void {
    this.onBack.add(listener);
    return () => this.onBack.delete(listener);
  }

  /** Something could not be loaded because there was no network. */
  get missing(): boolean { return this.missed; }

  /** There is a network again. */
  back(): void {
    if (!this.missed) return;
    this.missed = false;
    for (const listener of [...this.onBack]) listener();
  }

  async load(url: string, kind: Kind, signal?: AbortSignal): Promise<Loaded> {
    const part = await this.find(url, kind, signal);
    if (kind === 'Tile') this.tiles += 1;
    return part;
  }

  private async find(url: string, kind: Kind, signal?: AbortSignal): Promise<Loaded> {
    if (kind === 'Source') this.lists.add(url);
    const reading = this.store.read(mapPartKey(url)).catch(() => null);
    let patience: ReturnType<typeof setTimeout> | undefined;
    const saved = await Promise.race([reading, new Promise<null>((resolve) => { patience = setTimeout(() => resolve(null), STORE_PATIENCE_MS); })]);
    clearTimeout(patience);
    if (saved) {
      const old = Date.now() - saved.savedAt > (kind === 'Tile' ? RENEW_TILE_MS : RENEW_LIST_MS);
      if (old && !this.costsMoney()) void this.renew(url, kind);
      return { data: saved.data };
    }
    try {
      const data = await this.fetchPart(url, kind, signal);
      this.back();
      return { data };
    } catch (error) {
      if (signal?.aborted) throw error;
      const late = await reading;
      if (late) return { data: late.data };
      if ((error as Problem).status === undefined) this.missed = true;
      throw error;
    }
  }

  private async fetchPart(url: string, kind: Kind, signal?: AbortSignal, renewed = false): Promise<ArrayBuffer> {
    const response = await this.get(url, { signal: signal ?? null, ...(renewed ? { cache: 'no-cache' as const } : {}) });
    if (!response.ok) {
      // A saved list can name an edition the service no longer has.
      const newer = kind === 'Tile' && !renewed && (response.status === 404 || response.status === 410) ? await this.newerAddress(url) : null;
      if (newer) return this.fetchPart(newer, kind, signal, true);
      throw Object.assign(new Error(`The map service answered ${response.status}`), { status: response.status });
    }
    const data = await response.arrayBuffer();
    // A copy: MapLibre hands its own to a worker, which empties it here.
    void this.store.write(mapPartKey(url), data.slice(0)).catch(() => undefined);
    return data;
  }

  private async renew(url: string, kind: Kind): Promise<void> {
    const key = mapPartKey(url);
    if (this.renewing.has(key)) return;
    this.renewing.add(key);
    await this.fetchPart(url, kind, undefined, kind !== 'Tile').catch(() => undefined);
  }

  private async newerAddress(url: string): Promise<string | null> {
    this.newLists ??= Promise.all([...this.lists].map(async (list) => {
      const text = new TextDecoder().decode(await this.fetchPart(list, 'Source', undefined, true));
      return (JSON.parse(text) as { tiles?: string[] }).tiles ?? [];
    }).map((tiles) => tiles.catch(() => [] as string[]))).then((all) => all.flat());
    const start = url.split(EDITION)[0]!;
    const edition = (await this.newLists).find((address) => EDITION.test(address) && address.split(EDITION)[0] === start)?.match(EDITION)?.[0];
    return edition && !url.includes(edition) ? url.replace(EDITION, edition) : null;
  }
}

function onMobileData(): boolean {
  const line = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection;
  return line?.type === 'cellular' || line?.saveData === true;
}
