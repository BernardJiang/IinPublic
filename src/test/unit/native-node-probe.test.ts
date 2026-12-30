/** @jest-environment node */

// Which store the app opens on a phone (src/web/services/node-core-link.ts). 2026-12-22: the M10's
// node was slow to start, the window took that for "no node" and opened an empty store of its own
// in the WebView: 1,300 received Talks and the history were gone from the screen.

import { resolveNativeNode } from '../../web/services/node-core-link';

/* eslint-disable @typescript-eslint/no-explicit-any */

const realFetch = globalThis.fetch;
const answer = (status: number, body?: unknown) => ({ ok: status < 400, status, json: async () => { if (body === undefined) throw new Error('no body'); return body; } }) as any;

beforeEach(() => { (globalThis as any).window = { __IINPUBLIC_LOCAL_NODE_TOKEN__: 'x'.repeat(40) }; });
afterEach(() => { globalThis.fetch = realFetch; delete (globalThis as any).window; });

const resolve = () => resolveNativeNode('http://127.0.0.1:1', { retryMs: 5, channel: false });

it('waits for a busy node instead of opening an empty store in the page', async () => {
  const asked: string[] = [];
  const answers = [
    () => { throw new TypeError('fetch failed'); },
    () => answer(503),
    () => answer(200, { ok: true, value: { protocolVersion: 1, features: [] } }),
  ];
  globalThis.fetch = (async (_url: string, init: any) => { asked.push(JSON.parse(init.body).request.name); return answers.shift()!(); }) as any;
  expect(await resolve()).not.toBeNull();
  // Nothing that reads storage: a busy phone answers that late, or not at all.
  expect(asked).toEqual(['core.capabilities', 'core.capabilities', 'core.capabilities']);
});

it('takes a node that answers with an error for a node', async () => {
  globalThis.fetch = (async () => answer(400, { ok: false, error: 'storage did not answer for local/x' })) as any;
  expect(await resolve()).not.toBeNull();
});

it('uses the page store when the server refuses the secret or has no core', async () => {
  globalThis.fetch = (async () => answer(404)) as any;
  expect(await resolve()).toBeNull();
});

it('uses the page store when the shell gives no secret', async () => {
  (globalThis as any).window = {};
  globalThis.fetch = (async () => { throw new Error('not asked'); }) as any;
  expect(await resolve()).toBeNull();
});

it('gets the local node credential from the iOS WebKit bridge', async () => {
  const token = 'x'.repeat(64);
  const postMessage = jest.fn(async () => token);
  (globalThis as any).window = { webkit: { messageHandlers: { iinpublicLocalNode: { postMessage } } } };
  const fetch = jest.fn(async () => answer(200, { ok: true, value: {} }));
  globalThis.fetch = fetch;

  expect(await resolve()).not.toBeNull();
  expect(postMessage).toHaveBeenCalledWith('token');
  expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:1/api/core', expect.objectContaining({
    headers: expect.objectContaining({ authorization: `Bearer ${token}` }),
  }));
});

it('opens its connection again when the page was there before the node', async () => {
  let up = false;
  const sockets: any[] = [];
  (globalThis as any).WebSocket = class {
    onopen?: () => void; onclose?: () => void; onmessage?: (message: { data: string }) => void;
    constructor() {
      sockets.push(this);
      setTimeout(() => (up ? this.onopen?.() : this.onclose?.()), 0);
    }
    send(text: string) { if (JSON.parse(text).t === 'auth') this.onmessage?.({ data: JSON.stringify({ t: 'ready', session: 's1' }) }); }
    close() { /* nothing to close */ }
  };
  globalThis.fetch = (async () => {
    await new Promise((done) => setTimeout(done, 20));
    up = true;
    return answer(200, { ok: true, value: {} });
  }) as any;
  const node = await resolveNativeNode('http://127.0.0.1:1', { retryMs: 5 });
  delete (globalThis as any).WebSocket;
  expect(sockets).toHaveLength(2);
  expect((node!.channel as any).isReady).toBe(true);
});

it('asks again beside a question that got stuck, a few at once and no more', async () => {
  let asked = 0;
  globalThis.fetch = (async () => {
    asked += 1;
    if (asked < 3) return new Promise(() => undefined);
    return answer(200, { ok: true, value: {} });
  }) as any;
  const started = Date.now();
  expect(await resolve()).not.toBeNull();
  expect(Date.now() - started).toBeLessThan(3_000);
  expect(asked).toBe(3);

  asked = -100;
  jest.useFakeTimers();
  try {
    void resolve();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(asked).toBe(-97);
  } finally { jest.useRealTimers(); }
});
