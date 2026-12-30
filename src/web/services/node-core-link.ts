/**
 * The device core hosted by the app's own embedded node (OPEN-91 P5), reached over loopback from
 * the WebView with the shell's per-install secret. Used whenever the shell provides that secret and
 * the server accepts it; browser sessions use the web worker's core.
 *
 * The secret comes only from the shell — Android's `IinPublicBackground.localNodeToken()`, the
 * desktop preload's `iinpublicNative.localNodeToken()`, or the iOS WebKit message handler.
 * The page served over HTTP carries no secret. `__IINPUBLIC_LOCAL_NODE_TOKEN__` is for e2e harnesses.
 */
import { nativeDeviceSessionGuard, retireNativeDeviceSession } from '../../shared/native-device-session';
import { CORE_COLLECTIONS } from '../../core/collections';
import { isSerialCoreRequest, SERIAL_CORE_REQUEST_TIMEOUT_MS, type CoreRequest } from '../../core/protocol';
import { DeviceChannel, DeviceChannelUnavailable, coreLane } from './device-channel';
import type { CoreChangeSource } from '../../core/core-runtime';

export type CoreRequester = (request: CoreRequest) => Promise<any>;

async function shellToken(): Promise<string | null> {
  const page = (typeof window === 'undefined' ? {} : window) as any;
  const candidates = [
    () => page.__IINPUBLIC_LOCAL_NODE_TOKEN__,
    () => page.IinPublicBackground?.localNodeToken?.(),
    () => page.iinpublicNative?.localNodeToken?.(),
    () => page.webkit?.messageHandlers?.iinpublicLocalNode?.postMessage('token'),
  ];
  for (const read of candidates) {
    try {
      const token = await read();
      if (typeof token === 'string' && token.length >= 32) return token;
    } catch {
      // This shell does not offer it.
    }
  }
  return null;
}

export type NativeNode = {
  token: string;
  baseUrl: string;
  core: CoreRequester;
  channel: DeviceChannel | null;
  changes: CoreChangeSource | null;
};

/** How long the page waits for the device channel at start-up before using HTTP alone. */
const CHANNEL_CONNECT_MS = 4_000;

function httpCoreRequester(baseUrl: string, token: string): CoreRequester {
  return async (body) => {
    const response = await fetch(`${baseUrl}/api/core`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ request: body }),
    });
    const answer = await response.json().catch(() => null) as { ok?: boolean; value?: unknown; error?: string } | null;
    if (!response.ok || !answer?.ok) throw new Error(answer?.error || `device core answered ${response.status}`);
    return answer.value;
  };
}

/**
 * Core requests over the device channel (one WebSocket, lanes), or over HTTP while it is down.
 * `collection.upsert`s to one collection made in the same moment go as one request.
 */
export function channelCoreRequester(channel: DeviceChannel | null, http: CoreRequester): CoreRequester {
  const checkSession = nativeDeviceSessionGuard();
  const send: CoreRequester = async (body) => {
    checkSession();
    if (!channel?.isReady) return http(body);
    const timeoutMs = isSerialCoreRequest(body as CoreRequest) ? SERIAL_CORE_REQUEST_TIMEOUT_MS : undefined;
    return channel.request('core', body, coreLane(body), timeoutMs).catch((error) => {
      if (error instanceof DeviceChannelUnavailable) {
        checkSession();
        return http(body);
      }
      throw error;
    });
  };
  return coalesceCollectionUpserts(send);
}

type UpsertBatch = { entries: Record<string, unknown>; waiters: Array<{ keys: string[]; resolve: (value: any) => void; reject: (error: unknown) => void }> };

/**
 * Merges `collection.upsert` requests to the same collection made before the next macrotask into
 * one request (later entries win, as they would applied in order). Each caller gets `{ written }`
 * for its own keys. Any other request first sends what is waiting, so it never overtakes a write
 * made before it.
 */
export function coalesceCollectionUpserts(send: CoreRequester): CoreRequester {
  const batches = new Map<string, UpsertBatch>();
  const flush = (collection: string) => {
    const batch = batches.get(collection);
    batches.delete(collection);
    if (!batch) return;
    send({ name: 'collection.upsert', collection, entries: batch.entries })
      .then(() => { for (const waiter of batch.waiters) waiter.resolve({ written: waiter.keys.length }); })
      .catch((error) => { for (const waiter of batch.waiters) waiter.reject(error); });
  };
  return (request) => {
    if (request.name !== 'collection.upsert') {
      for (const collection of [...batches.keys()]) flush(collection);
      return send(request);
    }
    const { collection, entries } = request;
    let batch = batches.get(collection);
    if (!batch) {
      batch = { entries: {}, waiters: [] };
      batches.set(collection, batch);
      setTimeout(() => flush(collection), 0);
    }
    Object.assign(batch.entries, entries);
    const keys = Object.keys(entries ?? {});
    return new Promise((resolve, reject) => batch!.waiters.push({ keys, resolve, reject }));
  };
}

/** One question to the node may take this long before it is asked again. */
const PROBE_TIMEOUT_MS = 20_000;
const PROBE_RETRY_MS = 500;
/**
 * No answer by now: ask once more on another connection, the first reply counts. On an old WebView
 * (Android 7, Chrome 101) the first question often sat on a dead connection until the node closed
 * it, 5 s at every start, while one asked beside it was answered in 0.2 s (2026-12-24).
 */
const PROBE_AGAIN_MS = 700;
const PROBES_AT_ONCE = 3;

/**
 * Whether this server is the app's node. The shell gave a secret, so there should be one: it is
 * waited for as long as it takes, and only a server that refuses (wrong secret, no core) is "no".
 * A slow start was once taken for "no node", and the app opened on an empty store in the WebView
 * with all the person's data out of sight (M10, 2026-12-22). The question reads no storage.
 */
async function nodeAnswers(baseUrl: string, token: string, retryMs: number): Promise<boolean> {
  let answered = false;
  /** What this one question brought: a yes, a no, or why there is neither. */
  const ask = async (): Promise<boolean | string> => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
    try {
      const response = await fetch(`${baseUrl}/api/core`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ request: { name: 'core.capabilities' } }),
        signal: abort.signal,
      });
      if ([401, 403, 404, 405].includes(response.status)) return false;
      const answer = await response.json().catch(() => null) as { ok?: unknown } | null;
      if (typeof answer?.ok === 'boolean') return true;
      return `answered ${response.status}`;
    } catch (error) {
      return String((error as Error)?.message || error);
    } finally {
      clearTimeout(timer);
    }
  };
  return new Promise((resolve) => {
    let tries = 0;
    let open = 0;
    const next = (): void => {
      if (answered) return;
      tries += 1;
      open += 1;
      let replaced = false;
      // Asked again beside the first when that one is slow; not more than a few at once.
      const slow = setInterval(() => {
        if (answered) clearInterval(slow);
        else if (open < PROBES_AT_ONCE) { clearInterval(slow); replaced = true; next(); }
      }, PROBE_AGAIN_MS);
      void ask().then((result) => {
        open -= 1;
        clearInterval(slow);
        if (answered) return;
        if (typeof result === 'boolean') {
          answered = true;
          resolve(result);
          return;
        }
        if (tries % 10 === 1) console.warn(`[core] waiting for the app's node (try ${tries}): ${result}`);
        if (!replaced || open === 0) setTimeout(next, retryMs);
      });
    };
    next();
  });
}

/** This app's embedded node, or null when this device has none (no secret, or it is refused). */
export async function resolveNativeNode(
  baseUrl = typeof window === 'undefined' ? '' : window.location.origin,
  options: { retryMs?: number; channel?: boolean } = {},
): Promise<NativeNode | null> {
  const token = await shellToken();
  if (!token) return null;
  // One WebSocket for everything the page asks its node (the WebView allows 6 HTTP connections to
  // it, and a busy exchange queued 179 requests behind them). An older node has no channel: HTTP.
  let channel: DeviceChannel | null = options.channel === false || typeof WebSocket === 'undefined' ? null : new DeviceChannel({ baseUrl, token });
  let refused = false;
  let opening = channel?.connect().then(() => true, () => { refused = true; return false; });
  if (!(await nodeAnswers(baseUrl, token, options.retryMs ?? PROBE_RETRY_MS))) {
    channel?.close();
    return null;
  }
  if (channel && refused) {
    // The page opened before its node (Android serves it from the app package): ask again.
    channel.close();
    channel = new DeviceChannel({ baseUrl, token });
    opening = channel.connect().then(() => true, () => false);
  }
  if (channel) {
    // Counted from the node's first answer: before that it was not up to open anything.
    const opened = await Promise.race([
      opening,
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), CHANNEL_CONNECT_MS)),
    ]);
    if (!opened) {
      channel.close();
      channel = null;
    }
  }
  const core = channelCoreRequester(channel, httpCoreRequester(baseUrl, token));
  return { token, baseUrl, core, channel, changes: channel };
}

/**
 * Settings → Erase this device on a phone or desktop app: the person's records live in the embedded
 * node's store, which clearing the page's storage does not reach. Resolves false when this device
 * has no node (a browser); throws when the node does not confirm, so the erase fails rather than
 * reloading onto the previous person's data.
 */
export async function eraseNodeCore(baseUrl = typeof window === 'undefined' ? '' : window.location.origin): Promise<boolean> {
  const token = await shellToken();
  if (!token) return false;
  // A failed erase can already have changed the store. Only a fresh boot
  // may resume ordinary requests. The erase endpoint itself stays retryable.
  retireNativeDeviceSession();
  const response = await fetch(`${baseUrl}/api/core/erase`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  const answer = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!response.ok || !answer?.ok) throw new Error(answer?.error || `the device core did not erase (${response.status})`);
  return true;
}

/** Another request to the app's own node, with the shell's secret; null when this device has none. */
export async function nodeRequest(path: string, init: RequestInit = {}): Promise<Response | null> {
  const token = await shellToken();
  if (!token) return null;
  return fetch(`${window.location.origin}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` } });
}

/** A requester for the node's core, or null when this device has none. */
export async function nodeCoreRequester(baseUrl?: string): Promise<CoreRequester | null> {
  return (await resolveNativeNode(baseUrl))?.core ?? null;
}

/** Copied out of the WebView (collections, then private records): its worker is no longer needed. */
export const MIGRATION_MARKS = { collections: 'core.migratedFromWorker', privates: 'core.privateMigrated' } as const;

const MIGRATED_KEY = 'core.migratedFromWorker';
const BATCH = 100;

/**
 * The first time a device's core moves from its WebView worker to its node, everything the worker
 * held is copied over once (records the node already has are kept: it is the newer host).
 */
export async function migrateWorkerCoreToNode(worker: CoreRequester, node: CoreRequester): Promise<{ migrated: boolean; records: number }> {
  const marks = await node({ name: 'collection.snapshot', collection: 'appData' }) as Record<string, unknown>;
  if (marks[MIGRATED_KEY]) return { migrated: false, records: 0 };
  let records = 0;
  for (const collection of CORE_COLLECTIONS) {
    const [fromWorker, onNode] = await Promise.all([
      worker({ name: 'collection.snapshot', collection }) as Promise<Record<string, unknown>>,
      node({ name: 'collection.snapshot', collection }) as Promise<Record<string, unknown>>,
    ]);
    const missing = Object.entries(fromWorker).filter(([key]) => !(key in onNode));
    for (let i = 0; i < missing.length; i += BATCH) {
      await node({ name: 'collection.upsert', collection, entries: Object.fromEntries(missing.slice(i, i + BATCH)) });
    }
    records += missing.length;
  }
  const [workerExchanges, nodeExchanges] = await Promise.all([
    worker({ name: 'exchanges.snapshot' }) as Promise<Array<{ peerId: string; talkId: string; direction?: string }>>,
    node({ name: 'exchanges.snapshot' }) as Promise<Array<{ peerId: string; talkId: string; direction?: string }>>,
  ]);
  const key = (r: { peerId: string; talkId: string; direction?: string }) => `${r.peerId}::${r.talkId}::${r.direction || 'sent'}`;
  const have = new Set(nodeExchanges.map(key));
  const missingExchanges = workerExchanges.filter((record) => !have.has(key(record)));
  for (let i = 0; i < missingExchanges.length; i += BATCH) {
    await node({ name: 'exchanges.upsert', records: missingExchanges.slice(i, i + BATCH) as never });
  }
  records += missingExchanges.length;
  await node({ name: 'collection.upsert', collection: 'appData', entries: { [MIGRATED_KEY]: new Date().toISOString() } });
  return { migrated: true, records };
}
