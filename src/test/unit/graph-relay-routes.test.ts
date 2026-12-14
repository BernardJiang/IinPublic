/**
 * The HTTP graph relay (/api/relay/graph/*) carries identity links, device handoff and device
 * sync between devices whose Gun does not peer with the hub (phones: explicit-http relay mode).
 *
 * Found 2026-11-29 by phone-path/23 (two phones of one person never linked): the relay wrote with
 * a chained `get(root).get(a).get(b).put(...)`. On a memory-only Gun — the hub in tests and in its
 * default "ephemeral" production mode — a chained put under a parent nobody wrote yet waits for a
 * storage lookup that never answers, so the write was silently lost and every read returned null
 * after a 3 s wait. Pages write these records at the full path as one soul
 * (`gun.get('identity-links/<a>/<b>')`), so the relay now reads and writes that same soul.
 */
import { gunFixture } from '../support/gun-fixture';
import express from 'express';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Gun = require('gun');
import { GunService } from '../../server/services/gun-service';
import { registerGraphRelayRoutes } from '../../server/routes/graph-relay-routes';

function hub(): { app: express.Application; gun: any } {
  // The hub's memory-only options (http-bootstrap.ts attachGun with isolatedGun).
  const gun = gunFixture(Gun, { localStorage: false, radisk: false, peers: [], axe: false, multicast: false });
  const app = express();
  app.use(express.json());
  registerGraphRelayRoutes(app, { gunService: new GunService(gun) });
  return { app, gun };
}

describe('graph relay routes on a memory-only hub', () => {
  it('returns what was put, under a root nobody wrote before, without waiting out a timeout', async () => {
    const { app } = hub();
    const path = 'identity-link-requests/pubA.xyz/req-1';
    await request(app).put(`/api/relay/graph/${path}`).send({ data: { request: '{"sig":"s"}' } }).expect(200);
    const startedAt = Date.now();
    const res = await request(app).get(`/api/relay/graph/${path}`).expect(200);
    expect(res.body.data?.request).toBe('{"sig":"s"}');
    expect(Date.now() - startedAt).toBeLessThan(1_500);
  });

  it('reads a record a page wrote over the Gun wire at the full path', async () => {
    const { app, gun } = hub();
    gun.get('identity-links/pubA.xyz/pubB.xyz').put({ sig: 'page-signed', fromPub: 'pubA.xyz' });
    const res = await request(app).get('/api/relay/graph/identity-links/pubA.xyz/pubB.xyz').expect(200);
    expect(res.body.data?.sig).toBe('page-signed');
  });

  it('answers null for a record nobody wrote, and refuses paths outside the allowlist', async () => {
    const { app } = hub();
    const res = await request(app).get('/api/relay/graph/handoff/nobody/none').expect(200);
    expect(res.body.data).toBeNull();
    await request(app).get('/api/relay/graph/users/someone').expect(400);
  });
});
