/**
 * Add peers to a running Gun without stacking its WebSocket server handlers (OPEN-125).
 *
 * Every `gun.opt()` call re-runs Gun's `opt` hooks, and Gun's server wire (`gun/lib/wire.js`) adds
 * another `connection` listener to the same WebSocket server each time. Each listener greets the
 * socket as a new peer and hears every message again, so after a few hundred calls one incoming
 * socket was handled hundreds of times over and a phone's node ran out of heap (730 MB on the P30
 * after the GUI re-sent its LAN peers 730 times). This adds only URLs Gun does not know yet and
 * drops any `connection` listener the call added: the first one already serves every socket.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export function addGunPeers(gun: any, urls: readonly string[], extraOpt: Record<string, unknown> = {}): string[] {
  const opt = gun?._?.opt;
  const known = opt?.peers && typeof opt.peers === 'object' ? opt.peers : {};
  const fresh = [...new Set(urls.map(String))].filter((url) => url && !known[url]);
  if (!fresh.length) return [];
  const server = opt?.ws?.web;
  const before: unknown[] = typeof server?.listeners === 'function' ? server.listeners('connection') : [];
  gun.opt({ ...extraOpt, peers: fresh });
  if (typeof server?.listeners === 'function') {
    for (const listener of server.listeners('connection')) {
      if (!before.includes(listener)) server.removeListener('connection', listener);
    }
  }
  return fresh;
}
