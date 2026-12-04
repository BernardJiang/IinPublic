/**
 * A TURN server on loopback for specs whose browsers cannot connect directly: two headless WebKits
 * on one host offer only mDNS-hidden host candidates, so they meet only through a relay
 * (browser-matrix/04). It checks credentials the way production coturn does (`use-auth-secret`:
 * username `<expiry>:<label>`, password base64 HMAC-SHA1 of it), so the hub's
 * `/api/turn-credentials` and the app's TURN fetch are exercised as on the VPS.
 *
 * The hub gets the same secret and port from playwright.config.ts in mixed-browser runs.
 */
import crypto from 'node:crypto';

export const E2E_TURN_SECRET = 'e2e-local-turn-secret';

/** UDP port of the TURN server for a hub at 8080 + `portIndex` (port offset + worker slot). */
export function e2eTurnPort(portIndex: number): number {
  return 14478 + portIndex;
}

/** `relaysSeen`: the most relay allocations open at once so far (sampled every 200 ms). */
export type LocalTurnServer = { port: number; relaysSeen: () => number; stop: () => void };

export async function startLocalTurnServer(port: number, secret = E2E_TURN_SECRET): Promise<LocalTurnServer> {
  // node-turn has no types; loaded only by the specs that need it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Turn = require('node-turn');
  const server = new Turn({
    listeningPort: port,
    listeningIps: ['127.0.0.1'],
    relayIps: ['127.0.0.1'],
    authMech: 'long-term',
    debugLevel: 'OFF',
  });
  // Any unexpired `<expiry>:<label>` username's password is derived from the secret.
  server.authentification.credentials = new Proxy({}, {
    get: (_target, username) => {
      if (typeof username !== 'string') return undefined;
      const expiry = Number(username.split(':')[0]);
      if (!Number.isFinite(expiry) || expiry * 1000 < Date.now()) return undefined;
      return crypto.createHmac('sha1', secret).update(username).digest('base64');
    },
  });
  server.start();
  let relaysSeen = 0;
  const sampler = setInterval(() => {
    relaysSeen = Math.max(relaysSeen, Object.keys(server.allocations ?? {}).length);
  }, 200);
  return {
    port,
    relaysSeen: () => relaysSeen,
    stop: () => { clearInterval(sampler); server.stop(); },
  };
}
