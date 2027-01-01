import express from 'express';
import fs from 'fs';
import path from 'path';
import { registerDownloadRoutes, type HubDownloads } from '../routes/downloads-routes';
import type { Server as HttpServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import Gun from 'gun';
import { installSharingPolicy } from '../../core/sharing-policy';
import { logger } from '../logger';
import { requestLogger } from '../middleware/request-logger';
import { createE2eLatencyMiddleware, resolveE2eLatencyConfig } from '../middleware/e2e-latency';
import { isLoopbackEmbeddedNode, isPlaintextHttpAllowed } from '../tls-mode';
import { resolveP2PRuntimeFlags } from '../../shared/p2p-runtime';
import { resolveEmbeddedNodeConfig } from '../../shared/embedded-node-config';
import { CONFIG } from '../../shared/config';
import { installUserKeyGuard, type SignedRecordTaker } from '../services/user-key-guard';
import type { UserKeyRegistry } from '../services/user-key-registry';
import { installTransientSignalStoreFilter } from '../services/transient-signal-store-filter';
import { installGunWireCounter, installLogTail, requestCounter } from '../services/runtime-profiler';
import { stopRelayingSignalReads } from '../services/hub-signal-routing';
import { routeWritesToAskers } from '../services/hub-write-routing';
import { installRadiskWriteJournal } from '../../node-app/radisk-write-journal';
import { startSignalSweep } from '../../shared/gun-signal-sweep';
import { startColdRecordSweep } from '../services/gun-cold-record-sweep';
import { installGunConsoleGuard } from './gun-console-guard';
import { installGunListenerRelease } from '../../shared/gun-listener-release';
import { HUB_TIME_HEADER, hubTime } from '../../shared/hub-time';
import { packedStaticFiles } from '../middleware/packed-static-files';

/** Origin the browser's MapLibre client fetches style/tile data from (chatroom map view).
 * Must be CSP connect-src allowed or the map fails with "could not be loaded" despite a
 * healthy connection. Falls back to no extra origin if CHATROOM_MAP_STYLE_URL is malformed. */
function chatroomMapStyleOrigin(): string | undefined {
  try {
    return new URL(CONFIG.CHATROOM_MAP_STYLE_URL).origin;
  } catch {
    return undefined;
  }
}

export function buildAllowedOrigin(): Array<string | RegExp> | RegExp {
  if (isLoopbackEmbeddedNode(process.env)) {
    return /^http:\/\/(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])(:\d+)?$/;
  }
  if (process.env.NODE_ENV !== 'production') {
    return isPlaintextHttpAllowed(process.env)
      ? /^http:\/\/[^/]+(:\d+)?$/
      : /^https:\/\/[^/]+(:\d+)?$/;
  }

  const configuredOrigins = (process.env.IINPUBLIC_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (configuredOrigins.length > 0) return configuredOrigins;

  return [
    /^https:\/\/(?:www\.)?iinpublic\.com$/,
    // Keep the first Render deployment testable before the custom-domain cutover.
    'https://iinpublic-network.onrender.com',
  ];
}

export function createSocketServer(server: HttpServer): SocketIOServer {
  return new SocketIOServer(server, {
    cors: {
      // In dev/e2e we may run multiple webpack dev servers on adjacent ports.
      origin: buildAllowedOrigin(),
      methods: ['GET', 'POST'],
    },
  });
}

export function configureHttpMiddleware(app: express.Application, hubDownloads?: HubDownloads): void {
  const hostedHttps =
    process.env.NODE_ENV === 'production' &&
    process.env.IINPUBLIC_TLS_TERMINATED_BY_PROXY === '1';
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          // OPEN-30: dropped 'unsafe-eval'. Verified against the current production
          // dependency set (webpack devtool is 'source-map', never 'eval-source-map'; the
          // built bundle's only `new Function(...)` call is webpack's own benign
          // `__webpack_require__.g` global-object shim, which already falls back to `window`
          // if the CSP blocks it; MapLibre GL JS compiles style expressions to a safe
          // interpreter, not `eval`) and confirmed live: the embedded-node server booted with
          // this directive, the app loaded, the chatroom map view rendered (MapLibre worker +
          // WebGL init included), and no CSP-violation console errors appeared. Re-verify
          // this comment's claims before reintroducing 'unsafe-eval' for a new dependency.
          // 'wasm-unsafe-eval' lets the map's RTL text plugin (Arabic shaping, bidi) compile
          // its WebAssembly; it does not allow JavaScript eval.
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: [
            "'self'",
            'ws:',
            'wss:',
            ...(chatroomMapStyleOrigin() ? [chatroomMapStyleOrigin() as string] : []),
          ],
          workerSrc: ["'self'", 'blob:'],
          // Helmet's CSP defaults (merged in unless overridden per-key) include
          // upgrade-insecure-requests, which silently forces every subresource fetch —
          // bundle.js included — onto https:// even when the page itself loaded over
          // plain http. This relay runs plain HTTP in most dev/LAN-test sessions
          // (TLS_DISABLE), so that directive breaks the app load entirely (WebKit/Safari
          // enforces it strictly per-resource: the page shell loads, bundle.js's upgraded
          // https request then fails TLS against an http-only server, and the app hangs
          // at "Connecting..." forever with no visible network error). null opts the
          // directive out of the merged default set.
          upgradeInsecureRequests: hostedHttps ? [] : null,
        },
      },
      // This relay toggles between plain HTTP and self-signed HTTPS across dev/LAN-test
      // sessions (TLS_DISABLE). Helmet's default Strict-Transport-Security header poisons
      // any browser that ever saw it over a genuine HTTPS response into force-upgrading
      // every future request to this host to HTTPS for months (default max-age 180 days)
      // — including subresource fetches — which then silently fails once the relay drops
      // back to plain HTTP (WebKit/Safari enforces this per-resource, breaking bundle.js
      // with no visible error beyond a stuck "Connecting..." screen). Never send it here.
      hsts: hostedHttps
        ? { maxAge: 31_536_000, includeSubDomains: true, preload: false }
        : false,
    }),
  );

  app.use(
    cors({
      // Parallel e2e workers use adjacent localhost ports.
      origin: buildAllowedOrigin(),
      credentials: true,
      exposedHeaders: [HUB_TIME_HEADER],
    }),
  );
  app.use('/api', (_req, res, next) => { res.setHeader(HUB_TIME_HEADER, String(hubTime())); next(); });

  // OPEN-73: per-route request counts for /api/debug/runtime-window (not in production).
  if (process.env.NODE_ENV !== 'production') app.use(requestCounter);
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(requestLogger);
  const e2eLatency = resolveE2eLatencyConfig(process.env);
  if (e2eLatency) {
    logger.warn({ delayMs: e2eLatency.delayMs, paths: String(e2eLatency.pathPattern) }, 'E2E API latency enabled');
    app.use(createE2eLatencyMiddleware(e2eLatency));
  }

  // S3 embedded-node: serve the prebuilt web SPA so the WebView/renderer can
  // reuse 100% of the browser UI from this local node (loopback origin).
  const embedded = resolveEmbeddedNodeConfig(process.env);

  // §19.2: www.iinpublic.com is a relay-only hub that also serves the static SPA
  // bundle — a plain browser tab is a first-class client, not just an app-download
  // landing page. Embedded shells (Electron/mobile) use their own configured
  // webRoot; the plain (non-embedded) relay/hub falls back to the standard
  // production build output, dist/web, when present (a bare `npm run dev` server
  // with no `build:web` run yet has no dist/web — falls through to public/ below,
  // same as before this route existed).
  const webRoot = embedded.enabled
    ? path.resolve(embedded.webRoot)
    : path.resolve(process.cwd(), 'dist', 'web');
  const servingSpa = fs.existsSync(path.join(webRoot, 'index.html'));
  if (servingSpa) {
    if (!embedded.enabled) app.use(packedStaticFiles(webRoot));
    app.use(staticFiles(webRoot));
    app.get('/', (_req, res) => res.sendFile(path.join(webRoot, 'index.html')));
    logger.info(
      { webRoot, embedded: embedded.enabled },
      embedded.enabled ? 'S3 embedded-node: serving web SPA from local node' : 'Relay hub: serving web SPA at /',
    );
    warnIfBuildIdsDrifted(webRoot);
  }

  // Register downloads before the broad static mount so stale installers cannot
  // be fetched directly by an old bookmarked URL. IINPUBLIC_DOWNLOADS_DIR lets E2E point this
  // at an empty directory instead of the real public/downloads/, which a dev machine may have
  // populated with real release artifacts mid-deploy (those must never leak into test assertions
  // that expect a deterministic "nothing published" manifest).
  registerDownloadRoutes(app, process.env.IINPUBLIC_DOWNLOADS_DIR || undefined, hubDownloads);
  app.use(staticFiles('public'));

  // The core worker (/core-worker.js) imports Gun directly. Mount only that dependency instead of the
  // repository root: express.static('.') would otherwise publish source files,
  // package metadata, logs, and other deployment internals.
  const gunRoot = process.env.IINPUBLIC_NODE_MODULES_ROOT
    ? path.resolve(process.env.IINPUBLIC_NODE_MODULES_ROOT, 'gun')
    : path.resolve(process.cwd(), 'node_modules', 'gun');
  if (fs.existsSync(gunRoot)) {
    app.use('/node_modules/gun', express.static(gunRoot));
  } else {
    logger.warn({ gunRoot }, 'Gun browser assets are missing; /core-worker.js cannot initialize');
  }
  app.use((Gun as any).serve);

  if (embedded.enabled) {
    const publicRoot = process.env.IINPUBLIC_PUBLIC_ROOT
      ? path.resolve(process.env.IINPUBLIC_PUBLIC_ROOT)
      : path.resolve(webRoot, '..', '..', 'public');
    if (fs.existsSync(publicRoot)) {
      app.use(staticFiles(publicRoot));
      logger.info({ publicRoot }, 'S3 embedded-node: serving public assets from local node');
    } else {
      logger.warn({ publicRoot }, 'S3 embedded-node: public asset root missing');
    }
  }
}

/**
 * Desktop autoupdate must ship dist/web and dist/server as one atomic unit
 * (see scripts/stamp-build-id.js). electron-builder packaging already makes
 * that true in the normal case, but this is the runtime safety net: if the
 * two build outputs ever disagree (partial copy, broken release artifact,
 * manual tinkering with an install dir), surface it loudly instead of
 * silently serving a UI that may not match this node's API/Gun-graph shape.
 * Intentionally non-fatal — a stale/missing stamp should not block the node
 * from starting, since older builds predate this check entirely.
 */
export function warnIfBuildIdsDrifted(webRoot: string): void {
  type BuildStamp = { buildId?: string; builtAt?: string };
  const readStamp = (p: string): BuildStamp | null => {
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
      return null;
    }
  };
  const webStamp = readStamp(path.join(webRoot, 'build-id.json'));
  // This file (compiled) lives at dist/server/server/bootstrap/http-bootstrap.js;
  // its build-id.json sibling is written to dist/server/server/build-id.json.
  const serverStamp = readStamp(path.join(__dirname, '..', 'build-id.json'));

  if (!webStamp || !serverStamp) {
    logger.warn(
      { hasWebStamp: !!webStamp, hasServerStamp: !!serverStamp },
      'S3 embedded-node: build-id stamp missing on one or both sides — cannot verify dist/web and dist/server were built together (run scripts/stamp-build-id.js, or rebuild with a version that includes it)',
    );
    return;
  }
  if (webStamp.buildId !== serverStamp.buildId) {
    logger.error(
      { webBuildId: webStamp.buildId, serverBuildId: serverStamp.buildId, webBuiltAt: webStamp.builtAt, serverBuiltAt: serverStamp.builtAt },
      'S3 embedded-node: dist/web and dist/server build-ids DO NOT MATCH — this install is serving a UI build that was not packaged with this node build. An autoupdate or release artifact may be corrupted/partial.',
    );
  } else {
    logger.info({ buildId: webStamp.buildId }, 'S3 embedded-node: dist/web and dist/server build-ids match');
  }
}

/** How long an embedded node's Radisk gathers writes before a flush (IINPUBLIC_RADISK_FLUSH_MS overrides 1 s). */
export function radiskFlushMs(env: NodeJS.ProcessEnv): number {
  const fromEnv = Number(env.IINPUBLIC_RADISK_FLUSH_MS);
  return Number.isFinite(fromEnv) && fromEnv >= 50 && fromEnv <= 10_000 ? Math.floor(fromEnv) : 1_000;
}

/**
 * The largest file an embedded node's Radisk keeps (IINPUBLIC_RADISK_CHUNK_BYTES overrides 256 KB;
 * Radisk's own default is 1 MB). Each flush parses and rewrites every file it touches whole, so a
 * busy phone with ~1 MB files spent seconds per flush and its reads and writes timed out (four
 * phones, starter tags, 1.0.336: writes averaged 3–6 s, stalls of ~30 s). Larger files split
 * themselves on their next write.
 */
export function radiskChunkBytes(env: NodeJS.ProcessEnv): number {
  const fromEnv = Number(env.IINPUBLIC_RADISK_CHUNK_BYTES);
  return Number.isFinite(fromEnv) && fromEnv >= 16 * 1024 && fromEnv <= 10 * 1024 * 1024 ? Math.floor(fromEnv) : 256 * 1024;
}

/**
 * P2P-Z: Warn at startup if a stale radata/ directory exists while the server
 * is configured as a relay-only hub (no application-layer persistence).
 * The directory is harmless but indicates a misconfigured deployment.
 */
export function warnIfStaleRadataExists(cwd = process.cwd()): void {
  const radataPath = path.join(cwd, 'radata');
  try {
    const stat = fs.statSync(radataPath);
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(radataPath);
      logger.warn(
        { radataPath, fileCount: entries.length },
        'P2P-Z: relay-only hub has a stale radata/ directory — remove it from the container image to keep the hub stateless',
      );
    }
  } catch {
    // radata/ does not exist — expected in relay-only mode
  }
}

/**
 * Decide which upstream Gun peers an embedded local node should dial.
 *
 * Pulled out of `attachGun` so the decision is unit-testable without
 * constructing a real Gun instance (Gun() has heavy module-level/global side
 * effects — timers, websocket setup — that are awkward and flaky to exercise
 * directly in Jest; see src/test/unit/embedded-node-hub-dial.test.ts).
 *
 * BUG FIX (S3 embedded-node): this used to be gated on a generic
 * `isolatedGun` flag that also folded in `ephemeralStarServer`
 * (`resolveP2PRuntimeFlags().starServerPersistence === 'ephemeral'`, which is
 * hardcoded `true` for every boot since mesh talk delivery shipped — see
 * p2p-runtime.ts). That made `isolatedGun` unconditionally true, so embedded
 * nodes never actually dialed the hub at all, despite logging "embedded local
 * node" and the configured hub URL. The only flags that should suppress an
 * embedded node's hub dial are the EXPLICIT test/dev isolation switches
 * (E2E_GUN_MEMORY_ONLY, DEV_GUN_FRESH) — they exist so local dev/e2e runs
 * don't accidentally dial a real hub — not the always-on mesh-delivery flag.
 */
export function resolveUpstreamHubPeers(
  embedded: Pick<ReturnType<typeof resolveEmbeddedNodeConfig>, 'enabled' | 'hubGunPeers' | 'hubRelayMode'>,
  isolation: { e2eMemoryOnly: boolean; devGunFresh: boolean },
): string[] {
  const skipEmbeddedHubDial = isolation.e2eMemoryOnly || isolation.devGunFresh;
  if (!embedded.enabled || skipEmbeddedHubDial) return [];
  if (embedded.hubRelayMode === 'explicit-http') return [];
  return embedded.hubGunPeers;
}

let gunConsoleGuarded = false;

export function attachGun(server: HttpServer, userKeys: UserKeyRegistry, takeRecord?: SignedRecordTaker): any {
  // Gun's "chain not yet supported" warning dumps the whole graph per call (gun-console-guard.ts).
  if (!gunConsoleGuarded) {
    installGunConsoleGuard();
    gunConsoleGuarded = true;
  }
  const e2eMemoryOnly =
    process.env.E2E_GUN_MEMORY_ONLY === '1' || process.env.E2E_GUN_MEMORY_ONLY === 'true';
  const devGunFresh = process.env.DEV_GUN_FRESH === '1';
  const p2pFlags = resolveP2PRuntimeFlags(process.env);
  const ephemeralStarServer = p2pFlags.starServerPersistence === 'ephemeral';
  const isolatedGun = e2eMemoryOnly || devGunFresh || ephemeralStarServer || p2pFlags.relayOnlyHub;

  // P2P-Z: warn about stale radata/ when running as relay-only hub
  if (p2pFlags.relayOnlyHub) {
    warnIfStaleRadataExists();
  }

  // S3 embedded-node mode: the native shells (Electron / nodejs-mobile) run
  // this same server as a *local* Gun peer that dials the public hub upstream
  // for discovery/signaling only, while persisting app data on-device.
  const embedded = resolveEmbeddedNodeConfig(process.env);
  const upstreamHubPeers = resolveUpstreamHubPeers(embedded, { e2eMemoryOnly, devGunFresh });

  // Embedded nodes persist on-device: keep WebRTC signaling frames out of Radisk and bounded in RAM
  // (they re-hydrated into V8 until phones crashed out of memory — transient-signal-store-filter.ts).
  if (embedded.enabled) installTransientSignalStoreFilter(Gun as unknown as Parameters<typeof installTransientSignalStoreFilter>[0]);
  // The node hosts the device core (OPEN-91 P5): its private namespaces never reach the hub it
  // dials, nor the WebView's Gun — the same filter the page's Gun runs (src/core/sharing-policy.ts).
  if (embedded.enabled) installSharingPolicy(Gun);

  // OPEN-73: count Gun wire traffic by record shape for /api/debug/runtime-window (debug builds).
  if (process.env.NODE_ENV !== 'production') {
    installGunWireCounter(Gun as unknown as Parameters<typeof installGunWireCounter>[0]);
    installLogTail();
  }
  installGunListenerRelease(Gun);
  installUserKeyGuard(Gun, userKeys, takeRecord);
  // A write counts as saved once it is in a small append-only file, before Radisk's own flush: a
  // phone killed in between loses nothing (D10). IINPUBLIC_RADISK_JOURNAL=0 turns it off.
  if (embedded.enabled && process.env.IINPUBLIC_RADISK_JOURNAL !== '0') {
    installRadiskWriteJournal(Gun, (message) => logger.info(message));
  }
  const gun = Gun({
    web: server,
    localStorage: false,
    ...(process.env.E2E_GUN_MEMORY_ONLY === '1' ? { stats: false } : {}),
    ...(embedded.enabled ? { sharingRelayPeers: upstreamHubPeers } : {}),
    // Embedded nodes always persist on-device (Gun-on-device is source of truth).
    radisk: embedded.enabled ? true : !isolatedGun,
    // Radisk writes whole files on each flush (parse + stringify): flushing once a second instead of
    // every 250 ms puts 4× the writes in each, for the same per-file cost (five-phone starter tags,
    // 2026-11-21: flushes were ~30 % of a C10's CPU). The device graph's reads are answered from
    // RAM meanwhile (`cacheInRam`, core-routes.ts).
    ...(embedded.enabled ? { until: radiskFlushMs(process.env), chunk: radiskChunkBytes(process.env) } : {}),
    // IINPUBLIC_HUB_AXE=1 turns Gun AXE (subscription-based routing) ON for a relay-only/isolated hub, so a
    // write is forwarded only to peers that asked for it instead of flooding every connected client.
    // Off by default (unchanged behaviour); used by scripts/load-test-room-heartbeat.mjs --axe.
    ...(isolatedGun ? { peers: [], axe: process.env.IINPUBLIC_HUB_AXE === '1', multicast: false } : {}),
    ...(upstreamHubPeers.length > 0
      ? { peers: upstreamHubPeers, axe: false, multicast: false }
      : {}),
  });
  // Expired WebRTC signaling frames leave Gun's memory (they piled up for good: OOM on phones).
  startSignalSweep(gun, (message) => logger.info(message));
  // A hub answers signalling reads from its own memory and never asks every phone for them (OPEN-124).
  if (!embedded.enabled) stopRelayingSignalReads(gun);
  // And it passes on only what somebody asked for (hub-write-routing.ts).
  if (!embedded.enabled && process.env.IINPUBLIC_HUB_FLOOD !== '1') routeWritesToAskers(gun);
  // On-device nodes: write-once device-graph events stay on disk but leave Gun's memory once cold
  // (encounters every 15 min with each nearby person grew the heap all night — OPEN-125).
  if (embedded.enabled) startColdRecordSweep(gun, (message) => logger.info(message));
  logger.info(
    {
      radisk: embedded.enabled ? true : !isolatedGun,
      devGunFresh,
      starServerPersistence: p2pFlags.starServerPersistence,
      relayOnlyHub: p2pFlags.relayOnlyHub,
      p2pNodeEnabled: p2pFlags.p2pNodeEnabled,
      embeddedNode: embedded.enabled,
      embeddedPlatform: embedded.enabled ? embedded.platform : undefined,
      upstreamHubPeers: upstreamHubPeers.length > 0 ? upstreamHubPeers : undefined,
    },
    embedded.enabled ? '🔫 Gun.js attached (embedded local node)' : '🔫 Gun.js attached to HTTP(S) server',
  );
  if (devGunFresh) {
    configureDevFreshGunIsolation(gun);
  }
  return gun;
}

function countActiveUsersInChatroom(gun: any, chatroomId: string, observeMs = 700): Promise<number> {
  return new Promise((resolve) => {
    const active = new Set<string>();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        off.off();
      } catch {
        /* Gun peer */
      }
      resolve(active.size);
    };
    const off = gun
      .get('chatrooms')
      .get(chatroomId)
      .get('users')
      .map()
      .on((memberData: any, userId: string) => {
        if (!userId || userId.startsWith('_')) return;
        if (memberData && memberData.isActive === true) active.add(userId);
        else active.delete(userId);
      });
    setTimeout(finish, observeMs);
  });
}

/**
 * dev:stage-zero: another localhost tab or Gun peer can push a stale graph seconds after boot.
 * Scrub the server graph when Global headcount looks polluted.
 */
function configureDevFreshGunIsolation(gun: any): void {
  const bootedAt = Date.now();
  let scrubTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleScrub = (reason: string) => {
    if (Date.now() - bootedAt < 15_000) return;
    if (scrubTimer) clearTimeout(scrubTimer);
    scrubTimer = setTimeout(() => {
      void countActiveUsersInChatroom(gun, 'global').then((globalN) => {
        if (globalN <= 15) return;
        logger.warn(
          { globalN, reason },
          'DEV_GUN_FRESH: scrubbing stale Gun graph — close other localhost:3001 tabs',
        );
        if (gun?._?.graph) gun._.graph = {};
      });
    }, 900);
  };

  gun.on('hi', () => scheduleScrub('peer-hi'));
}

/**
 * A static mount that never looks at `/api/` or `/gun` paths: without it each API call through a
 * phone's node checked two or three folders for a file of that name first, a failed disk lookup per
 * request (OPEN-124: ~0.13 s of node time a minute on an idle phone).
 */
export function staticFiles(root: string): express.RequestHandler {
  const serve = express.static(root);
  return (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/gun' || req.path.startsWith('/gun/')) return next();
    return serve(req, res, next);
  };
}
