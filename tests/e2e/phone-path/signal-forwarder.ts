import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

export type SignalForwarder = {
  port: number;
  /** From now on the signals that open a link wait; everything else goes on. */
  hold(): void;
  release(): void;
  /** Every connection to the hub breaks, as when a phone changes networks; new ones work at once. */
  cut(): void;
  /** No network at all, until `online()`: open connections break and new ones are refused. */
  offline(): void;
  online(): void;
  /** The hub's answers about rooms take this much longer, as on mobile data. */
  slowRooms(ms: number): void;
  /** Signals the phones gave up while they were held. */
  lost(): number;
  /** Everything asked of the hub so far: when, how, and by which path. */
  asked: Array<{ at: number; method: string; path: string }>;
  close(): void;
};

/** Forwards everything to the hub, so that a spec can hold back the signals which open a link. */
export async function signalForwarder(hubPort: number): Promise<SignalForwarder> {
  let lost = 0;
  let open: () => void = () => undefined;
  let gate: Promise<void> = Promise.resolve();
  let roomsMs = 0;
  let isOffline = false;
  const asked: SignalForwarder['asked'] = [];
  const server = http.createServer((req, res) => {
    if (isOffline) { req.socket.destroy(); return; }
    asked.push({ at: Date.now(), method: req.method ?? '', path: req.url ?? '' });
    const forward = () => {
      const upstream = http.request({ host: '127.0.0.1', port: hubPort, path: req.url, method: req.method, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      upstream.on('error', () => res.destroy());
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    };
    if (req.url?.startsWith('/api/p2p/signaling-relay/')) {
      void gate.then(() => {
        if (!res.destroyed) forward();
        else if (req.method === 'POST') lost += 1;
      });
    } else if (roomsMs && req.url?.startsWith('/api/chatrooms/')) setTimeout(() => { if (!res.destroyed) forward(); }, roomsMs);
    else forward();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    hold: () => { gate = new Promise<void>((resolve) => { open = resolve; }); },
    release: () => open(),
    cut: () => server.closeAllConnections(),
    offline: () => { isOffline = true; server.closeAllConnections(); },
    online: () => { isOffline = false; },
    slowRooms: (ms) => { roomsMs = ms; },
    lost: () => lost,
    asked,
    close: () => { open(); server.closeAllConnections(); server.close(); },
  };
}
