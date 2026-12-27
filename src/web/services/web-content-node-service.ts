export type WebContentNode = {
  libp2p?: unknown;
  blockstore?: {
    put: (cid: unknown, bytes: Uint8Array) => Promise<void>;
    get?: (cid: unknown) => Promise<unknown>;
    has?: (cid: unknown) => Promise<boolean>;
    delete?: (cid: unknown) => Promise<void>;
  };
  pins?: {
    add: (cid: unknown) => Promise<void>;
    rm?: (cid: unknown) => unknown;
  };
};

import { getSEA, type GunPair } from '../sea-gun';
import type { IpfsAttachment } from '../../shared/types';
import { parseBootstrapPeerMultiaddrs } from './p2p-room-discovery';
import { appStorage, settingsStorage } from './core-storage';

type NodeFactory = (discoveryConfig: WebContentNodeDiscoveryConfig) => Promise<WebContentNode>;
type CidFactory = (bytes: Uint8Array) => Promise<unknown>;
type CidParser = (cid: string) => unknown | Promise<unknown>;

export type WebContentNodeDiscoveryConfig = {
  bootstrapPeers: string[];
  mdnsEnabled: boolean;
  dhtEnabled: boolean;
};

function readEnv(key: string): string | undefined {
  if (typeof process !== 'undefined' && process.env) return process.env[key];
  return undefined;
}

function parseBooleanFlag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on', 'enabled'].includes(value.trim().toLowerCase());
}

function resolveDiscoveryConfigFromEnv(): WebContentNodeDiscoveryConfig {
  return {
    bootstrapPeers: parseBootstrapPeerMultiaddrs(readEnv('IINPUBLIC_P2P_BOOTSTRAP_PEERS')),
    mdnsEnabled: parseBooleanFlag(readEnv('IINPUBLIC_P2P_MDNS_ENABLED'), true),
    dhtEnabled: parseBooleanFlag(readEnv('IINPUBLIC_P2P_DHT_ENABLED'), true),
  };
}

type Libp2pConfigLike = {
  peerDiscovery?: unknown[];
  services?: Record<string, unknown>;
};

type DiscoveryModules = {
  bootstrap?: (init: { list: string[]; timeout?: number; tagName?: string; tagTTL?: number }) => unknown;
  mdns?: () => unknown;
};

type PinnedAttachmentRecord = {
  talkId: string;
  pinnedAt: string;
  attachments: IpfsAttachment[];
  /** The Talk is off: its files are kept for me and offered to nobody. */
  withheld?: boolean;
};

type PublishedAttachmentBytes = {
  cid: string;
  bytes: Uint8Array;
  encrypted: boolean;
};

const PINNED_ATTACHMENTS_STORAGE = 'iinpublic_pinned_ipfs_attachments';
/** The record of a file attached in the editor, until its Talk has an id (`<prefix><user>:<time>`). */
export const TALK_DRAFT_FILES_PREFIX = 'talk-media:';
/** Files whose state (offered, withheld, gone) the content store has not confirmed yet. */
const UNSETTLED_CIDS_STORAGE = 'iinpublic_unsettled_ipfs_cids';

/** The app's node's core channel, which answers `content.*` (src/node-app/content-node-service.ts). */
export type ContentHostCore = (request: any) => Promise<any>;
/** A fetch through the node from other peers; the attachment-share loop asks again after it. */
const HOST_FETCH_TIMEOUT_MS = 8_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function pluginLooksLike(plugin: unknown, keyword: string): boolean {
  const text = String(plugin ?? '').toLowerCase();
  return text.includes(keyword);
}

async function normalizeBlockBytes(value: unknown): Promise<Uint8Array> {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  const candidate = value as {
    toUint8Array?: () => Uint8Array;
    [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
    [Symbol.iterator]?: () => Iterator<number>;
  } | null;
  if (typeof candidate?.toUint8Array === 'function') return candidate.toUint8Array();
  if (typeof candidate?.[Symbol.asyncIterator] === 'function') {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of candidate as AsyncIterable<unknown>) {
      const bytes = await normalizeBlockBytes(chunk);
      chunks.push(bytes);
      total += bytes.length;
    }
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.length;
    }
    return joined;
  }
  if (typeof candidate?.[Symbol.iterator] === 'function') {
    return Uint8Array.from(candidate as Iterable<number>);
  }
  throw new Error('Unsupported blockstore byte result');
}

/**
 * Applies runtime discovery toggles to a libp2p config object.
 * Best-effort keyword filtering is used because discovery plugin factories are opaque values.
 */
export function applyDiscoveryConfigToLibp2pConfig(
  base: Libp2pConfigLike,
  discoveryConfig: WebContentNodeDiscoveryConfig,
  modules: DiscoveryModules,
  browserLike: boolean,
): Libp2pConfigLike {
  const existingPeerDiscovery = Array.isArray(base.peerDiscovery) ? [...base.peerDiscovery] : [];
  const services = { ...(base.services || {}) };

  let peerDiscovery = [...existingPeerDiscovery];

  if (discoveryConfig.bootstrapPeers.length > 0 && typeof modules.bootstrap === 'function') {
    peerDiscovery = peerDiscovery.filter((plugin) => !pluginLooksLike(plugin, 'bootstrap'));
    peerDiscovery.push(
      modules.bootstrap({
        list: [...discoveryConfig.bootstrapPeers],
        timeout: 1_500,
        tagName: 'iinpublic-bootstrap',
        tagTTL: Number.POSITIVE_INFINITY,
      }),
    );
  }

  if (!discoveryConfig.mdnsEnabled) {
    peerDiscovery = peerDiscovery.filter((plugin) => !pluginLooksLike(plugin, 'mdns'));
  } else if (!browserLike && typeof modules.mdns === 'function') {
    const hasMdns = peerDiscovery.some((plugin) => pluginLooksLike(plugin, 'mdns'));
    if (!hasMdns) peerDiscovery.push(modules.mdns());
  }

  if (!discoveryConfig.dhtEnabled && services.dht !== undefined) {
    delete services.dht;
  }

  return {
    ...base,
    peerDiscovery,
    services,
  };
}

async function defaultNodeFactory(discoveryConfig: WebContentNodeDiscoveryConfig): Promise<WebContentNode> {
  const browserLike = typeof window !== 'undefined' && typeof document !== 'undefined';
  const [{ createHelia, libp2pDefaults }, bootstrapMod, mdnsMod] = await Promise.all([
    import('helia'),
    import('@libp2p/bootstrap'),
    browserLike ? Promise.resolve(undefined) : import('@libp2p/mdns'),
  ]);

  const baseLibp2p = libp2pDefaults();
  const libp2p = applyDiscoveryConfigToLibp2pConfig(
    baseLibp2p,
    discoveryConfig,
    {
      bootstrap: bootstrapMod.bootstrap,
      ...(mdnsMod ? { mdns: mdnsMod.mdns } : {}),
    },
    browserLike,
  );

  const node = await createHelia({ libp2p: libp2p as any });
  return node as unknown as WebContentNode;
}

async function defaultCidFactory(bytes: Uint8Array): Promise<unknown> {
  const [{ CID }, { sha256 }, raw] = await Promise.all([
    import('multiformats'),
    import('multiformats/hashes/sha2'),
    import('multiformats/codecs/raw'),
  ]);
  return CID.createV1(raw.code, await sha256.digest(bytes));
}

async function defaultCidParser(cid: string): Promise<unknown> {
  const { CID } = await import('multiformats');
  return CID.parse(cid);
}

/**
 * Lazy Helia/libp2p bootstrap for the browser content layer.
 *
 * We intentionally do not initialize this during first paint. The node is
 * created on first content-layer use only.
 */
export class WebContentNodeService {
  private readonly factory: NodeFactory;
  private readonly discoveryConfig: WebContentNodeDiscoveryConfig;
  private readonly cidFactory: CidFactory;
  private readonly cidParser: CidParser;
  private node: WebContentNode | null = null;
  private nodePromise: Promise<WebContentNode> | null = null;
  private pinnedAttachments = new Map<string, PinnedAttachmentRecord>();
  private host: ContentHostCore | null = null;
  /** One change of the store at a time, each deciding from the registry as it is then. */
  private changes: Promise<unknown> = Promise.resolve();
  private unsettled = new Set<string>();
  /** Browser only (its store is in memory): files kept for me while their Talk is off. */
  private readonly withheldBytes = new Map<string, Uint8Array>();
  /** Browser only: files nobody is to get from this window, whatever its store still holds. */
  private readonly refused = new Set<string>();

  constructor(
    factory: NodeFactory = defaultNodeFactory,
    discoveryConfig: WebContentNodeDiscoveryConfig = resolveDiscoveryConfigFromEnv(),
    cidFactory: CidFactory = defaultCidFactory,
    cidParser: CidParser = defaultCidParser,
  ) {
    this.factory = factory;
    this.cidFactory = cidFactory;
    this.cidParser = cidParser;
    this.discoveryConfig = {
      bootstrapPeers: [...(discoveryConfig.bootstrapPeers || [])],
      mdnsEnabled: !!discoveryConfig.mdnsEnabled,
      dhtEnabled: !!discoveryConfig.dhtEnabled,
    };
  }

  getDiscoveryConfig(): WebContentNodeDiscoveryConfig {
    return {
      bootstrapPeers: [...this.discoveryConfig.bootstrapPeers],
      mdnsEnabled: this.discoveryConfig.mdnsEnabled,
      dhtEnabled: this.discoveryConfig.dhtEnabled,
    };
  }

  hasInitialized(): boolean {
    return this.node !== null;
  }

  /**
   * On a phone (and the desktop app) the app's node owns the content store (REQ-MOBILE-BG-02):
   * blocks are stored, pinned and fetched there, so they stay available with no window. Here
   * bytes are still encrypted and decrypted; the node only ever sees what is stored.
   */
  useHost(core: ContentHostCore | null): void {
    this.host = core;
    if (core) void this.settle([]); // what an earlier window could not get done
  }

  async ensureNode(): Promise<WebContentNode> {
    if (this.host) return {};
    if (this.node) return this.node;
    if (!this.nodePromise) {
      this.nodePromise = this.factory(this.discoveryConfig)
        .then((node) => {
          this.node = node;
          return node;
        })
        .catch((error) => {
          this.nodePromise = null;
          throw error;
        });
    }
    return this.nodePromise;
  }

  async ensureLibp2p(): Promise<unknown> {
    const node = await this.ensureNode();
    return node.libp2p;
  }

  private normalizeAttachment(attachment: unknown): IpfsAttachment | null {
    const normalized = this.normalizeIpfsAttachments([attachment]);
    return normalized[0] || null;
  }

  private async storeRawBytes(bytes: Uint8Array): Promise<string> {
    if (this.host) return String((await this.host({ name: 'content.put', bytes: bytesToBase64(bytes) }))?.cid || '');
    const node = await this.ensureNode();
    const cid = await this.cidFactory(bytes);
    await node.blockstore?.put(cid, bytes);
    this.refused.delete(String(cid));
    try {
      await node.pins?.add(cid);
    } catch {
      /* best-effort pinning; the local registry remains authoritative for E2E */
    }
    return String(cid);
  }

  /**
   * This class has no block-status awareness of its own — it just knows an epub/cid, not a
   * user identity to check. Block enforcement for attachment transfer lives upstream, in
   * app.ts's callers (autoShareMatchedTalkAttachments/shareConversationMedia on the send side,
   * maybeFetchSharedAttachmentBytes/ingestAttachmentShareFromMailbox on the receive side), all
   * sharing app.ts's `resolveBlockStatusEitherWay` — the same gate talk delivery already uses.
   */
  async publishAttachmentBytes(params: {
    talkId: string;
    attachment: unknown;
    bytes: Uint8Array | string;
    senderPair?: GunPair;
    recipientEpub?: string;
    publicOptIn?: boolean;
  }): Promise<IpfsAttachment> {
    const descriptor = params.attachment as Partial<IpfsAttachment> | null | undefined;
    const name = String(descriptor?.name || '').trim();
    const mimeType = String(descriptor?.mimeType || '').trim();
    const sizeBytes = Number(descriptor?.sizeBytes);
    const enc = descriptor?.enc;
    if (!name || !mimeType || !Number.isFinite(sizeBytes) || (enc !== 'sea-pair' && enc !== 'none')) {
      throw new Error('publishAttachmentBytes requires a valid attachment descriptor');
    }
    const attachment: IpfsAttachment = {
      cid: String(descriptor?.cid || '').trim(),
      name,
      mimeType,
      sizeBytes,
      enc,
    };
    const sourceBytes = typeof params.bytes === 'string'
      ? new TextEncoder().encode(params.bytes)
      : params.bytes;
    let storedBytes = sourceBytes;

    if (attachment.enc === 'sea-pair') {
      const senderPair = params.senderPair;
      const recipientEpub = params.recipientEpub || senderPair?.epub;
      if (!senderPair?.epub || !senderPair?.priv) {
        throw new Error('SEA pair encryption requires a sender pair');
      }
      if (!recipientEpub) {
        throw new Error('SEA pair encryption requires a recipient epub or sender epub fallback');
      }
      const secret = await getSEA().secret(recipientEpub, senderPair);
      if (!secret) throw new Error('SEA.secret returned null — check epub and pair');
      const ciphertext = await getSEA().encrypt(JSON.stringify({ bytes: Array.from(sourceBytes) }), secret);
      storedBytes = new TextEncoder().encode(ciphertext);
    } else if (!params.publicOptIn) {
      throw new Error('plaintext attachment publication requires publicOptIn');
    }

    return this.change(async () => {
      const cid = await this.storeRawBytes(storedBytes);
      const published = { ...attachment, cid };
      // A chat's files share one record: the next one must not take the place of the one before.
      if (params.talkId) {
        const others = this.getPinnedTalkAttachments(params.talkId).filter((other) => other.cid !== cid);
        this.writeRecord(params.talkId, { talkId: params.talkId, pinnedAt: new Date().toISOString(), attachments: [...others, published] });
      }
      return published;
    });
  }

  normalizeIpfsAttachments(attachments: unknown): IpfsAttachment[] {
    if (!Array.isArray(attachments)) return [];
    const normalized: IpfsAttachment[] = [];
    for (const attachment of attachments) {
      if (!attachment || typeof attachment !== 'object') continue;
      const cid = String((attachment as { cid?: unknown }).cid || '').trim();
      const name = String((attachment as { name?: unknown }).name || '').trim();
      const mimeType = String((attachment as { mimeType?: unknown }).mimeType || '').trim();
      const sizeBytes = Number((attachment as { sizeBytes?: unknown }).sizeBytes);
      const enc = (attachment as { enc?: unknown }).enc;
      if (!cid || !name || !mimeType || !Number.isFinite(sizeBytes)) continue;
      if (enc !== 'sea-pair' && enc !== 'none') continue;
      normalized.push({ cid, name, mimeType, sizeBytes, enc });
    }
    return normalized;
  }

  async fetchAttachmentBytes(params: {
    cid: string;
    enc: 'sea-pair' | 'none';
    senderEpub?: string;
    recipientPair?: GunPair;
  }): Promise<Uint8Array | null> {
    const cidString = String(params.cid || '').trim();
    if (!cidString) return null;
    const storedBytes = this.host ? await this.hostBlock(cidString, false) : await this.localBlock(cidString);
    if (!storedBytes) return null;
    return this.openAttachmentBytes(params, storedBytes);
  }

  /** The file in a stored block: the block itself, or what is encrypted in it. */
  async openAttachmentBytes(
    params: { enc: 'sea-pair' | 'none'; senderEpub?: string; recipientPair?: GunPair },
    storedBytes: Uint8Array,
  ): Promise<Uint8Array> {
    if (params.enc === 'none') return storedBytes;

    const senderEpub = String(params.senderEpub || '').trim();
    if (!senderEpub || !params.recipientPair?.priv) {
      throw new Error('SEA decrypt requires senderEpub and recipientPair');
    }
    const ciphertext = new TextDecoder().decode(storedBytes);
    const secret = await getSEA().secret(senderEpub, params.recipientPair);
    if (!secret) throw new Error('SEA.secret returned null while decrypting attachment bytes');
    const decrypted = await getSEA().decrypt(ciphertext, secret);
    if (!decrypted) throw new Error('Attachment decrypt failed');

    const payload = typeof decrypted === 'string' ? JSON.parse(decrypted) : decrypted;
    const bytes = Array.isArray((payload as any)?.bytes)
      ? (payload as any).bytes
      : null;
    if (!bytes) throw new Error('Attachment payload missing bytes array');
    return Uint8Array.from(bytes as number[]);
  }

  /**
   * Read a stored block's raw bytes from this device's local blockstore (no decryption).
   * Used to serve a shared attachment to a peer over the DM DataChannel — for public
   * (enc 'none') media these bytes are the file itself.
   *
   * KNOWN RESIDUAL GAP (not closed by the block-enforcement work covering send/receive of
   * share messages, see publishAttachmentBytes's doc comment): the DataChannel request that
   * reaches this method carries only a bare `cid` (via WebConversationService's
   * getAttachmentBytesForCid hook), never the requesting peer's identity — so this method
   * cannot itself check block status. In practice this narrows but does not eliminate the gap:
   * a peer who never received the share message (now block-gated upstream) has no legitimate
   * way to learn the cid to request it here, but a peer who already knew a cid before being
   * blocked could still request raw bytes over an existing DM session. Fully closing this
   * requires plumbing the requester's peer id through the DataChannel request handling in
   * peer-mesh-service.ts — a larger transport-layer change, tracked as a fast-follow rather
   * than attempted here.
   */
  async readLocalBlock(cid: string): Promise<Uint8Array | null> {
    const cidString = String(cid || '').trim();
    if (!cidString) return null;
    if (this.host) return this.hostBlock(cidString, true).catch(() => null);
    const withheld = this.withheldBytes.get(cidString);
    if (withheld) return withheld;
    const node = await this.ensureNode();
    if (!node.blockstore?.get) return null;
    try {
      const parsed = await this.cidParser(cidString);
      return await normalizeBlockBytes(await node.blockstore.get(parsed));
    } catch {
      return null;
    }
  }

  /** As `readLocalBlock`, for a peer who asks: never a file whose Talk is off. */
  async readOfferedBlock(cid: string): Promise<Uint8Array | null> {
    return this.refused.has(String(cid || '').trim()) ? null : this.readLocalBlock(cid);
  }

  private async hostBlock(cid: string, localOnly: boolean): Promise<Uint8Array | null> {
    const answer = await this.host!({ name: 'content.get', cid, localOnly, timeoutMs: HOST_FETCH_TIMEOUT_MS });
    return typeof answer?.bytes === 'string' ? base64ToBytes(answer.bytes) : null;
  }

  private async localBlock(cid: string): Promise<Uint8Array | null> {
    const node = await this.ensureNode();
    if (!node.blockstore?.get) return null;
    return normalizeBlockBytes(await node.blockstore.get(await this.cidParser(cid)));
  }

  getPublishedAttachmentBytesMetadata(params: {
    talkId: string;
    attachment: unknown;
    bytes: Uint8Array | string;
    senderPair?: GunPair;
    recipientEpub?: string;
    publicOptIn?: boolean;
  }): PublishedAttachmentBytes {
    const attachment = this.normalizeAttachment(params.attachment);
    if (!attachment) {
      throw new Error('publishAttachmentBytes requires a valid attachment descriptor');
    }
    const sourceBytes = typeof params.bytes === 'string'
      ? new TextEncoder().encode(params.bytes)
      : params.bytes;
    const encrypted = attachment.enc === 'sea-pair';
    return {
      cid: '',
      bytes: sourceBytes,
      encrypted,
    };
  }

  /** These are the Talk's files, and they are offered (again, when the Talk was off). */
  pinTalkAttachments(talkId: string, attachments: unknown): IpfsAttachment[] {
    const normalized = this.normalizeIpfsAttachments(attachments);
    if (!talkId || normalized.length === 0) return normalized;
    const before = this.getPinnedTalkAttachments(talkId);
    this.dropDrafts(normalized);
    this.writeRecord(talkId, { talkId, pinnedAt: new Date().toISOString(), attachments: normalized });
    void this.settle([...before, ...normalized].map((attachment) => attachment.cid));
    return normalized;
  }

  getPinnedTalkAttachments(talkId: string): IpfsAttachment[] {
    return this.normalizeIpfsAttachments(this.records()[talkId]?.attachments);
  }

  /**
   * The Talk's files are no longer offered (REQ-IPFS-06): deleted here too, or with `keep` (the
   * Talk is only off) kept for me. A file another Talk or chat of mine still uses stays offered.
   * `attachments`: the Talk's own list, for a Talk with no record here.
   */
  unpinTalkAttachments(talkId: string, options: { keep?: boolean; attachments?: unknown } = {}): Promise<void> {
    const recorded = this.getPinnedTalkAttachments(talkId);
    const attachments = recorded.length ? recorded : this.normalizeIpfsAttachments(options.attachments);
    if (!talkId || attachments.length === 0) return Promise.resolve();
    this.dropDrafts(attachments);
    this.writeRecord(talkId, options.keep ? { talkId, pinnedAt: new Date().toISOString(), attachments, withheld: true } : null);
    return this.settle(attachments.map((attachment) => attachment.cid));
  }

  /** Every change of the content store asked for so far is done (or waits for the node). */
  async settled(): Promise<void> { await this.changes; }

  /** Which Talks and chats of mine use which files (in the device core; in memory without it). */
  private records(): Record<string, PinnedAttachmentRecord> {
    let stored: Record<string, PinnedAttachmentRecord> = {};
    try {
      const raw = typeof localStorage === 'undefined' ? null : settingsStorage.getItem(PINNED_ATTACHMENTS_STORAGE);
      if (raw) stored = JSON.parse(raw) as Record<string, PinnedAttachmentRecord>;
    } catch { /* damaged: what this window knows */ }
    return { ...stored, ...Object.fromEntries(this.pinnedAttachments) };
  }

  /** These files belong to a Talk now: what they were stored under before it had an id is over. */
  private dropDrafts(attachments: IpfsAttachment[]): void {
    for (const [key, record] of Object.entries(this.records())) {
      if (key.startsWith(TALK_DRAFT_FILES_PREFIX)
        && record?.attachments?.some((file) => attachments.some((attachment) => attachment.cid === file.cid))) this.writeRecord(key, null);
    }
  }

  private writeRecord(talkId: string, record: PinnedAttachmentRecord | null): void {
    const records = this.records();
    if (record) { records[talkId] = record; this.pinnedAttachments.set(talkId, record); }
    else { delete records[talkId]; this.pinnedAttachments.delete(talkId); }
    try {
      if (typeof localStorage !== 'undefined') settingsStorage.setItem(PINNED_ATTACHMENTS_STORAGE, JSON.stringify(records));
    } catch { /* best-effort local pin registry */ }
  }

  private change<T>(work: () => Promise<T>): Promise<T> {
    const run = this.changes.catch(() => undefined).then(work);
    this.changes = run.catch(() => undefined);
    return run;
  }

  /** Bring these files, and any left over, to the state the registry gives them. */
  private settle(cids: string[]): Promise<void> {
    for (const cid of cids) this.unsettled.add(cid);
    return this.change(async () => {
      try {
        const left = typeof localStorage === 'undefined' ? null : appStorage.getItem(UNSETTLED_CIDS_STORAGE);
        for (const cid of left ? JSON.parse(left) as string[] : []) this.unsettled.add(String(cid));
      } catch { /* none */ }
      if (this.unsettled.size === 0) return;
      this.saveUnsettled();
      const records = Object.values(this.records());
      for (const cid of [...this.unsettled]) {
        const users = records.filter((record) => record?.attachments?.some((attachment) => attachment.cid === cid));
        const state = users.some((record) => !record.withheld) ? 'offered' : users.length ? 'withheld' : 'gone';
        try {
          if (this.host) await this.host({ name: 'content.set', cids: [cid], state });
          else await this.setInMemory(cid, state);
          this.unsettled.delete(cid);
        } catch { /* the node is away: done when it is back (`useHost`), or with the next change */ }
      }
      this.saveUnsettled();
    });
  }

  private saveUnsettled(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      if (this.unsettled.size) appStorage.setItem(UNSETTLED_CIDS_STORAGE, JSON.stringify([...this.unsettled]));
      else if (appStorage.getItem(UNSETTLED_CIDS_STORAGE) !== null) appStorage.removeItem(UNSETTLED_CIDS_STORAGE);
    } catch { /* kept in memory */ }
  }

  /** The browser's own Helia: a store in memory, so nothing to do before it has started. */
  private async setInMemory(cid: string, state: 'offered' | 'withheld' | 'gone'): Promise<void> {
    const kept = this.withheldBytes.get(cid);
    if (state === 'offered') {
      this.refused.delete(cid);
      if (!kept) return;
      await this.storeRawBytes(kept);
      this.withheldBytes.delete(cid);
      return;
    }
    this.refused.add(cid);
    if (state === 'gone') this.withheldBytes.delete(cid);
    const store = this.node?.blockstore;
    if (!store?.delete) return;
    const parsed = await this.cidParser(cid);
    if (store.has && !(await store.has(parsed))) return;
    if (state === 'withheld') {
      const bytes = await this.localBlock(cid);
      if (bytes) this.withheldBytes.set(cid, bytes);
    }
    // Helia's pin calls do their work as they are read.
    try { for await (const _ of (this.node?.pins?.rm?.(parsed) ?? []) as AsyncIterable<unknown>) { /* unpinned */ } } catch { /* not pinned */ }
    await store.delete(parsed);
  }
}
