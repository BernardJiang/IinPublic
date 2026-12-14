/**
 * OPEN-73 diagnostics: what an embedded phone node does while the app sits idle. A loopback-only,
 * non-production debug endpoint records a CPU profile with Node's inspector (when this build has
 * one), event-loop use, and HTTP requests by route over the same window.
 */
import type { NextFunction, Request, Response } from 'express';
import { performance } from 'perf_hooks';

const requestCounts = new Map<string, number>();
/** Gun wire traffic by record-path shape: `in put`, `in get`, `out put`, `out get`. */
const gunCounts = new Map<string, number>();
let gunCounterInstalled = false;

/** A Gun soul with ids collapsed, so `users/<id>/status` counts as one shape. */
export function soulShape(soul: unknown): string {
  const text = String(soul ?? '');
  if (!text) return '(none)';
  if (text.startsWith('~')) return text.includes('/') ? `~pub/${text.split('/').slice(1, 3).join('/')}` : '~pub';
  return text
    .split('/')
    .slice(0, 4)
    .map((part) => (/^[0-9a-f-]{16,}$/i.test(part) || part.length > 24 || /\d{6,}/.test(part) ? ':id' : part))
    .join('/');
}

type GunHookTarget = { to: { next: (value: unknown) => void } };
type GunWithEvents = { on: (event: string, fn: (this: GunHookTarget, value: any) => void) => void };

/** Signalling traffic by channel during a runtime window (OPEN-124): many channels = many sessions,
 * many messages per frame = the same frames asked for and sent again. */
type SignalChannelCounts = { inPut: number; inGet: number; outPut: number; outGet: number; frames: Set<string>; kinds: Map<string, Set<string>> };
let signalWindow: Map<string, SignalChannelCounts> | null = null;

function countSignal(direction: string, op: 'put' | 'get', soul: unknown, frameText?: unknown): void {
  if (!signalWindow || typeof soul !== 'string' || !soul.startsWith('p2p-signal')) return;
  const [, channel = '(root)', frame] = soul.split('/');
  let entry = signalWindow.get(channel);
  if (!entry) signalWindow.set(channel, entry = { inPut: 0, inGet: 0, outPut: 0, outGet: 0, frames: new Set(), kinds: new Map() });
  const field = `${direction}${op === 'put' ? 'Put' : 'Get'}` as 'inPut' | 'inGet' | 'outPut' | 'outGet';
  entry[field] += 1;
  if (frame) entry.frames.add(frame);
  if (frame && typeof frameText === 'string') {
    // The record's plain fields: which link (`mesh:…` or a conversation) and which message kind.
    try {
      const record = JSON.parse(frameText) as { conversationId?: unknown; kind?: unknown; type?: unknown };
      const link = typeof record.conversationId === 'string' ? record.conversationId.split(':').slice(0, 2).join(':') : 'other';
      const label = `${link} ${String(record.kind ?? record.type ?? '?')}`;
      let frames = entry.kinds.get(label);
      if (!frames) entry.kinds.set(label, frames = new Set());
      frames.add(frame);
    } catch { /* not JSON */ }
  }
}

/** The node's last console lines (debug builds): a phone node's stdout goes nowhere (OPEN-124). */
const LOG_TAIL_MAX = 2_000;
const logTail: string[] = [];
let logTailInstalled = false;

export function installLogTail(): void {
  if (logTailInstalled) return;
  logTailInstalled = true;
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        const text = args.map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? arg.message : JSON.stringify(arg))).join(' ');
        logTail.push(`${new Date().toISOString().slice(11, 23)} ${level} ${text.slice(0, 500)}`);
        if (logTail.length > LOG_TAIL_MAX) logTail.splice(0, logTail.length - LOG_TAIL_MAX);
      } catch { /* never let logging fail */ }
      original(...args);
    };
  }
}

/** The kept lines, optionally only those containing `filter`. */
export function readLogTail(filter?: string): string[] {
  return filter ? logTail.filter((line) => line.includes(filter)) : [...logTail];
}

/** Count Gun wire messages (debug builds only; call before the Gun instance is created). */
export function installGunWireCounter(Gun: GunWithEvents): void {
  if (gunCounterInstalled) return;
  gunCounterInstalled = true;
  const count = (direction: string, msg: any) => {
    const put = msg?.put;
    if (put && typeof put === 'object') {
      const souls = typeof put['#'] === 'string' ? [put['#']] : Object.keys(put);
      for (const soul of souls) {
        const key = `${direction} put ${soulShape(soul)}`;
        gunCounts.set(key, (gunCounts.get(key) ?? 0) + 1);
        countSignal(direction, 'put', soul, typeof put['#'] === 'string' ? (put['.'] === 'frame' ? put[':'] : undefined) : put[soul]?.frame);
      }
    }
    const get = msg?.get;
    if (get && typeof get === 'object') {
      const key = `${direction} get ${soulShape(get['#'])}`;
      gunCounts.set(key, (gunCounts.get(key) ?? 0) + 1);
      countSignal(direction, 'get', get['#']);
    }
  };
  Gun.on('create', function (this: GunHookTarget, root: any) {
    this.to.next(root);
    root.on('in', function (this: GunHookTarget, msg: unknown) { count('in', msg); this.to.next(msg); });
    root.on('out', function (this: GunHookTarget, msg: unknown) { count('out', msg); this.to.next(msg); });
  });
}
const requestBytes = new Map<string, number>();

/** Route shape without ids, so counts group by endpoint. */
export function routeKey(method: string, path: string): string {
  const shape = path
    .split('?')[0]!
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/[A-Za-z0-9_%.-]{24,}/g, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:n');
  return `${method} ${shape}`;
}

export function requestCounter(req: Request, res: Response, next: NextFunction): void {
  const key = routeKey(req.method, req.originalUrl || req.url);
  requestCounts.set(key, (requestCounts.get(key) ?? 0) + 1);
  res.on('finish', () => {
    const length = Number(res.getHeader('content-length') ?? 0);
    if (Number.isFinite(length) && length > 0) requestBytes.set(key, (requestBytes.get(key) ?? 0) + length);
  });
  next();
}

export type RuntimeWindowReport = {
  seconds: number;
  eventLoopUtilization: number;
  requests: Array<{ route: string; count: number; bytes: number }>;
  gun: Array<{ key: string; count: number }>;
  /** `p2p-signal` traffic by channel (first 12 characters), with how many distinct frames. */
  signalChannels: Array<{ channel: string; inPut: number; inGet: number; outPut: number; outGet: number; frames: number; kinds: Record<string, number> }>;
  profile: unknown | null;
  profileUnavailable?: string;
};

type InspectorSession = {
  connect(): void;
  disconnect(): void;
  post(method: string, params: unknown, callback: (error: Error | null, result?: unknown) => void): void;
  post(method: string, callback: (error: Error | null, result?: unknown) => void): void;
};

function loadInspector(): { Session: new () => InspectorSession } | null {
  try {
    // A static import would crash this module on a Node build without the inspector.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('inspector') as { Session: new () => InspectorSession };
  } catch {
    return null;
  }
}

const post = (session: InspectorSession, method: string, params?: unknown): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const done = (error: Error | null, result?: unknown) => (error ? reject(error) : resolve(result));
    if (params === undefined) session.post(method, done);
    else session.post(method, params, done);
  });

/** A full garbage collection (debug routes): heap figures after it show what is really kept. */
export async function collectGarbage(): Promise<boolean> {
  const inspector = loadInspector();
  if (!inspector) return false;
  const session = new inspector.Session();
  session.connect();
  try {
    await post(session, 'HeapProfiler.collectGarbage');
    return true;
  } finally {
    session.disconnect();
  }
}

/** Record `seconds` of activity; the profile is a Chrome DevTools `.cpuprofile` object. */
export async function captureRuntimeWindow(seconds: number, withProfile: boolean): Promise<RuntimeWindowReport> {
  const countsBefore = new Map(requestCounts);
  const gunBefore = new Map(gunCounts);
  const bytesBefore = new Map(requestBytes);
  const eluBefore = performance.eventLoopUtilization();
  const signals = new Map<string, SignalChannelCounts>();
  signalWindow = signals;
  const inspector = withProfile ? loadInspector() : null;
  let session: InspectorSession | null = null;
  let profileUnavailable: string | undefined;
  if (withProfile && !inspector) profileUnavailable = 'this Node build has no inspector module';
  if (inspector) {
    try {
      session = new inspector.Session();
      session.connect();
      await post(session, 'Profiler.enable');
      await post(session, 'Profiler.setSamplingInterval', { interval: 1000 });
      await post(session, 'Profiler.start');
    } catch (error) {
      profileUnavailable = String((error as Error)?.message || error);
      session = null;
    }
  }
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  let profile: unknown | null = null;
  if (session) {
    try {
      profile = ((await post(session, 'Profiler.stop')) as { profile?: unknown })?.profile ?? null;
    } finally {
      session.disconnect();
    }
  }
  const elu = performance.eventLoopUtilization(eluBefore);
  if (signalWindow === signals) signalWindow = null;
  const signalChannels = [...signals.entries()]
    .map(([channel, c]) => ({
      channel: channel.slice(0, 12), inPut: c.inPut, inGet: c.inGet, outPut: c.outPut, outGet: c.outGet, frames: c.frames.size,
      kinds: Object.fromEntries([...c.kinds].map(([label, frames]) => [label, frames.size])),
    }))
    .sort((a, b) => (b.inPut + b.inGet + b.outPut + b.outGet) - (a.inPut + a.inGet + a.outPut + a.outGet))
    .slice(0, 20);
  const requests = [...requestCounts.entries()]
    .map(([route, count]) => ({ route, count: count - (countsBefore.get(route) ?? 0), bytes: (requestBytes.get(route) ?? 0) - (bytesBefore.get(route) ?? 0) }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
  const gun = [...gunCounts.entries()]
    .map(([key, value]) => ({ key, count: value - (gunBefore.get(key) ?? 0) }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);
  return {
    seconds,
    eventLoopUtilization: Math.round(elu.utilization * 1000) / 1000,
    requests,
    gun,
    signalChannels,
    profile,
    ...(profileUnavailable ? { profileUnavailable } : {}),
  };
}

type HeapProfileNode = {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children?: HeapProfileNode[];
};

export type HeapGrowthReport = {
  seconds: number;
  before: NodeJS.MemoryUsage;
  after: NodeJS.MemoryUsage;
  /** Live sampled allocations made during the window, largest first, with their callers. */
  top: Array<{ bytes: number; stack: string[] }>;
  unavailable?: string;
};

const frameLabel = ({ functionName, url, lineNumber }: HeapProfileNode['callFrame']): string =>
  `${functionName || '(anonymous)'} ${url.split('/').pop() || ''}:${lineNumber + 1}`;

/** Flattens a sampling heap profile to its largest allocation sites, each with its callers. */
export function summarizeHeapProfile(head: HeapProfileNode, limit = 25): HeapGrowthReport['top'] {
  const sites: HeapGrowthReport['top'] = [];
  const walk = (node: HeapProfileNode, callers: string[]): void => {
    const stack = [frameLabel(node.callFrame), ...callers].slice(0, 6);
    if (node.selfSize > 0) sites.push({ bytes: node.selfSize, stack });
    for (const child of node.children ?? []) walk(child, stack);
  };
  walk(head, []);
  return sites.sort((a, b) => b.bytes - a.bytes).slice(0, limit);
}

/**
 * What this node allocated during `seconds` and still holds at the end. Sampling stays cheap
 * enough for a phone whose heap is already large, where a full snapshot would run it out of memory.
 */
export async function captureHeapGrowth(seconds: number): Promise<HeapGrowthReport> {
  const before = process.memoryUsage();
  const wait = () => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  const inspector = loadInspector();
  if (!inspector) {
    await wait();
    return { seconds, before, after: process.memoryUsage(), top: [], unavailable: 'no inspector module' };
  }
  const session = new inspector.Session();
  session.connect();
  try {
    await post(session, 'HeapProfiler.startSampling', { samplingInterval: 64 * 1024 });
    await wait();
    const result = (await post(session, 'HeapProfiler.stopSampling')) as { profile: { head: HeapProfileNode } };
    return { seconds, before, after: process.memoryUsage(), top: summarizeHeapProfile(result.profile.head) };
  } finally {
    session.disconnect();
  }
}
