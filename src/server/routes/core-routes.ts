/**
 * The device core hosted by the embedded node (OPEN-91 P5): the same `src/core/` handler the web
 * worker runs, over this node's own Gun (radisk on disk), answered on loopback to the app's own
 * WebView. Any other app on the device can reach a loopback port, so a request must carry the
 * shell's per-install secret (`IINPUBLIC_CORE_TOKEN`, or the background agent's on Android, which
 * the shell already passes in); without it the route does not exist (404).
 */
import type { LookingPair } from '../../shared/mailbox-look';
import { pauseGunPeers, resumeGunPeers } from '../../node-app/gun-peer-pause';
import { LOCAL_CARD_PATH } from '../../node-app/nearby-close-people';
import { NativeRadioLink, type RadioReport } from '../../node-app/native-radio-link';
import { PeerHostService } from '../../node-app/peer-host-service';
import { isPeerHostRequest, PEER_HOST_CAPABILITY, NODE_BROADCAST_CAPABILITY, type PeerHostRequest } from '../../peer-host/protocol';
import { ContentNodeService, isContentRequest, type ContentRequest } from '../../node-app/content-node-service';
import fs from 'fs';
import path from 'path';
import type express from 'express';

/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from 'crypto';
import { createHostedCore } from '../../core/host/device-core';
import SEA from 'gun/sea';
import Radisk from 'gun/lib/radisk';
import { radiskJournal } from '../../node-app/radisk-write-journal';
import { BackupError, commitRestore, deviceState, forgetRestore, movedAt, restoredAt, setMoved, stageRestore, writeBackup, type BackupIdentity } from '../../node-app/device-backup';
import { APP_VERSION } from '../../shared/app-version';
import { beginKeptErase, endKeptErase, keptEraseLogs, markKeptErased } from '../../node-app/kept-erase';
import { freeEraseReserve, holdEraseReserve } from '../../node-app/erase-reserve';
import { gunNodeStore } from '../../core/device-graph/node-store';
import { listSouls } from '../../core/gun-soul-list';
import { logPositionPrefix, readLogPositions, writeKeptLogs } from '../../core/device-graph/sync/kept-logs';
import type { CoreRequest } from '../../core/protocol';
import { soulLeavesDevice } from '../../core/sharing-policy';
import { CORE_SETTLE_WAIT_MS, CoreRuntime, type CoreChange } from '../../core/core-runtime';

export function localNodeToken(env: NodeJS.ProcessEnv): string {
  const token = String(env.IINPUBLIC_CORE_TOKEN || env.IINPUBLIC_BACKGROUND_AGENT_TOKEN || '');
  return token.length >= 32 ? token : '';
}

/** Bytes in a folder (the radata store), for the device graph's 1 GB limit. */
async function directoryBytes(dir: string): Promise<number | undefined> {
  try {
    let total = 0;
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += (await directoryBytes(full)) ?? 0;
      else total += (await fs.promises.stat(full)).size;
    }
    return total;
  } catch {
    return undefined;
  }
}

/** Give earlier writes time to enter Radisk's queue before inspecting it. */
const RADISK_FLUSH_WAIT_MS = 1000;

/**
 * Radisk's page queue contains the callbacks it invokes after a batched write reaches storage.
 * A fixed sleep is not a flush: a page may have been queued just before the sleep ended. Observe
 * those acknowledgments, including batches queued while waiting, before clearing the test store.
 * This is a test-reset aid, not a general shutdown or durability guarantee.
 */
export async function waitForRadiskTestBatches(rad: any, timeoutMs = 15_000): Promise<void> {
  if (!rad?.disk) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Radisk test reset timed out waiting for queued writes')), timeoutMs);
  });
  try {
    for (;;) {
      const queues = Object.values(rad.disk).flatMap((page: any) => Array.isArray(page?.Q) ? [page.Q as Array<(error?: unknown) => void>] : []);
      if (!queues.length) return;
      const acknowledgments = queues.map((queue) => new Promise<void>((resolve, reject) => {
        queue.push((error) => error ? reject(new Error(`Radisk test reset write failed: ${String(error)}`)) : resolve());
      }));
      await Promise.race([Promise.all(acknowledgments), timeout]);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A node whose Gun has never stored anything (no radata yet): snapshots are empty until a write. */
function freshDataDir(dataDir: string): boolean {
  // Killed before its first flush: the records are on their way back from the journal.
  if (radiskJournal('radata')?.replayed()) return false;
  try {
    return fs.readdirSync(path.join(dataDir, 'radata')).length === 0;
  } catch {
    return true;
  }
}

/**
 * Forgets the device's own records in this Gun's memory: the graph and each soul's chain, which
 * keeps its last value (`gun._.next[soul]`) and answers reads from it. The clear route empties the
 * graph before the wipe waits for disk batches, and anything written or read back during that wait
 * went into the graph again, so both are swept here.
 */
export function forgetDeviceSouls(gun: any): void {
  for (const map of [gun?._?.graph, gun?._?.next]) {
    if (!map || typeof map !== 'object') continue;
    for (const soul of Object.keys(map)) if (!soulLeavesDevice(soul)) delete map[soul];
  }
}

/** Re-exported for callers that only know the route module (`src/core/core-runtime.ts`). */
export { CORE_SETTLE_WAIT_MS };

type DeviceRequest = CoreRequest | PeerHostRequest | ContentRequest;

/**
 * The node's device core. `wipe` empties it: Settings → Erase this device (`POST /api/core/erase`,
 * from the page's `eraseDeviceStorage`) and the e2e clear-database both use it.
 */
export function registerCoreRoutes(app: express.Application, gun: unknown, token: string, dataDir: string, options: {
  /** Anything else on this node that holds the person's data (the background agent). */
  alsoWipe?: () => Promise<void>;
  /**
   * This node's loopback API: given, the node runs the peer host (mesh, graph links, Nearby) and
   * the GUI is its client (`peer.*` requests, the `peerHost` capability; owner 2026-12-06).
   */
  peerHostApiBase?: string;
  /** The user opened the app. */
  onForeground?: () => void;
} = {}): {
  wipe: () => Promise<void>;
  /** With no window, the node's DM host takes waiting DMs (`PeerHostService.receiveMailbox`). */
  receiveMailbox: () => Promise<{ taken: number; left: number } | null>;
  /** The keys the node holds for this person, for signing in this process only. */
  keysOf: (userId: string) => LookingPair | null;
  /** The same core, for the WebSocket device channel (device-channel.ts). */
  request: (request: DeviceRequest, asker?: { open(): boolean }) => Promise<unknown>;
  subscribe: (listener: (change: CoreChange) => void) => () => void;
  snapshotReset: () => CoreChange;
} {
  const radata = path.join(dataDir, 'radata');
  const makeCore = (freshDevice: boolean) => createHostedCore({
    host: 'app-node', gun, sea: SEA, freshDevice,
    allowTestOverrides: process.env.E2E_GUN_MEMORY_ONLY === '1',
    logTimings: process.env.NODE_ENV !== 'production',
    randomBytes: (length) => new Uint8Array(crypto.randomBytes(length)),
    storageUsage: () => directoryBytes(radata),
    restoredAt: restoredAt(dataDir),
  });
  const runtime = new CoreRuntime(makeCore(freshDataDir(dataDir)));
  // The IPFS content service goes with the peer host: attachments stay available with no window
  // (REQ-MOBILE-BG-02); the page that drives the peer host stores and fetches through it, and the
  // node's DM links serve and keep shared files from it.
  const content = options.peerHostApiBase ? new ContentNodeService({ dataDir }) : null;
  let pausedGunPeers: string[] | null = null;
  let nativeForeground: boolean | undefined;
  // Outlives an erase: the Android service goes on reporting to the same process.
  const radio = process.env.IINPUBLIC_PLATFORM === 'android' ? new NativeRadioLink() : null;
  let wiping: Promise<void> | undefined;
  // The app was stopped while it erased everything but the ID: nobody is met before each log has its place back.
  let puttingBack: Promise<void> | undefined;
  putBackLogs();
  // The device's data is in a backup file, or on its way there: this copy does nothing any more, or the
  // person would be active twice once the file is restored. Kept over a restart (`moved.json`).
  deviceState.stopped = movedAt(dataDir) !== undefined;
  const appVersion = () => String(process.env.IINPUBLIC_APP_VERSION || APP_VERSION);
  // The peer host asks here too: refused only at the door, its waiting `graph.pull` came back each time
  // it was woken, and the core never settled.
  const refuseIfClosed = (): void => {
    if (wiping) throw new Error('device erase in progress');
    if (deviceState.stopped) throw new Error('this device has stopped: its data is in a backup file');
  };
  const makePeerHost = () => options.peerHostApiBase && !deviceState.stopped
    ? new PeerHostService({
      networkInitiallyPaused: pausedGunPeers !== null,
      ...(nativeForeground === undefined ? {} : { nativeForeground }),
      core: async (request, guard) => { refuseIfClosed(); if (puttingBack) await puttingBack; return runtime.request(request, guard); },
      coreChanges: runtime,
      broadcastOn: process.env.IINPUBLIC_PLATFORM === 'android',
      gun, apiBase: options.peerHostApiBase, dataDir,
      mailboxLook: { headers: async () => ({ authorization: `Bearer ${token}` }) },
      ...(radio ? { radio } : {}),
      content: content ? {
        read: async (cid) => {
          const found = await content.get(cid, { localOnly: true });
          return found ? new Uint8Array(Buffer.from(found.bytes, 'base64')) : null;
        },
        store: (cid, bytes) => content.keepReceived(cid, bytes),
        fetch: async (cid) => {
          const found = await content.get(cid, { timeoutMs: 15_000 });
          return found ? new Uint8Array(Buffer.from(found.bytes, 'base64')) : null;
        },
      } : null,
      // The node switch is off and the app left the screen: IPFS and the hub link stop too.
      onNetwork: async (on) => {
        if (!on) {
          pausedGunPeers ??= pauseGunPeers(gun);
          await content?.stop();
          return;
        }
        resumeGunPeers(gun, pausedGunPeers ?? []);
        pausedGunPeers = null;
        content?.startIfPinned();
      },
    })
    : null;
  if (deviceState.stopped) pausedGunPeers = pauseGunPeers(gun);
  else content?.startIfPinned();
  let peerHost = makePeerHost();
  /** A core request, or a peer-host one; the capabilities answer names the peer host when it runs. */
  const request = async (coreRequest: DeviceRequest, asker?: { open(): boolean }): Promise<unknown> => {
    refuseIfClosed();
    if (puttingBack) await puttingBack;
    if (isPeerHostRequest(coreRequest)) {
      if (!peerHost) throw new Error('peer host unavailable');
      if (coreRequest.name === 'peer.nativeForeground') {
        if (typeof coreRequest.foreground !== 'boolean') throw new Error('foreground must be a boolean');
        nativeForeground = coreRequest.foreground;
        peerHost.setNativeForeground(nativeForeground);
        if (nativeForeground) options.onForeground?.();
        return { ok: true };
      }
      return peerHost.handle(coreRequest, asker);
    }
    if (isContentRequest(coreRequest)) {
      if (!content) throw new Error('content service unavailable');
      return content.handle(coreRequest);
    }
    const value = await runtime.request(coreRequest);
    if (peerHost && coreRequest?.name === 'core.capabilities') {
      const answer = value as { protocolVersion: number; features: string[] };
      return { ...answer, features: [...answer.features, PEER_HOST_CAPABILITY, ...(peerHost.ownsBroadcastOn ? [NODE_BROADCAST_CAPABILITY] : [])] };
    }
    return value;
  };
  const authorized = (req: express.Request): boolean => token.length >= 32 && req.get('authorization') === `Bearer ${token}`;

  // Erase this device: the WebView's storage is not where a phone keeps the person's records, the
  // node's disk is. Without this, the next identity on the phone listed the previous person's Talks
  // (phone-path/23, 2026-12-03).
  app.post('/api/core/erase', async (req, res) => {
    if (!authorized(req)) {
      res.status(404).end();
      return;
    }
    try {
      const { keepLogsOf } = (req.body ?? {}) as { keepLogsOf?: unknown };
      await wipe(typeof keepLogsOf === 'string' && keepLogsOf ? keepLogsOf : undefined);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ ok: false, error: (error as Error).message });
    }
  });

  registerBackupRoutes();

  app.post('/api/core', async (req, res) => {
    if (!authorized(req)) {
      res.status(404).end();
      return;
    }
    let open = true;
    res.on('close', () => { open = false; });
    try {
      res.json({ ok: true, value: await request(req.body?.request as DeviceRequest, { open: () => open && !res.writableEnded }) });
    } catch (error) {
      res.status(400).json({ ok: false, error: (error as Error).message });
    }
  });

  // The one thing a phone next to me may ask this node for (NEAR-1): my signed Nearby card, for its own.
  // Without radios (a computer) nobody is next to me, and there is nothing here.
  if (radio) {
    app.post(LOCAL_CARD_PATH, async (req, res) => {
      const answer = await peerHost?.answerCard(req.body, String(req.socket.remoteAddress || '')).catch(() => null);
      if (answer) res.json(answer); else res.status(404).end();
    });
  }

  // The phone's radios: the Android service reports what they hear and takes the node's commands.
  if (radio) {
    app.post('/api/native/radio', async (req, res) => {
      if (!authorized(req)) { res.status(404).end(); return; }
      let open = true;
      res.on('close', () => { open = false; });
      const answer = await radio.report((req.body ?? {}) as RadioReport, { open: () => open && !res.writableEnded });
      if (!res.destroyed) res.json(answer);
    });
  }

  // Talks the node kept for the user while no window was open: Android's watcher posts "a question
  // needs your answer" from this (loopback only; counts, no content). Who matched goes only to the
  // app itself, which holds the node's secret: any app on the phone can reach this address.
  if (peerHost) {
    let questionPollOpen = false;
    app.get('/api/peer/waiting', (req, res) => {
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(req.socket.remoteAddress || ''))) { res.status(403).end(); return; }
      const host = peerHost;
      const snapshot = () => {
        const lastMatch = authorized(req) ? host?.lastMatch() : null;
        return { ...(host?.waiting() ?? { count: 0, latestAt: 0, matches: 0, matchedAt: 0 }), ...(lastMatch ? { lastMatch } : {}) };
      };
      const since = Number(req.query.since);
      const matchedSince = Number(req.query.matchedSince ?? Infinity);
      const waitMs = Math.min(240_000, Math.max(0, Number(req.query.waitMs) || 0));
      if (!host || !waitMs || !authorized(req) || !Number.isSafeInteger(since) || snapshot().latestAt > since || snapshot().matchedAt > matchedSince) {
        res.json(snapshot());
        return;
      }
      if (questionPollOpen) {
        res.status(409).end();
        return;
      }
      questionPollOpen = true;
      let finished = false;
      const cleanup = () => {
        if (finished) return;
        finished = true;
        questionPollOpen = false;
        clearTimeout(timer);
        stop();
      };
      const finish = () => {
        cleanup();
        if (!res.destroyed) res.json(snapshot());
      };
      const stop = host.onWaitingQuestion(finish);
      const timer = setTimeout(finish, waitMs);
      res.once('close', cleanup);
    });
  }

  // OPEN-106 on a phone (adb forward, loopback only, not in production builds): GET the counts of
  // my Talks written into the device graph.
  if (process.env.NODE_ENV !== 'production') {
    const loopback = (req: express.Request) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(req.socket.remoteAddress || ''));
    app.get('/api/debug/device-graph', async (req, res) => {
      if (!loopback(req)) { res.status(403).end(); return; }
      if (wiping) { res.status(503).end(); return; }
      res.json(await runtime.request({ name: 'deviceGraph.status' }));
    });
  }

  return {
    request,
    subscribe: (listener) => runtime.onCoreChange(listener),
    snapshotReset: () => runtime.snapshotReset(),
    wipe,
    receiveMailbox: async () => wiping ? null : (await peerHost?.receiveMailbox()) ?? null,
    keysOf: (userId) => wiping ? null : (peerHost?.keysOf(userId) as LookingPair | null | undefined) ?? null,
  };

  // A retry while erasure is in progress joins the same operation. Never replay a
  // command submitted by the previous window against a newly empty device.
  // `keepLogsOf`: the person's private key, when the ID stays (FEAT-14).
  function wipe(keepLogsOf?: string): Promise<void> {
    wiping ??= Promise.resolve().then(() => erase(keepLogsOf)).finally(() => { wiping = undefined; });
    return wiping;
  }

  /**
   * The backup file (BUG-8, `device-backup.ts`), for the app's own page and shell. Making one stops this
   * device first, so the file holds a state nothing changes any more. It stays stopped until the app
   * starts again, and after `saved` also then, until `resume`. Revived within the same process it
   * looked alive and sent nobody anything (phone-path/39).
   */
  function registerBackupRoutes(): void {
    type Handler = (req: express.Request, res: express.Response) => Promise<void>;
    const own = (handler: Handler) => async (req: express.Request, res: express.Response): Promise<void> => {
      if (!authorized(req)) { res.status(404).end(); return; }
      try { await handler(req, res); } catch (error) {
        console.warn('[backup]', (error as Error)?.message ?? error);
        // Cut off, never ended as if it were whole.
        if (res.headersSent) { res.destroy(); return; }
        const code = error instanceof BackupError ? error.code : (error as NodeJS.ErrnoException)?.code === 'ENOSPC' ? 'full' : 'failed';
        res.status(400).json({ ok: false, code, error: (error as Error)?.message ?? String(error) });
      }
    };
    app.post('/api/device-backup', own(async (req, res) => {
      const { password, identity } = (req.body ?? {}) as { password?: unknown; identity?: BackupIdentity };
      if (typeof password !== 'string' || !password || !identity?.priv || !identity.epriv) throw new Error('password and identity are needed');
      await halt();
      res.setHeader('content-type', 'application/octet-stream');
      await writeBackup({ dataDir, password, identity, app: appVersion(), out: res });
    }));
    app.post('/api/device-backup/saved', own(async (_req, res) => { setMoved(dataDir, Date.now()); res.json({ ok: true }); }));
    app.post('/api/device-backup/resume', own(async (_req, res) => { setMoved(dataDir, null); res.json({ ok: true }); }));
    app.post('/api/device-backup/restore', own(async (req, res) => {
      // An old phone reads a large file for longer than Node gives an ordinary request.
      const server = (req.socket as unknown as { server?: { requestTimeout: number } }).server;
      if (server) server.requestTimeout = 0;
      const password = Buffer.from(String(req.get('x-backup-password') ?? ''), 'base64').toString('utf8');
      res.json({ ok: true, ...await stageRestore({ dataDir, password, source: req, app: appVersion() }) });
    }));
    // The page keeps the identity now. The next start of this node takes the data.
    app.post('/api/device-backup/commit', own(async (_req, res) => { commitRestore(dataDir); res.json({ ok: true }); }));
  }

  /** Everything written so far is on the disk, and nothing writes any more. */
  async function halt(): Promise<void> {
    if (deviceState.stopped) return;
    // First: the background agent takes nothing out of the mailbox any more, it would miss the file.
    deviceState.stopped = true;
    try { await stopCore('backup'); } catch (error) { deviceState.stopped = false; throw error; }
    pausedGunPeers ??= pauseGunPeers(gun);
    peerHost?.retire(true);
    peerHost = null;
    await content?.stop();
    await storageWritten('backup');
  }

  async function stopCore(why: string): Promise<void> {
    runtime.wakePull();
    runtime.quiesce();
    if (!await runtime.settled(CORE_SETTLE_WAIT_MS)) {
      runtime.resume();
      throw new Error(`device ${why} timed out waiting for core requests: ${runtime.pendingNames().join(', ')}`);
    }
    runtime.retire();
  }

  // A function, not a const: an unfinished erase is put back while this module is still being set up.
  function positionStore() { return gunNodeStore(gun, { missWaitMs: 0 }); }
  async function keepLogs(privateKey: string): Promise<void> {
    const { rad } = await storageWritten('erase');
    const souls = await listSouls(gun, logPositionPrefix(), rad, (Radisk as any).Radix);
    beginKeptErase(dataDir, await readLogPositions(positionStore(), souls, privateKey));
  }
  /** Requests wait for it, however slow the storage is: without its place a log would start again at 0. */
  function putBackLogs(): void {
    if (!keptEraseLogs(dataDir)) return;
    puttingBack = (async () => {
      for (;;) {
        try {
          const logs = keptEraseLogs(dataDir);
          if (!logs) return; // everything was erased since
          await writeKeptLogs(positionStore(), logs);
          await storageWritten('erase');
          endKeptErase(dataDir);
          return;
        } catch (error) {
          console.warn('[erase] could not put the logs back yet:', (error as Error)?.message ?? error);
          await new Promise((resolve) => setTimeout(resolve, RADISK_FLUSH_WAIT_MS));
        }
      }
    })().finally(() => { puttingBack = undefined; });
  }

  async function erase(keepLogsOf?: string): Promise<void> {
    // A wiped device has nothing in storage either. Left there, the previous user's device id,
    // chain head and events were read back by the next user's core, whose chain then failed its
    // signature check at seq 0 (phone-path 12 after any spec on the same phone). Three places hold
    // them: Gun's memory, radisk's write queue and parsed-file cache, and this node's radata
    // (under its data dir, which the hub's clear of radata under cwd may not reach).
    // The old core's running requests finish first, or their writes land after the wipe.
    await stopCore('erase');
    try {
      freeEraseReserve(dataDir);
      peerHost?.retire();
      if (keepLogsOf) await keepLogs(keepLogsOf);
      else endKeptErase(dataDir); // what an unfinished one kept goes as well
      await content?.wipe();
      await eraseGraph();
      await options.alsoWipe?.();
      forgetRestore(dataDir, { sameDevice: Boolean(keepLogsOf) });
      if (keepLogsOf) markKeptErased(dataDir);
      if (deviceState.stopped) {
        deviceState.stopped = false;
        resumeGunPeers(gun, pausedGunPeers ?? []);
        pausedGunPeers = null;
      }
    } finally {
      // Also after an error: with some of the store gone, the same ID may not start its logs again.
      putBackLogs();
      await puttingBack;
      holdEraseReserve(dataDir);
      // After a disk error, resnapshot the actual store. Never report a successful
      // erase or assume the directory is empty just because the handler changed.
      peerHost = makePeerHost();
      runtime.replace(makeCore(freshDataDir(dataDir)));
    }
  }

  /** Waits for what Gun still has to give to the disk. Returns Radisk and its journal. */
  async function storageWritten(why: string) {
    // Writes still queued when the files go can recreate them. The embedded node batches for
    // one second by default, and a sleep of that duration alone can end before its latest batch.
    await new Promise((resolve) => setTimeout(resolve, RADISK_FLUSH_WAIT_MS));
    const rad = (Radisk as any).has?.[String((gun as any)?._?.opt?.file ?? 'radata')];
    await waitForRadiskTestBatches(rad);
    // Records Radisk is still looking up the file for are in no batch yet, and a journal left behind
    // would bring the erased ones back at the next start.
    const journal = radiskJournal(String((gun as any)?._?.opt?.file ?? 'radata'));
    if (journal && !await journal.settled(15_000)) throw new Error(`device ${why} timed out waiting for storage`);
    return { rad, journal };
  }

  async function eraseGraph(): Promise<void> {
    forgetDeviceSouls(gun);
    const { rad, journal } = await storageWritten('erase');
    await journal?.wipe();
    if (fs.existsSync(dataDir)) {
      fs.rmSync(radata, { recursive: true, force: true });
      fs.mkdirSync(radata, { recursive: true });
    }
    if (rad) rad.disk = {};
    forgetDeviceSouls(gun);
  }
}
