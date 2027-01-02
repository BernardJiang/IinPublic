/**
 * What does the hub pay for a crowd? Simulated visitors open the website, show their card, ask who is
 * nearby, link up with six others and then just stay, with the calls and the pace a real page was
 * counted at (2027-01-01). Starts a hub of its own, in memory, on this computer.
 *
 *   npm run build:server
 *   npm run load-test:visitors -- <visitors> <seconds in which they arrive> <seconds they stay>
 *   IINPUBLIC_HUB_FLOOD=1 npm run load-test:visitors -- 100 40 45      # the hub up to 1.0.541
 *   LOAD_TEST_ATTEMPTS=0 npm run load-test:visitors -- 400 100 45     # nobody is connecting to anybody
 *   LOAD_TEST_WHOLE_LIST=1 npm run load-test:visitors -- 400 100 45    # apps up to 1.0.542: the whole list each time
 *
 * Hub and visitors share this computer and its loopback network: the numbers compare two versions, they
 * do not say what the live server can take. Not simulated: Talks and chats (they go from device to device).
 */
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import SEA from 'gun/sea.js';
import WebSocket from 'ws';

// The app's sources are not ES modules, so their names are only there once they are loaded.
const { MAILBOX_LOOK_HEADER, signMailboxLook } = await import('../src/shared/mailbox-look');
const { createNearbyCard, nearbyCardShortId } = await import('../src/shared/nearby-v3-card');
const { nearbyDigestId } = await import('../src/shared/nearby-v3-list');
const { snapPublicLocation } = await import('../src/shared/public-location');

/* eslint-disable @typescript-eslint/no-explicit-any */
const [visitors = 100, arriveSeconds = 40, staySeconds = 45] = process.argv.slice(2).map(Number);
const PORT = Number(process.env.LOAD_TEST_PORT || 18_950);
const BASE = `http://127.0.0.1:${PORT}`;
const LINKS_EACH = 6;
const FRAMES_PER_LINK = 5;
const RECORDS_ON_ARRIVAL = 48;
/** Connections a page with public Talks is trying to open at any time: each asks for signals every 0.6 s (counted 2027-01-01). */
const ATTEMPTS = Number(process.env.LOAD_TEST_ATTEMPTS ?? 3);
const WHOLE_LIST = process.env.LOAD_TEST_WHOLE_LIST === '1';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rid = () => Math.random().toString(36).slice(2, 11);
const idOf = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const node = (soul: string, fields: Record<string, unknown>) =>
  ({ [soul]: { _: { '#': soul, '>': Object.fromEntries(Object.keys(fields).map((key) => [key, Date.now()])) }, ...fields } });

const hub = spawn(process.execPath, ['dist/server/server/index.js'], {
  cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  stdio: 'ignore',
  env: { ...process.env, PORT: String(PORT), E2E_GUN_MEMORY_ONLY: '1', RELAY_ONLY_HUB: '1', P2P_NODE_ENABLED: '1', P2P_RATE_LIMIT_MAX_EVENTS: '50000' },
});
process.on('exit', () => hub.kill('SIGKILL'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));

const seen = { line: 0, http: 0, lost: 0, failed: 0, calls: [] as number[], signals: [] as number[] };
const byPath = new Map<string, { count: number; ms: number; bytes: number }>();
let over = false;

async function call(method: string, target: string, body?: unknown, headers: Record<string, string> = {}): Promise<string> {
  const at = performance.now();
  try {
    const res = await fetch(BASE + target, {
      method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    const bytes = Number(res.headers.get('content-length') ?? text.length); // as sent, packed or not
    const ms = performance.now() - at;
    seen.http += bytes;
    seen.calls.push(ms);
    if (res.status >= 400 && res.status !== 404) seen.failed += 1;
    const name = target.split('?')[0]!.replace(/[0-9a-f-]{36}/, ':id');
    const sum = byPath.get(name) ?? { count: 0, ms: 0, bytes: 0 };
    byPath.set(name, { count: sum.count + 1, ms: sum.ms + ms, bytes: sum.bytes + bytes });
    return text;
  } catch { seen.failed += 1; return ''; }
}

/** How a list's summary names a person; worked out once for all visitors, who share one process here. */
const digestIds = new Map<string, string>();
const digestId = (pub: string): string => digestIds.get(pub) ?? digestIds.set(pub, nearbyDigestId(nearbyCardShortId(pub))).get(pub)!;

async function visit(i: number, pair: any): Promise<void> {
  const me = idOf(i);
  const point = snapPublicLocation({ latitude: 40 + (i % 20) * 0.01, longitude: -74 - Math.floor(i / 20) * 0.01 }, 3_000);
  await Promise.all(['/', '/bundle.js', '/core-worker.js'].map((file) => call('GET', file, undefined, { 'accept-encoding': 'br' })));

  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/gun`, { perMessageDeflate: false });
  const send = (msg: any) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ '#': rid(), ...msg })); };
  ws.on('message', (data: Buffer) => {
    seen.line += data.length;
    for (const frame of String(data).matchAll(/p2p-signal\/to-(\d+)\/[a-z0-9]+":\{"_".*?sentAt\\":(\d+)/g)) {
      if (Number(frame[1]) === i) seen.signals.push(Date.now() - Number(frame[2]));
    }
  });
  ws.on('close', () => { if (!over) seen.lost += 1; });
  ws.on('error', () => {});
  await new Promise((resolve) => { ws.once('open', resolve); ws.once('error', resolve); });
  for (const field of ['conversations', 'interests', 'location']) send({ get: { '#': `users/${me}`, '.': field } });
  send({ get: { '#': 'p2p-signal', '.': `to-${i}` } });
  send({ get: { '#': 'public', '.': 'announcements' } });
  for (let k = 0; k < RECORDS_ON_ARRIVAL; k += 1) send({ put: node(`user-tags/${me}-${k}`, { tags: 'x'.repeat(560) }) });

  const look = { [MAILBOX_LOOK_HEADER]: await signMailboxLook(me, pair) };
  const showCard = async () => call('POST', '/api/nearby/v3/card', { card: await createNearbyCard({ userId: me, pair, stageName: `V${i}`, point, lifetimeMs: 180_000 }) });
  /** Who is on my list, and when the card I have of them was issued. */
  const list = new Map<string, number>();
  const askAround = async () => {
    const at = Date.now();
    const entries = [...list].map(([pub, issuedAt]) => digestId(pub) + Math.floor(Math.max(0, at - issuedAt) / 60_000).toString(36).padStart(2, '0')).join('');
    const answer = await call('POST', '/api/nearby/v3/introductions', { point, excludePub: pair.pub, ...(entries && !WHOLE_LIST ? { have: { version: 1, at, entries } } : {}) });
    for (const card of answer ? JSON.parse(answer).cards ?? [] : []) list.set(card.pub, Date.parse(card.issuedAt));
  };
  await showCard();
  await askAround();
  for (const target of ['/api/downloads', '/api/chatrooms', '/api/active-rooms?latitude=40&longitude=-74', '/api/nearby/v3/stats', '/api/nearby/v3/visited', '/api/support/recovery']) await call('GET', target);

  for (let link = 0; link < LINKS_EACH; link += 1) {
    const channel = `to-${Math.floor(Math.random() * (i + 1))}`;
    for (let frame = 0; frame < FRAMES_PER_LINK; frame += 1) {
      const entry = rid();
      send({ put: {
        ...node('p2p-signal', { [channel]: { '#': `p2p-signal/${channel}` } }),
        ...node(`p2p-signal/${channel}`, { [entry]: { '#': `p2p-signal/${channel}/${entry}` } }),
        ...node(`p2p-signal/${channel}/${entry}`, { frame: JSON.stringify({ sentAt: Date.now(), sdp: 'y'.repeat(1_400) }) }),
      } });
      await sleep(40);
    }
  }
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    void (async () => {
      await sleep(Math.random() * 600);
      while (!over) {
        await call('GET', `/api/p2p/signaling-relay/mesh%3Anearby-v3%3A${me}%3A${idOf(Math.floor(Math.random() * visitors))}?recipientPub=${encodeURIComponent(pair.pub)}`);
        await sleep(600);
      }
    })();
  }
  for (let second = 3; !over; second += 3) {
    await sleep(3_000);
    if (over) return;
    void call('GET', `/api/mailbox/${me}`, undefined, look);
    if (second % 21 === 0) void askAround();
    if (second % 21 === 12) { void call('GET', '/api/nearby/v3/stats'); void call('GET', '/api/active-rooms?latitude=40&longitude=-74'); }
    if (second % 60 === 0) void showCard();
  }
}

const hubUse = () => {
  const [rss, time] = execFileSync('ps', ['-o', 'rss=,time=', '-p', String(hub.pid)]).toString().trim().split(/\s+/);
  return { at: Date.now(), mb: Number(rss) / 1_024, cpu: time!.split(':').map(Number).reduce((sum, part) => sum * 60 + part, 0) };
};
const quantile = (values: number[], share: number) => Math.round(values.sort((a, b) => a - b)[Math.floor(values.length * share)] ?? -1);
let before: ReturnType<typeof hubUse>;
function report(what: string): void {
  const now = hubUse();
  const seconds = (now.at - before.at) / 1_000;
  console.log(`${what}: hub ${Math.round((now.cpu - before.cpu) / seconds * 100)} % of a core, ${Math.round(now.mb)} MB, sends ${((seen.line + seen.http) / seconds / 125_000).toFixed(0)} Mbit/s`
    + ` | each visitor gets ${(seen.line / visitors / 1_000).toFixed(0)} KB over the line and ${(seen.http / visitors / 1_000).toFixed(0)} KB by HTTP in ${Math.round(seconds)} s`
    + ` | calls p50 ${quantile(seen.calls, 0.5)} p95 ${quantile(seen.calls, 0.95)} ms, signals p50 ${quantile(seen.signals, 0.5)} p95 ${quantile(seen.signals, 0.95)} ms`
    + ` | lines lost ${seen.lost}, calls failed ${seen.failed}`);
  Object.assign(seen, { line: 0, http: 0, calls: [], signals: [] });
  before = now;
}

for (let i = 0; i < 80 && !(await fetch(`${BASE}/health`).then((res) => res.ok).catch(() => false)); i += 1) await sleep(250);
const pairs = [];
for (let i = 0; i < visitors; i += 1) pairs.push(await SEA.pair());
before = hubUse();
for (let i = 0; i < visitors; i += 1) { void visit(i, pairs[i]); await sleep(arriveSeconds * 1_000 / visitors); }
report(`${visitors} arrive`);
await sleep(staySeconds * 1_000);
report(`${visitors} stay`);
for (const [name, { count, ms, bytes }] of [...byPath].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 8)) {
  console.log(`  ${name}: ${count} calls, ${Math.round(ms / count)} ms, ${(bytes / count / 1_000).toFixed(1)} KB each`);
}
over = true;
process.exit(0);
