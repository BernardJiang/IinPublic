/**
 * Integration tests for the encrypted offline mailbox (P0 step 6).
 *
 * Covers:
 *   - POST /api/mailbox/:recipientId — store envelope
 *   - GET  /api/mailbox/:recipientId — list (ciphertext opacity, count)
 *   - DELETE /api/mailbox/:recipientId/:envelopeId — drain-then-delete
 *   - TTL eviction (expired envelopes are dropped)
 *   - Per-recipient cap enforcement
 *   - Max ciphertext size enforcement
 *   - Global envelope cap (oldest evicted)
 *   - Idempotent POST (same id accepted twice, returns stored=true)
 *   - Idempotent DELETE (already-gone envelope returns 200 deleted:false)
 *   - Ciphertext opacity: GET body does NOT contain plaintext answer text
 *   - Diagnostics endpoint (non-production only)
 */

import express from 'express';
import request from 'supertest';
import { registerMailboxRoutes } from '../../server/routes/mailbox-routes';
import { mailboxAckLock, mailboxAckProof } from '../../shared/mailbox-ack';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import {
  MailboxStore,
  MAILBOX_DEFAULT_TTL_MS,
  MAILBOX_MAX_TTL_MS,
  MAILBOX_MAX_PER_RECIPIENT,
  MAILBOX_MAX_CIPHERTEXT_BYTES,
} from '../../server/services/mailbox-store';

function buildApp(nodeEnv = 'test') {
  const app = express();
  app.use(express.json());
  const mailboxStore = new MailboxStore();
  registerMailboxRoutes(app, { mailboxStore, nodeEnv });
  return { app, mailboxStore };
}

// Minimal ciphertext that passes opacity checks — starts with SEA{ to mimic real SEA output,
// but in these tests we just use plain JSON wrapper (the store doesn't validate format).
const FAKE_CIPHERTEXT = JSON.stringify({ senderEpub: 'abc123epub', ct: 'SEA{"ct":"fakeblob","iv":"x","s":"y"}' });

describe('mailbox routes', () => {
  describe('POST /api/mailbox/:recipientId', () => {
    it('stores an envelope and returns 201 with metadata (no ciphertext in response)', async () => {
      const { app } = buildApp();
      const res = await request(app)
        .post('/api/mailbox/recipient1')
        .send({ id: 'env_001', ciphertext: FAKE_CIPHERTEXT });
      expect(res.status).toBe(201);
      expect(res.body.stored).toBe(true);
      expect(res.body.envelope).toMatchObject({
        id: 'env_001',
        recipientId: 'recipient1',
        createdAt: expect.any(String),
        expiresAt: expect.any(String),
      });
      // Ciphertext must NOT be echoed back in POST response.
      expect(res.body.envelope.ciphertext).toBeUndefined();
    });

    it('returns 201 on duplicate id (idempotent)', async () => {
      const { app } = buildApp();
      await request(app).post('/api/mailbox/r1').send({ id: 'env_dup', ciphertext: FAKE_CIPHERTEXT });
      const res = await request(app).post('/api/mailbox/r1').send({ id: 'env_dup', ciphertext: FAKE_CIPHERTEXT });
      expect(res.status).toBe(201);
      expect(res.body.stored).toBe(true);
    });

    it('rejects missing id with 400', async () => {
      const { app } = buildApp();
      const res = await request(app).post('/api/mailbox/r1').send({ ciphertext: FAKE_CIPHERTEXT });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/id/i);
    });

    it('rejects missing ciphertext with 400', async () => {
      const { app } = buildApp();
      const res = await request(app).post('/api/mailbox/r1').send({ id: 'env_001' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/ciphertext/i);
    });

    it('rejects ciphertext exceeding max size with 400', async () => {
      const { app } = buildApp();
      const oversized = 'x'.repeat(MAILBOX_MAX_CIPHERTEXT_BYTES + 1);
      const res = await request(app).post('/api/mailbox/r1').send({ id: 'env_big', ciphertext: oversized });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/exceed/i);
    });

    it('rejects invalid ttlMs with 400', async () => {
      const { app } = buildApp();
      const res = await request(app)
        .post('/api/mailbox/r1')
        .send({ id: 'env_bad_ttl', ciphertext: FAKE_CIPHERTEXT, ttlMs: -1 });
      expect(res.status).toBe(400);
    });

    it('rejects ttlMs beyond maximum with 400', async () => {
      const { app } = buildApp();
      const res = await request(app)
        .post('/api/mailbox/r1')
        .send({ id: 'env_long_ttl', ciphertext: FAKE_CIPHERTEXT, ttlMs: MAILBOX_MAX_TTL_MS + 1 });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/maximum/i);
    });

    it('rejects when per-recipient cap is reached with 429', async () => {
      const { app, mailboxStore } = buildApp();
      // Fill the cap directly (faster than HTTP round-trips).
      for (let i = 0; i < MAILBOX_MAX_PER_RECIPIENT; i++) {
        mailboxStore.store({ id: `cap_${i}`, recipientId: 'capuser', ciphertext: FAKE_CIPHERTEXT });
      }
      const res = await request(app)
        .post('/api/mailbox/capuser')
        .send({ id: 'cap_over', ciphertext: FAKE_CIPHERTEXT });
      expect(res.status).toBe(429);
      expect(res.body.error).toMatch(/cap/i);
    });
  });

  describe('GET /api/mailbox/:recipientId', () => {
    it('returns stored envelopes with ciphertext included', async () => {
      const { app } = buildApp();
      await request(app).post('/api/mailbox/r2').send({ id: 'e1', ciphertext: FAKE_CIPHERTEXT });
      await request(app).post('/api/mailbox/r2').send({ id: 'e2', ciphertext: FAKE_CIPHERTEXT });

      const res = await request(app).get('/api/mailbox/r2');
      expect(res.status).toBe(200);
      expect(res.body.count).toBe(2);
      expect(res.body.envelopes).toHaveLength(2);
      // Ciphertext IS returned on GET (recipient needs it to decrypt).
      expect(res.body.envelopes[0].ciphertext).toBe(FAKE_CIPHERTEXT);
    });

    it('returns empty list for unknown recipient', async () => {
      const { app } = buildApp();
      const res = await request(app).get('/api/mailbox/nobody');
      expect(res.status).toBe(200);
      expect(res.body.count).toBe(0);
      expect(res.body.envelopes).toEqual([]);
    });

    it('ciphertext opacity: body does not contain plaintext answer text', async () => {
      const { app } = buildApp();
      const PLAINTEXT_MARKER = 'super-secret-answer-text-XYZ';
      // The ciphertext should NOT contain the marker in plaintext.
      const ct = JSON.stringify({ senderEpub: 'epub123', ct: 'SEA{"encrypted":"opaque"}' });
      expect(ct).not.toContain(PLAINTEXT_MARKER);
      await request(app).post('/api/mailbox/r3').send({ id: 'e_opaque', ciphertext: ct });
      const res = await request(app).get('/api/mailbox/r3');
      expect(JSON.stringify(res.body)).not.toContain(PLAINTEXT_MARKER);
    });
  });

  describe('DELETE /api/mailbox/:recipientId/:envelopeId', () => {
    it('deletes an envelope and returns deleted:true', async () => {
      const { app } = buildApp();
      await request(app).post('/api/mailbox/r4').send({ id: 'del_me', ciphertext: FAKE_CIPHERTEXT });

      const del = await request(app).delete('/api/mailbox/r4/del_me');
      expect(del.status).toBe(200);
      expect(del.body.deleted).toBe(true);

      // Subsequent GET returns empty.
      const get = await request(app).get('/api/mailbox/r4');
      expect(get.body.count).toBe(0);
    });

    it('is idempotent — deleting an already-gone envelope returns deleted:false with 200', async () => {
      const { app } = buildApp();
      const res = await request(app).delete('/api/mailbox/nobody/phantom');
      expect(res.status).toBe(200);
      expect(res.body.deleted).toBe(false);
    });

    it('deletes only the specified envelope, leaves others', async () => {
      const { app } = buildApp();
      await request(app).post('/api/mailbox/r5').send({ id: 'keep', ciphertext: FAKE_CIPHERTEXT });
      await request(app).post('/api/mailbox/r5').send({ id: 'gone', ciphertext: FAKE_CIPHERTEXT });

      await request(app).delete('/api/mailbox/r5/gone');

      const get = await request(app).get('/api/mailbox/r5');
      expect(get.body.count).toBe(1);
      expect(get.body.envelopes[0].id).toBe('keep');
    });

    describe('an envelope with a lock (mailbox-ack.ts)', () => {
      const proof = mailboxAckProof('the shared secret', 'SEA{"ct":"b"}');
      const LOCKED = JSON.stringify({ senderEpub: 'abc123epub', ct: 'SEA{"ct":"b"}', ack: mailboxAckLock(proof) });
      const count = async (app: express.Application, query = '') => (await request(app).get(`/api/mailbox/bob${query}`)).body.count;

      it('goes only with the proof', async () => {
        const { app } = buildApp();
        await request(app).post('/api/mailbox/bob').send({ id: 'e1', ciphertext: LOCKED });
        for (const body of [undefined, { proof: '' }, { proof: 'f'.repeat(64) }, { proof: mailboxAckLock(proof) }, { proof: [proof] }]) {
          const refused = await request(app).delete('/api/mailbox/bob/e1').send(body);
          expect(refused.body).toEqual({ deleted: false });
          expect(await count(app, '?proves=1')).toBe(1);
        }
        expect((await request(app).delete('/api/mailbox/bob/e1').send({ proof })).body).toEqual({ deleted: true });
        expect(await count(app, '?proves=1')).toBe(0);
      });

      // Apps before 1.0.514 prove nothing. Refused, they would take the same mail in again at every look, for two days.
      it('deleted without a proof is gone for who proves nothing, and there for who can', async () => {
        const { app } = buildApp();
        await request(app).post('/api/mailbox/bob').send({ id: 'e1', ciphertext: LOCKED });
        expect((await request(app).delete('/api/mailbox/bob/e1')).status).toBe(200);
        expect(await count(app)).toBe(0);
        expect((await request(app).get('/api/mailbox/bob/wait?since=&timeoutMs=20')).body.ids).toEqual([]);
        expect((await request(app).get('/api/mailbox/bob/wait?since=&timeoutMs=20&proves=1')).body.ids).toEqual(['e1']);
      });

      it('a hidden one takes no place from new mail, and no more can be hidden than a mailbox holds', async () => {
        const { app, mailboxStore } = buildApp();
        const fill = (from: string) => {
          for (let i = 0; i < MAILBOX_MAX_PER_RECIPIENT; i += 1) expect(mailboxStore.store({ id: `${from}${i}`, recipientId: 'bob', ciphertext: LOCKED }).stored).toBe(true);
        };
        fill('a');
        for (let i = 0; i < MAILBOX_MAX_PER_RECIPIENT; i += 1) await request(app).delete(`/api/mailbox/bob/a${i}`).expect(200);
        fill('b');
        await request(app).delete('/api/mailbox/bob/b0').expect(403);
        expect(await count(app, '?proves=1')).toBe(2 * MAILBOX_MAX_PER_RECIPIENT);
      });

      it('TechSupport\'s own store keeps it: no older app reads that mail', async () => {
        const app = express();
        app.use(express.json());
        const kept = new MailboxStore();
        const techSupportStore = { store: kept.store.bind(kept), list: async () => kept.list(TECHSUPPORT_ROOT_USER_ID), delete: async (r: string, id: string) => kept.delete(r, id) };
        registerMailboxRoutes(app, { mailboxStore: new MailboxStore(), techSupportStore: techSupportStore as never, nodeEnv: 'test' });
        const url = `/api/mailbox/${TECHSUPPORT_ROOT_USER_ID}`;
        await request(app).post(url).send({ id: 'q', ciphertext: LOCKED }).expect(201);
        await request(app).delete(`${url}/q`).expect(403);
        expect((await request(app).get(url)).body.count).toBe(1);
        expect((await request(app).delete(`${url}/q`).send({ proof })).body).toEqual({ deleted: true });
      });

      it('a phone\'s service passes the proof on to the hub', async () => {
        const app = express();
        app.use(express.json());
        const deleteMailboxEnvelope = jest.fn().mockResolvedValue(undefined);
        registerMailboxRoutes(app, { mailboxStore: new MailboxStore(), hubRelayClient: { deleteMailboxEnvelope } as never, nodeEnv: 'test' });
        await request(app).delete('/api/mailbox/bob/e1').send({ proof }).expect(200);
        expect(deleteMailboxEnvelope).toHaveBeenCalledWith('bob', 'e1', proof, undefined);
      });
    });

    // BUG-14 (2026-12-26): it said "stored" at once, and a message written without a network was
    // taken off the sender's list although the hub never got it.
    it('an embedded node says "stored" only when the hub has the envelope', async () => {
      const app = express();
      app.use(express.json());
      const postMailboxEnvelope = jest.fn()
        .mockRejectedValueOnce(new Error('fetch failed: ENETUNREACH'))
        .mockRejectedValueOnce(Object.assign(new Error('failed with 429'), { status: 429 }))
        .mockRejectedValueOnce(Object.assign(new Error('failed with 502'), { status: 502 }))
        .mockResolvedValue(undefined);
      registerMailboxRoutes(app, { mailboxStore: new MailboxStore(), hubRelayClient: { postMailboxEnvelope, listMailboxEnvelopes: jest.fn().mockResolvedValue([]) } as never, nodeEnv: 'test' });
      const post = () => request(app).post('/api/mailbox/bob').send({ id: 'env_tunnel', ciphertext: FAKE_CIPHERTEXT });

      const offline = await post();
      expect(offline.status).toBe(503);
      expect(offline.body).toEqual({ error: expect.stringContaining('ENETUNREACH') });
      expect((await post()).status).toBe(429); // the hub's own answer, e.g. "mailbox full"
      expect((await post()).status).toBe(503);
      expect((await post()).status).toBe(201);
      expect(postMailboxEnvelope).toHaveBeenLastCalledWith('bob', { id: 'env_tunnel', ciphertext: FAKE_CIPHERTEXT });
    });

    it('acknowledges the matching hub envelope from an embedded node', async () => {
      const app = express();
      app.use(express.json());
      const mailboxStore = new MailboxStore();
      mailboxStore.store({ id: 'hub-copy', recipientId: 'r6', ciphertext: FAKE_CIPHERTEXT });
      const hubRelayClient = {
        postMailboxEnvelope: jest.fn().mockResolvedValue(undefined),
        listMailboxEnvelopes: jest.fn().mockResolvedValue([]),
        deleteMailboxEnvelope: jest.fn().mockResolvedValue(undefined),
      };
      registerMailboxRoutes(app, { mailboxStore, hubRelayClient: hubRelayClient as never, nodeEnv: 'test' });

      await request(app).delete('/api/mailbox/r6/hub-copy').expect(200);

      expect(hubRelayClient.deleteMailboxEnvelope).toHaveBeenCalledWith('r6', 'hub-copy', undefined, undefined);
    });
  });

  describe('TTL eviction', () => {
    it('does not return expired envelopes on GET', async () => {
      const { mailboxStore } = buildApp();
      const past = new Date(Date.now() - 1000); // 1 s ago
      mailboxStore.store({ id: 'exp_1', recipientId: 'ttluser', ciphertext: FAKE_CIPHERTEXT, ttlMs: 1, now: past });

      // Build a fresh app wrapping the same store (expired envelope should be pruned).
      const app2 = express();
      app2.use(express.json());
      registerMailboxRoutes(app2, { mailboxStore, nodeEnv: 'test' });

      const res = await request(app2).get('/api/mailbox/ttluser');
      expect(res.body.count).toBe(0);
    });

    it('MailboxStore.pruneExpired removes expired envelopes', () => {
      const store = new MailboxStore();
      const past = new Date(Date.now() - 2000);
      store.store({ id: 'stale', recipientId: 'u1', ciphertext: 'ct', ttlMs: 1, now: past });
      expect(store.getTotalCount()).toBe(1);
      store.pruneExpired(new Date()); // current time — envelope is expired
      expect(store.getTotalCount()).toBe(0);
    });

    it('MailboxStore.list returns empty after envelope expires', () => {
      const store = new MailboxStore();
      const past = new Date(Date.now() - 1000);
      store.store({ id: 'exp_2', recipientId: 'u2', ciphertext: 'ct', ttlMs: 1, now: past });
      const envelopes = store.list('u2', new Date());
      expect(envelopes).toHaveLength(0);
    });

    it('fresh envelope is not evicted', () => {
      const store = new MailboxStore();
      store.store({ id: 'fresh', recipientId: 'u3', ciphertext: 'ct', ttlMs: MAILBOX_DEFAULT_TTL_MS });
      store.pruneExpired(new Date());
      expect(store.getTotalCount()).toBe(1);
    });
  });

  describe('MailboxStore unit', () => {
    it('resetForTesting clears all envelopes', () => {
      const store = new MailboxStore();
      store.store({ id: 'a', recipientId: 'u', ciphertext: 'ct' });
      store.store({ id: 'b', recipientId: 'u', ciphertext: 'ct' });
      expect(store.getTotalCount()).toBe(2);
      store.resetForTesting();
      expect(store.getTotalCount()).toBe(0);
      expect(store.list('u')).toHaveLength(0);
    });

    it('getQueueSizes reports per-recipient counts', () => {
      const store = new MailboxStore();
      store.store({ id: '1', recipientId: 'alice', ciphertext: 'ct' });
      store.store({ id: '2', recipientId: 'alice', ciphertext: 'ct' });
      store.store({ id: '3', recipientId: 'bob', ciphertext: 'ct' });
      const sizes = store.getQueueSizes();
      expect(sizes['alice']).toBe(2);
      expect(sizes['bob']).toBe(1);
    });

    it('does not return duplicate when posting same id twice', () => {
      const store = new MailboxStore();
      store.store({ id: 'dup', recipientId: 'u', ciphertext: 'ct' });
      store.store({ id: 'dup', recipientId: 'u', ciphertext: 'ct' });
      expect(store.getTotalCount()).toBe(1);
    });

    it('TTL defaults to MAILBOX_DEFAULT_TTL_MS when not specified', () => {
      const store = new MailboxStore();
      const now = new Date();
      const result = store.store({ id: 'def_ttl', recipientId: 'u', ciphertext: 'ct', now });
      expect(result.stored).toBe(true);
      if (result.stored) {
        const expiresAt = new Date(result.envelope.expiresAt).getTime();
        expect(expiresAt).toBeGreaterThanOrEqual(now.getTime() + MAILBOX_DEFAULT_TTL_MS - 1000);
        expect(expiresAt).toBeLessThanOrEqual(now.getTime() + MAILBOX_DEFAULT_TTL_MS + 1000);
      }
    });

    it('TTL is clamped to MAILBOX_MAX_TTL_MS even when caller specifies more', () => {
      const store = new MailboxStore();
      const now = new Date();
      const result = store.store({
        id: 'capped_ttl',
        recipientId: 'u',
        ciphertext: 'ct',
        ttlMs: MAILBOX_MAX_TTL_MS * 10,
        now,
      });
      expect(result.stored).toBe(true);
      if (result.stored) {
        const expiresAt = new Date(result.envelope.expiresAt).getTime();
        expect(expiresAt).toBeLessThanOrEqual(now.getTime() + MAILBOX_MAX_TTL_MS + 1000);
      }
    });
  });

  describe('diagnostics endpoint (non-production)', () => {
    it('GET /api/mailbox-diagnostics returns totals in test mode', async () => {
      const { app, mailboxStore } = buildApp('test');
      mailboxStore.store({ id: 'diag1', recipientId: 'dx', ciphertext: 'ct' });
      const res = await request(app).get('/api/mailbox-diagnostics');
      expect(res.status).toBe(200);
      expect(res.body.totalEnvelopes).toBe(1);
      expect(res.body.defaultTtlMs).toBe(MAILBOX_DEFAULT_TTL_MS);
      expect(res.body.maxTtlMs).toBe(MAILBOX_MAX_TTL_MS);
    });

    it('GET /api/mailbox-diagnostics returns 404 in production mode', async () => {
      const { app } = buildApp('production');
      const res = await request(app).get('/api/mailbox-diagnostics');
      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/mailbox/:recipientId/wait (OPEN-44 long-poll)', () => {
    it('answers at once when an envelope newer than `since` exists, with ids only', async () => {
      const { app } = buildApp();
      await request(app).post('/api/mailbox/sleeper').send({ id: 'env_wait_1', ciphertext: FAKE_CIPHERTEXT });
      const res = await request(app).get('/api/mailbox/sleeper/wait').query({ timeoutMs: 50 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ changed: true, ids: ['env_wait_1'] });
      expect(typeof res.body.latest).toBe('string');
      expect(JSON.stringify(res.body)).not.toContain('fakeblob');
    });

    it('holds the request until an envelope is posted for that recipient', async () => {
      const { app } = buildApp();
      const first = await request(app).get('/api/mailbox/sleeper/wait').query({ timeoutMs: 50 });
      expect(first.body).toMatchObject({ changed: false, ids: [] });
      const since = new Date(Date.now() - 1).toISOString();
      const waiting = request(app).get('/api/mailbox/sleeper/wait').query({ since, timeoutMs: 5_000 }).then((r) => r);
      await new Promise((resolve) => setTimeout(resolve, 50));
      // Another recipient's mail does not wake it.
      await request(app).post('/api/mailbox/someone-else').send({ id: 'env_other', ciphertext: FAKE_CIPHERTEXT });
      const started = Date.now();
      await request(app).post('/api/mailbox/sleeper').send({ id: 'env_wake', ciphertext: FAKE_CIPHERTEXT });
      const res = await waiting;
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(res.body).toMatchObject({ changed: true, ids: ['env_wake'] });
    });

    it('times out with changed:false when nothing arrives', async () => {
      const { app } = buildApp();
      const since = new Date().toISOString();
      const res = await request(app).get('/api/mailbox/sleeper/wait').query({ since, timeoutMs: 60 });
      expect(res.body).toMatchObject({ changed: false });
    });

    it('an embedded node forwards the wait to the hub and returns the hub answer', async () => {
      const app = express();
      app.use(express.json());
      const hubRelayClient = {
        postMailboxEnvelope: jest.fn().mockResolvedValue(undefined),
        listMailboxEnvelopes: jest.fn().mockResolvedValue([]),
        waitMailbox: jest.fn().mockResolvedValue({ changed: true, ids: ['hub_env'], latest: '2026-10-11T00:00:00.000Z' }),
      };
      registerMailboxRoutes(app, { mailboxStore: new MailboxStore(), hubRelayClient: hubRelayClient as never, nodeEnv: 'test' });
      const res = await request(app).get('/api/mailbox/sleeper/wait').query({ since: '2026-10-10T00:00:00.000Z', timeoutMs: 5_000 });
      expect(res.body).toEqual({ changed: true, ids: ['hub_env'], latest: '2026-10-11T00:00:00.000Z' });
      expect(hubRelayClient.waitMailbox).toHaveBeenCalledWith('sleeper', '2026-10-10T00:00:00.000Z', 5_000, expect.anything(), undefined, expect.objectContaining({ waitMs: 5_000 }));
    });

    // A phone that changed networks was deaf to its mailbox for up to four minutes (2026-12-24).
    it('an embedded node asks the hub again when its waiting request is cut, and stops when the wait ends', async () => {
      const app = express();
      app.use(express.json());
      const answers: Array<() => Promise<{ changed: boolean; ids: string[]; latest: string }>> = [
        () => Promise.reject(new Error('fetch failed: ECONNABORTED')),
        () => Promise.reject(new Error('fetch failed: ENETUNREACH')),
        () => Promise.resolve({ changed: true, ids: ['hub_env'], latest: '2026-12-24T00:00:00.000Z' }),
      ];
      const waitMailbox = jest.fn(() => (answers.shift() ?? (() => Promise.reject(new Error('still offline'))))());
      registerMailboxRoutes(app, {
        mailboxStore: new MailboxStore(),
        hubRelayClient: { postMailboxEnvelope: jest.fn(), listMailboxEnvelopes: jest.fn().mockResolvedValue([]), waitMailbox } as never,
        nodeEnv: 'test',
      });
      const ask = (timeoutMs: number) => request(app).get('/api/mailbox/mover/wait').query({ since: '2026-12-23T00:00:00.000Z', timeoutMs });
      const res = await ask(10_000);
      expect(res.body).toEqual({ changed: true, ids: ['hub_env'], latest: '2026-12-24T00:00:00.000Z' });
      expect(waitMailbox).toHaveBeenCalledTimes(3);

      expect((await ask(700)).body).toMatchObject({ changed: false });
      const asked = waitMailbox.mock.calls.length;
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      expect(waitMailbox).toHaveBeenCalledTimes(asked);
    });
  });
});
