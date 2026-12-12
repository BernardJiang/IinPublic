/**
 * The phone/desktop node, for its own page only (the shell token, like /api/core/erase): can THIS
 * process reach the hub right now, and by which path? Answers carry no user data. native-app/12 calls it while a phone's node answers "no mail"
 * after a Wi-Fi flap although the hub holds mail (open since 2026-11-09). Three answers tell the
 * causes apart: a fresh TCP connect, an HTTP request on a fresh socket (no keep-alive pool), and
 * the same request through the global fetch every hub call uses (its pooled connections).
 */
import http from 'http';
import net from 'net';
import type express from 'express';

type Probe = { ok: boolean; ms: number; status?: number; error?: string };

const PROBE_TIMEOUT_MS = 2_500;

function errorText(error: unknown): string {
  const e = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  return [e?.code, e?.message, e?.cause ? `cause ${e.cause.code ?? ''} ${e.cause.message ?? ''}` : ''].filter(Boolean).join(' ').slice(0, 160);
}

function tcpConnect(host: string, port: number): Promise<Probe> {
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (probe: Probe): void => { socket.destroy(); resolve(probe); };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => done({ ok: false, ms: Date.now() - started, error: 'timeout' }));
    socket.once('connect', () => done({ ok: true, ms: Date.now() - started }));
    socket.once('error', (error) => done({ ok: false, ms: Date.now() - started, error: errorText(error) }));
  });
}

function freshSocketGet(url: URL): Promise<Probe> {
  const started = Date.now();
  return new Promise((resolve) => {
    const request = http.get(url, { agent: false, timeout: PROBE_TIMEOUT_MS }, (response) => {
      response.resume();
      resolve({ ok: true, ms: Date.now() - started, status: response.statusCode ?? 0 });
    });
    request.once('timeout', () => { request.destroy(new Error('timeout')); });
    request.once('error', (error) => resolve({ ok: false, ms: Date.now() - started, error: errorText(error) }));
  });
}

async function pooledFetch(url: URL): Promise<Probe> {
  const started = Date.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    await response.arrayBuffer().catch(() => undefined);
    return { ok: true, ms: Date.now() - started, status: response.status };
  } catch (error) {
    return { ok: false, ms: Date.now() - started, error: errorText(error) };
  }
}

export function registerHubReachDebugRoute(app: express.Application, hubBaseUrl: string, token: string): void {
  app.get('/api/debug/hub-reach', async (req, res) => {
    if (token.length < 32 || req.get('authorization') !== `Bearer ${token}`) { res.status(404).end(); return; }
    const health = new URL('/health', hubBaseUrl);
    const port = Number(health.port || (health.protocol === 'https:' ? 443 : 80));
    const [tcp, freshHttp, pooled] = await Promise.all([
      tcpConnect(health.hostname, port),
      freshSocketGet(health),
      pooledFetch(health),
    ]);
    res.json({ hub: health.origin, tcp, freshHttp, pooled });
  });
}
