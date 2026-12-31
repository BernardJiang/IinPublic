/**
 * The map stays on the device (owner, 2026-12-31): what was shown once is shown from here the next time, with or
 * without a network; what is used on many days stays longest; only what the user looks at is ever asked for.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { MapStore, mapPartKey, MAP_STORE_DATABASE, SavedMap } from '../../web/services/map-store';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 31, 12);
const TILE = 'https://map.test/planet/20261220_001001_pt/14/1/2.pbf';
const LIST = 'https://map.test/planet';

const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const text = (data: ArrayBuffer): string => new TextDecoder().decode(data);
const answer = (body: string, status = 200) => ({ ok: status < 400, status, arrayBuffer: async () => bytes(body) }) as Response;

let now = START;
let asked: string[];
let network: (url: string) => Response;
/** The app started anew on the same device. */
const map = (options: { mobile?: boolean; store?: MapStore } = {}): SavedMap =>
  new SavedMap(options.store ?? new MapStore(), (async (url: string) => { asked.push(url); return network(url); }) as unknown as typeof fetch, () => options.mobile === true);
const offline = (): never => { throw new TypeError('Failed to fetch'); };
const written = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  now = START;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  asked = [];
  network = () => answer('street');
});
afterEach(() => jest.restoreAllMocks());

describe('the map on this device', () => {
  it('asks the network once for a part; after a restart it comes from the device, also without a network', async () => {
    expect(text((await map().load(TILE, 'Tile')).data)).toBe('street');
    await written();
    network = offline;
    expect(text((await map().load(TILE, 'Tile')).data)).toBe('street');
    expect(asked).toEqual([TILE]);
  });

  it('knows a place again when the service has a new edition of the map', async () => {
    await map().load(TILE, 'Tile');
    await written();
    await map().load(TILE.replace('20261220_001001_pt', '20261227_001001_pt'), 'Tile');
    expect(asked).toHaveLength(1);
    expect(mapPartKey(TILE)).toBe('https://map.test/planet/14/1/2.pbf');
  });

  it('keeps its own copy: MapLibre empties the one it was given', async () => {
    const { data } = await map().load(TILE, 'Tile');
    structuredClone(data, { transfer: [data] });
    await written();
    expect(text((await map().load(TILE, 'Tile')).data)).toBe('street');
    expect(asked).toHaveLength(1);
  });

  it('renews an old part for the next time, but never on mobile data', async () => {
    await map().load(TILE, 'Tile');
    await written();
    now += 91 * DAY;
    network = () => answer('new street');
    expect(text((await map({ mobile: true }).load(TILE, 'Tile')).data)).toBe('street');
    await written();
    expect(asked).toHaveLength(1);
    expect(text((await map().load(TILE, 'Tile')).data)).toBe('street');
    await written();
    expect(asked).toHaveLength(2);
    expect(text((await map().load(TILE, 'Tile')).data)).toBe('new street');
    expect(asked).toHaveLength(2);
  });

  it('finds the present address when its saved list names an edition that is gone', async () => {
    network = (url) => (url === LIST ? answer(JSON.stringify({ tiles: ['https://map.test/planet/20261220_001001_pt/{z}/{x}/{y}.pbf'] })) : answer('street'));
    await map().load(LIST, 'Source');
    await written();
    network = (url) => (url === LIST ? answer(JSON.stringify({ tiles: ['https://map.test/planet/20261227_001001_pt/{z}/{x}/{y}.pbf'] }))
      : url.includes('20261227') ? answer('street') : answer('gone', 404));
    const again = map();
    await again.load(LIST, 'Source');
    expect(text((await again.load(TILE, 'Tile')).data)).toBe('street');
    expect(asked.slice(1)).toEqual([TILE, LIST, TILE.replace('20261220', '20261227')]);
  });

  it('a part the service does not have stays missing, and it is asked for its list once', async () => {
    network = (url) => (url === LIST ? answer(JSON.stringify({ tiles: ['https://map.test/planet/20261220_001001_pt/{z}/{x}/{y}.pbf'] })) : answer('', 404));
    const saved = map();
    await saved.load(LIST, 'Source');
    await expect(saved.load(TILE, 'Tile')).rejects.toMatchObject({ status: 404 });
    await expect(saved.load(TILE.replace('/2.pbf', '/3.pbf'), 'Tile')).rejects.toMatchObject({ status: 404 });
    expect(asked.filter((url) => url === LIST)).toHaveLength(2);
  });

  it('says so when parts missed without a network can be had again', async () => {
    const saved = map();
    const back = jest.fn();
    const stop = saved.whenBack(back);
    saved.back();
    expect(back).not.toHaveBeenCalled();
    network = offline;
    await expect(saved.load(TILE, 'Tile')).rejects.toThrow('Failed to fetch');
    saved.back();
    saved.back();
    expect(back).toHaveBeenCalledTimes(1);
    await expect(saved.load(TILE, 'Tile')).rejects.toThrow('Failed to fetch');
    network = () => answer('street');
    await saved.load(TILE, 'Tile');
    expect(back).toHaveBeenCalledTimes(2);
    stop();
  });

  it('does not wait for a storage that hangs, but uses its late answer when there is no network', async () => {
    jest.useFakeTimers({ doNotFake: ['Date'] });
    try {
      let arrive!: (part: { data: ArrayBuffer; savedAt: number }) => void;
      const slow = { read: () => new Promise<{ data: ArrayBuffer; savedAt: number }>((resolve) => { arrive = resolve; }), write: jest.fn(async () => undefined) } as unknown as MapStore;
      const online = map({ store: slow }).load(TILE, 'Tile');
      await jest.advanceTimersByTimeAsync(2_000);
      expect(text((await online).data)).toBe('street');
      network = offline;
      const without = map({ store: slow }).load(TILE, 'Tile');
      await jest.advanceTimersByTimeAsync(2_000);
      arrive({ data: bytes('late'), savedAt: START });
      expect(text((await without).data)).toBe('late');
    } finally { jest.useRealTimers(); }
  });

  it('keeps it packed, and a picture that does not shrink as it came', async () => {
    const store = new MapStore();
    const street = 'street '.repeat(1_000);
    const picture = Uint8Array.from({ length: 1_000 }, (_, i) => (i * 7_919 * (i + 13)) % 251).buffer;
    await store.write('street', bytes(street));
    await store.write('picture', picture);
    expect(text((await store.read('street'))!.data)).toBe(street);
    expect(new Uint8Array((await store.read('picture'))!.data)).toEqual(new Uint8Array(picture));
    const sizes = await new Promise<Array<{ key: string; bytes: number }>>((resolve) => {
      indexedDB.open(MAP_STORE_DATABASE).onsuccess = (event) => {
        const all = (event.target as IDBOpenDBRequest).result.transaction('uses').objectStore('uses').getAll();
        all.onsuccess = () => resolve(all.result);
      };
    });
    expect(sizes.find(({ key }) => key === 'street')!.bytes).toBeLessThan(200);
    expect(sizes.find(({ key }) => key === 'picture')!.bytes).toBeLessThanOrEqual(1_000);
  });

  it('with no room left, drops what was used on the fewest days', async () => {
    const store = () => new MapStore(1_000);
    // Not to be packed any smaller.
    const noise = Uint8Array.from({ length: 240 }, (_, i) => (i * 97 + 31) % 256).buffer;
    await store().write('home', noise);
    for (let day = 1; day <= 5; day += 1) { now = START + day * DAY; await store().read('home'); await written(); }
    const last = store();
    for (const trip of ['trip-1', 'trip-2', 'trip-3', 'trip-4']) { now += DAY; await last.write(trip, noise); }
    const left = [];
    for (const key of ['home', 'trip-1', 'trip-2', 'trip-3', 'trip-4']) if (await last.read(key)) left.push(key);
    expect(left).toEqual(['home', 'trip-3', 'trip-4']);
  });

  it('lets go of its database at once when the device is erased', async () => {
    const store = new MapStore();
    await store.write('home', bytes('x'));
    await new Promise<void>((resolve, reject) => {
      const erase = indexedDB.deleteDatabase(MAP_STORE_DATABASE);
      erase.onsuccess = () => resolve();
      erase.onblocked = () => reject(new Error('blocked'));
    });
    expect(await store.read('home')).toBeNull();
  });
});
