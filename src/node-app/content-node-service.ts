/**
 * The IPFS content service in the embedded node (§10.4 REQ-MOBILE-BG-02, §25.4): one Helia node
 * owned by the app's service, not by the WebView. Its blocks and pins are on the node's disk, so
 * my pinned attachments stay available to peers (bitswap) with no window open and across a node
 * restart. The GUI is its client over the core channel (`content.*` requests); bytes stay as
 * stored (encrypted before `put`, decrypted by the GUI), so no key reaches this service.
 *
 * Lazy as before: Helia starts on the first content request, or at node start when something is
 * pinned (availability needs it then).
 */
import fs from 'fs';
import path from 'path';

export type ContentRequest =
  | { name: 'content.put'; bytes: string }
  | { name: 'content.get'; cid: string; localOnly?: boolean; timeoutMs?: number }
  /**
   * What becomes of files of mine: offered to peers, withheld (kept for me, offered to nobody: the
   * Talk they belong to is off), or gone (deleted).
   */
  | { name: 'content.set'; cids: string[]; state: ContentState }
  | { name: 'content.status' };

export type ContentState = 'offered' | 'withheld' | 'gone';

export function isContentRequest(request: unknown): request is ContentRequest {
  const name = (request as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name.startsWith('content.');
}

/** What this service uses of Helia (a fake in unit tests). */
export type ContentNode = {
  blockstore: {
    put(cid: any, bytes: Uint8Array): Promise<unknown>;
    get(cid: any, options?: { signal?: AbortSignal; offline?: boolean }): unknown;
    has(cid: any): Promise<boolean>;
    delete(cid: any): Promise<unknown>;
  };
  pins: {
    add(cid: any, options?: unknown): unknown;
    rm(cid: any, options?: unknown): unknown;
    isPinned(cid: any): Promise<boolean>;
    ls(): AsyncIterable<unknown>;
  };
  libp2p?: { getMultiaddrs?(): unknown[]; getPeers?(): unknown[] };
  stop(): Promise<void>;
};

export type ContentCids = {
  /** CIDv1, raw codec, sha2-256 (REQ-IPFS-01). */
  create(bytes: Uint8Array): Promise<any>;
  parse(cid: string): any;
};

export type ContentDiscovery = { bootstrapPeers: string[]; mdnsEnabled: boolean; dhtEnabled: boolean };

/** A fetch from the network gives up after this long; the GUI asks again later. */
const DEFAULT_GET_TIMEOUT_MS = 20_000;
/** At node start with pins on disk, Helia starts this long after the core (start-up first). */
const AVAILABILITY_START_DELAY_MS = Number(process.env.IINPUBLIC_CONTENT_START_DELAY_MS) || 15_000;
const PINNED_MARK = 'pinned';

function readEnv(key: string): string | undefined {
  return typeof process !== 'undefined' ? process.env[key] : undefined;
}

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on', 'enabled'].includes(value.trim().toLowerCase());
}

export function contentDiscoveryFromEnv(): ContentDiscovery {
  return {
    bootstrapPeers: String(readEnv('IINPUBLIC_P2P_BOOTSTRAP_PEERS') || '').split(/[\s,]+/).filter((entry) => entry.startsWith('/')),
    mdnsEnabled: flag(readEnv('IINPUBLIC_P2P_MDNS_ENABLED'), true),
    dhtEnabled: flag(readEnv('IINPUBLIC_P2P_DHT_ENABLED'), false),
  };
}

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (value instanceof Uint8Array) return value;
  const asyncIterable = value as AsyncIterable<Uint8Array> | null;
  if (asyncIterable && typeof (asyncIterable as any)[Symbol.asyncIterator] === 'function') {
    const chunks: Uint8Array[] = [];
    for await (const chunk of asyncIterable) chunks.push(chunk);
    return new Uint8Array(Buffer.concat(chunks));
  }
  return new Uint8Array(await (value as Promise<Uint8Array>));
}

/**
 * Helia for a phone's node: a small libp2p (TCP and WebSockets, LAN mDNS, the configured
 * bootstrap peers, DHT only when enabled) and none of the desktop defaults that need native code
 * (WebRTC), open the router (UPnP) or ask third parties for routing (delegated HTTP, gateways).
 */
/** Node's own ESM `import()`, which tsc's CommonJS output would otherwise turn into `require()`. */
const nativeImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>;

/**
 * A module as bundled (esbuild packs these into the phone's node at build time), or from
 * node_modules as ESM. The unbundled server build compiles `import()` to `require()`, and Node 22+
 * then takes a package's `module-sync` export, which some (blockstore-fs, datastore-fs) point at a
 * `src/index.js` they do not ship, or finds no `require` export at all (ESM-only packages): a
 * resolution failure there means "load it as ESM instead".
 */
async function esm<T>(specifier: string, bundled: () => Promise<T>): Promise<T> {
  try {
    return await bundled();
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code !== 'MODULE_NOT_FOUND' && code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED' && code !== 'ERR_REQUIRE_ESM') throw error;
    return nativeImport(specifier) as Promise<T>;
  }
}

export async function createNodeHelia(dir: string, discovery: ContentDiscovery): Promise<ContentNode> {
  // `@helia/utils`' Helia, not the `helia` package: that one's defaults load desktop modules
  // (UPnP, WebRTC) whose `import.meta.url` breaks in the node's CJS bundle.
  const [{ Helia }, { bitswap }, { libp2pRouting }, { FsBlockstore }, { FsDatastore }, { createLibp2p }, { tcp }, { webSockets },
    { noise }, { yamux }, { identify }, { ping }, { mdns }, { bootstrap }, { kadDHT }] = await Promise.all([
    esm('@helia/utils', () => import('@helia/utils')), esm('@helia/block-brokers', () => import('@helia/block-brokers')),
    esm('@helia/routers', () => import('@helia/routers')), esm('blockstore-fs', () => import('blockstore-fs')),
    esm('datastore-fs', () => import('datastore-fs')), esm('libp2p', () => import('libp2p')),
    esm('@libp2p/tcp', () => import('@libp2p/tcp')), esm('@libp2p/websockets', () => import('@libp2p/websockets')),
    esm('@chainsafe/libp2p-noise', () => import('@chainsafe/libp2p-noise')), esm('@chainsafe/libp2p-yamux', () => import('@chainsafe/libp2p-yamux')),
    esm('@libp2p/identify', () => import('@libp2p/identify')), esm('@libp2p/ping', () => import('@libp2p/ping')),
    esm('@libp2p/mdns', () => import('@libp2p/mdns')), esm('@libp2p/bootstrap', () => import('@libp2p/bootstrap')),
    esm('@libp2p/kad-dht', () => import('@libp2p/kad-dht')),
  ]);
  fs.mkdirSync(path.join(dir, 'blocks'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const blockstore = new FsBlockstore(path.join(dir, 'blocks'));
  const datastore = new FsDatastore(path.join(dir, 'data'));
  await blockstore.open();
  await datastore.open();
  const services: Record<string, any> = { identify: identify(), ping: ping() };
  if (discovery.dhtEnabled) services.dht = kadDHT({ clientMode: true });
  const peerDiscovery: any[] = [];
  if (discovery.mdnsEnabled) peerDiscovery.push(mdns());
  if (discovery.bootstrapPeers.length > 0) peerDiscovery.push(bootstrap({ list: discovery.bootstrapPeers }));
  const libp2p = await createLibp2p({
    datastore: datastore as any,
    addresses: { listen: ['/ip4/0.0.0.0/tcp/0', '/ip4/0.0.0.0/tcp/0/ws'] },
    transports: [tcp(), webSockets()],
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    peerDiscovery,
    services,
  } as any);
  // libp2p 3 only records peers it discovers; bitswap asks the peers it is connected to. Dial them.
  (libp2p as any).addEventListener('peer:discovery', (event: any) => {
    void (libp2p as any).dial(event.detail.id).catch(() => undefined);
  });
  const routing = libp2pRouting(libp2p as any) as any;
  // Helia ends a block's announcements before it deletes the block; with no DHT there are none, and
  // libp2p's "no content routers" error would stop the deletion itself.
  if (!discovery.dhtEnabled) routing.cancelReprovide = async () => undefined;
  const helia = new Helia({
    libp2p: libp2p as any,
    blockstore: blockstore as any,
    datastore: datastore as any,
    blockBrokers: [bitswap()],
    routers: [routing],
  } as any);
  await helia.start();
  return helia as unknown as ContentNode;
}

export async function defaultContentCids(): Promise<ContentCids> {
  const [{ CID }, { sha256 }, raw] = await Promise.all([
    import('multiformats/cid'), import('multiformats/hashes/sha2'), import('multiformats/codecs/raw'),
  ]);
  return {
    create: async (bytes) => CID.createV1(raw.code, await sha256.digest(bytes)),
    parse: (cid) => CID.parse(cid),
  };
}

export class ContentNodeService {
  private readonly dir: string;
  private readonly factory: (dir: string) => Promise<ContentNode>;
  private readonly cids: () => Promise<ContentCids>;
  private node: Promise<ContentNode> | null = null;
  private availabilityTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    dataDir: string;
    factory?: (dir: string) => Promise<ContentNode>;
    cids?: () => Promise<ContentCids>;
    discovery?: ContentDiscovery;
  }) {
    this.dir = path.join(options.dataDir, 'ipfs');
    const discovery = options.discovery ?? contentDiscoveryFromEnv();
    this.factory = options.factory ?? ((dir) => createNodeHelia(dir, discovery));
    this.cids = options.cids ?? defaultContentCids;
  }

  /** At node start: something pinned must be available with no window, so start Helia (later). */
  startIfPinned(delayMs = AVAILABILITY_START_DELAY_MS): void {
    if (!fs.existsSync(path.join(this.dir, PINNED_MARK))) return;
    this.availabilityTimer = setTimeout(() => {
      this.availabilityTimer = null;
      void this.ensure().then(
        () => console.warn('[content] Helia started for pinned content (no window needed)'),
        (error) => console.warn('[content] Helia could not start for pinned content:', (error as Error)?.message ?? error),
      );
    }, delayMs);
    (this.availabilityTimer as { unref?: () => void }).unref?.();
  }

  started(): boolean {
    return this.node !== null;
  }

  handle(request: ContentRequest): Promise<unknown> {
    switch (request.name) {
      case 'content.put': return this.put(Buffer.from(String(request.bytes || ''), 'base64'));
      // The window is mine: it also sees what I withhold from others.
      case 'content.get': return this.withheld(request.cid) ?? this.get(request.cid, { localOnly: !!request.localOnly, timeoutMs: request.timeoutMs });
      case 'content.set': return this.set(Array.isArray(request.cids) ? request.cids : [], request.state);
      case 'content.status': return this.status();
      default: return Promise.reject(new Error(`unknown content request ${(request as { name?: string }).name}`));
    }
  }

  /** Store and pin bytes (already encrypted when private); answers their CIDv1. */
  async put(bytes: Uint8Array): Promise<{ cid: string }> {
    const node = await this.ensure();
    const cid = await (await this.cids()).create(bytes);
    await node.blockstore.put(cid, bytes);
    if (!(await node.pins.isPinned(cid))) await drain(node.pins.add(cid));
    fs.writeFileSync(path.join(this.dir, PINNED_MARK), '');
    return { cid: cid.toString() };
  }

  /** A file someone shared with me; false when the bytes are not that CID's content. */
  async keepReceived(cid: string, bytes: Uint8Array): Promise<boolean> {
    if ((await this.cidOf(bytes)) !== cid) return false;
    const mark = this.receivedMark(cid);
    fs.mkdirSync(path.dirname(mark), { recursive: true });
    fs.writeFileSync(mark, '');
    await this.put(bytes);
    return true;
  }

  /** The CID these bytes are stored under (no Helia needed). */
  async cidOf(bytes: Uint8Array): Promise<string> {
    return (await (await this.cids()).create(bytes)).toString();
  }

  /** The stored bytes for a CID: from this disk, else from any peer that has them (bitswap). */
  async get(cid: string, options: { localOnly?: boolean; timeoutMs?: number | undefined } = {}): Promise<{ bytes: string } | null> {
    const text = String(cid || '').trim();
    if (!text) return null;
    let parsed: any;
    try { parsed = (await this.cids()).parse(text); } catch { return null; }
    const node = await this.ensure();
    if (options.localOnly && !(await node.blockstore.has(parsed))) return null;
    try {
      const bytes = await toBytes(node.blockstore.get(parsed, { signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_GET_TIMEOUT_MS) }));
      return { bytes: Buffer.from(bytes).toString('base64') };
    } catch {
      return null;
    }
  }

  /**
   * Retraction (REQ-IPFS-06) and its undoing. Bitswap answers from the block store, pinned or not,
   * so what I no longer offer must leave the store: withheld files wait beside it.
   */
  async set(cids: string[], state: ContentState): Promise<{ changed: number }> {
    if (state !== 'offered' && state !== 'withheld' && state !== 'gone') throw new Error(`unknown content state ${String(state)}`);
    const parse = (await this.cids()).parse;
    let changed = 0;
    for (const text of cids) {
      let cid: any;
      try { cid = parse(String(text).trim()); } catch { continue; }
      if (await this.setOne(cid, state)) changed += 1;
    }
    if (changed && state !== 'offered' && this.node && fs.existsSync(path.join(this.dir, PINNED_MARK))) {
      // Nothing left to offer: the next start need not start Helia.
      let pinned = false;
      for await (const _ of (await this.node).pins.ls()) { pinned = true; break; }
      if (!pinned) fs.rmSync(path.join(this.dir, PINNED_MARK), { force: true });
    }
    return { changed };
  }

  private async setOne(cid: any, wanted: ContentState): Promise<boolean> {
    // My copy of a Talk carries its author's file: deleting the copy must not take the file they
    // sent me out of our chat.
    const state = wanted === 'gone' && fs.existsSync(this.receivedMark(cid)) ? 'withheld' : wanted;
    const file = this.withheldFile(cid);
    if (state === 'offered') {
      if (!fs.existsSync(file)) return false; // offered already, or not mine to offer
      await this.put(fs.readFileSync(file));
      fs.rmSync(file, { force: true });
      return true;
    }
    let changed = false;
    // Without the mark nothing was ever pinned here: no need to start Helia to look.
    if (this.node || fs.existsSync(path.join(this.dir, PINNED_MARK))) {
      const node = await this.ensure();
      if (await node.blockstore.has(cid)) {
        if (state === 'withheld') {
          const bytes = await toBytes(node.blockstore.get(cid, { offline: true }));
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(`${file}.part`, bytes);
          fs.renameSync(`${file}.part`, file);
        }
        if (await node.pins.isPinned(cid)) await drain(node.pins.rm(cid));
        await node.blockstore.delete(cid);
        changed = true;
      }
    }
    if (state === 'gone' && fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
      changed = true;
    }
    return changed;
  }

  private receivedMark(cid: unknown): string {
    return path.join(this.dir, 'received', encodeURIComponent(String(cid)));
  }

  private withheldFile(cid: unknown): string {
    return path.join(this.dir, 'withheld', encodeURIComponent(String(cid)));
  }

  /** A file I keep but do not offer; null when it is not one (callers then look in the store). */
  private withheld(cid: string): Promise<{ bytes: string }> | null {
    const name = String(cid || '').trim();
    const file = this.withheldFile(name);
    if (!/^[a-z0-9]+$/i.test(name) || !fs.existsSync(file)) return null; // a peer's share names the CID
    return Promise.resolve({ bytes: fs.readFileSync(file).toString('base64') });
  }

  async status(): Promise<{ started: boolean; addresses: string[]; peers: number }> {
    if (!this.node) return { started: false, addresses: [], peers: 0 };
    const node = await this.node;
    return {
      started: true,
      addresses: (node.libp2p?.getMultiaddrs?.() ?? []).map(String),
      peers: node.libp2p?.getPeers?.().length ?? 0,
    };
  }

  async stop(): Promise<void> {
    if (this.availabilityTimer) clearTimeout(this.availabilityTimer);
    this.availabilityTimer = null;
    const running = this.node;
    this.node = null;
    if (running) await running.then((node) => node.stop()).catch(() => undefined);
  }

  /** Erase this device: the blocks and pins go with everything else. */
  async wipe(): Promise<void> {
    await this.stop();
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  private ensure(): Promise<ContentNode> {
    if (!this.node) {
      fs.mkdirSync(this.dir, { recursive: true });
      this.node = this.factory(this.dir).catch((error) => {
        this.node = null;
        throw error;
      });
    }
    return this.node;
  }
}

/** Helia's pin calls answer an async generator that does the work as it is read. */
async function drain(result: unknown): Promise<void> {
  if (result && typeof (result as any)[Symbol.asyncIterator] === 'function') {
    for await (const _ of result as AsyncIterable<unknown>) { /* each block pinned */ }
  } else {
    await result;
  }
}
