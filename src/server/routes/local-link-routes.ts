import type express from 'express';
import { LocalLinkTurnRelay } from '../services/local-link-turn-relay';
import { resolveEmbeddedNodeConfig } from '../../shared/embedded-node-config';
import type { HubLine } from '../../node-app/hub-line';

const HUB_STATUS_TIMEOUT_MS = 3_000;
const HUB_STATUS_CACHE_MS = 10_000;

/** Wi-Fi Direct group subnet (Android group owner is always 192.168.49.1). */
const GROUP_ADDRESS = /^192\.168\.49\.(\d{1,3})$/;

function isGroupAddress(value: unknown): value is string {
  const match = typeof value === 'string' ? GROUP_ADDRESS.exec(value) : null;
  return !!match && Number(match[1]) >= 1 && Number(match[1]) <= 254;
}

function isLoopbackRequest(req: express.Request): boolean {
  const address = req.socket.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/**
 * Embedded (on-device) node only: start/stop the loopback TURN relay that carries this device's
 * WebRTC traffic across a Wi-Fi Direct group (OPEN-36, `local-link-turn-relay.ts`). Registered only
 * when the server runs as a loopback-only embedded node, and every call must come from loopback —
 * the hub never exposes it.
 */
export function registerLocalLinkRoutes(app: express.Application, gun?: any, line?: Pick<HubLine, 'up' | 'confirmed'>): void {
  let relay: LocalLinkTurnRelay | null = null;

  // Only a group owner accepts signaling records it did not request itself. Those records are
  // needed to rendezvous two downstream clients, are never persisted, and are swept from memory.
  const setSignalRelayRole = (enabled: boolean): void => {
    if (gun?._?.opt) gun._.opt.relayTransientSignals = enabled;
  };

  app.post('/api/local-link/relay', async (req, res) => {
    if (!isLoopbackRequest(req)) return void res.status(403).json({ error: 'loopback only' });
    const relayAddress = (req.body as { relayAddress?: unknown } | undefined)?.relayAddress;
    if (!isGroupAddress(relayAddress)) return void res.status(400).json({ error: 'relayAddress must be a Wi-Fi Direct group address' });
    if (relay && relay.relayAddress !== relayAddress) { relay.stop(); relay = null; setSignalRelayRole(false); }
    try {
      relay ??= new LocalLinkTurnRelay(relayAddress);
      const info = await relay.start();
      setSignalRelayRole(relayAddress === '192.168.49.1');
      res.json(info);
    } catch (err) {
      relay?.stop();
      relay = null;
      setSignalRelayRole(false);
      res.status(503).json({ error: `relay unavailable: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // Offline mode (OPEN-36) forms Wi-Fi Direct groups only while the hub is unreachable; the page's
  // CSP keeps it from probing the hub itself. `line=1`: a request that the hub holds open is answer
  // enough (the app is off screen); without it the hub is asked.
  let hubStatus: { reachable: boolean; checkedAt: number } | null = null;
  app.get('/api/local-link/hub-status', async (req, res) => {
    if (!isLoopbackRequest(req)) return void res.status(403).json({ error: 'loopback only' });
    const now = Date.now();
    if (req.query.line === '1' && line?.up) return void res.json({ reachable: true, checkedAt: new Date(now).toISOString(), line: true });
    if (!hubStatus || now - hubStatus.checkedAt > HUB_STATUS_CACHE_MS) {
      hubStatus = { reachable: await probeHub(resolveEmbeddedNodeConfig(process.env).upstreamHubBaseUrl), checkedAt: now };
      if (hubStatus.reachable) line?.confirmed();
    }
    res.json({ reachable: hubStatus.reachable, checkedAt: new Date(hubStatus.checkedAt).toISOString() });
  });

  app.delete('/api/local-link/relay', (req, res) => {
    if (!isLoopbackRequest(req)) return void res.status(403).json({ error: 'loopback only' });
    relay?.stop();
    relay = null;
    setSignalRelayRole(false);
    res.json({ stopped: true });
  });
}

async function probeHub(baseUrl: string | undefined): Promise<boolean> {
  if (!baseUrl) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HUB_STATUS_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/health`, { signal: controller.signal, cache: 'no-store' });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
