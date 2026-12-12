import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { registerHubReachDebugRoute } from '../../server/routes/hub-reach-debug-routes';

/** native-app/12: the node's own view of the hub after a Wi-Fi flap, for its page only. */
describe('GET /api/debug/hub-reach', () => {
  const token = 't'.repeat(64);
  let hub: http.Server;
  let hubUrl = '';

  beforeAll(async () => {
    hub = http.createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
    await new Promise<void>((resolve) => hub.listen(0, '127.0.0.1', resolve));
    hubUrl = `http://127.0.0.1:${(hub.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise((resolve) => hub.close(resolve)); });

  function app(): express.Application {
    const a = express();
    registerHubReachDebugRoute(a, hubUrl, token);
    return a;
  }

  it('is not there for a caller without the shell token', async () => {
    await request(app()).get('/api/debug/hub-reach').expect(404);
    await request(app()).get('/api/debug/hub-reach').set('authorization', 'Bearer wrong').expect(404);
  });

  it('reports a reachable hub on all three paths', async () => {
    const res = await request(app()).get('/api/debug/hub-reach').set('authorization', `Bearer ${token}`).expect(200);
    expect(res.body.hub).toBe(hubUrl);
    expect(res.body.tcp.ok).toBe(true);
    expect(res.body.freshHttp).toMatchObject({ ok: true, status: 200 });
    expect(res.body.pooled).toMatchObject({ ok: true, status: 200 });
  });

  it('reports an unreachable hub as failures, not an error', async () => {
    const closed = http.createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    const a = express();
    registerHubReachDebugRoute(a, `http://127.0.0.1:${port}`, token);
    const res = await request(a).get('/api/debug/hub-reach').set('authorization', `Bearer ${token}`).expect(200);
    expect([res.body.tcp.ok, res.body.freshHttp.ok, res.body.pooled.ok]).toEqual([false, false, false]);
  });
});
