/**
 * Mailbox routes — encrypted offline envelope store (spec §23.6 "Offline delivery").
 *
 * Endpoints:
 *   POST   /api/mailbox/:recipientId          store a ciphertext envelope
 *   GET    /api/mailbox/:recipientId          list non-expired envelopes
 *   DELETE /api/mailbox/:recipientId/:id      ack/delete after successful local processing; body
 *                                             { proof } opens the envelope's lock (mailbox-ack.ts)
 *   GET    /api/mailbox/:recipientId/wait     long-poll: ids only, answered when an envelope newer
 *                                             than `since` exists/arrives or after `timeoutMs`.
 *                                             `held=1`: a blank goes ahead as soon as the wait begins;
 *                                             `knocks=<channel>&after=<cursor>`: brings contact requests too
 *
 * The server NEVER sees plaintext — ciphertext is an opaque string produced by the sender
 * using SEA ECDH against the recipient's epub key. The server only knows {recipientId,
 * envelopeId, expiresAt}; it does not know the sender or the content type.
 *
 * GET and wait are for the mailbox's owner: `X-IinPublic-Mailbox-Look` carries a signature by the user's key
 * (mailbox-look-gate.ts). A refused look gets 401 with the hub's time.
 *
 * `?proves=1` on GET and wait: the app can prove what it deletes. It also gets the envelopes that somebody
 * deleted without a proof; every other caller finds those gone.
 *
 * Drain-then-delete contract:
 *   Clients call GET to drain, process each envelope locally, then DELETE each one.
 *   A crash between GET and DELETE means the envelope is re-delivered on the next boot
 *   (idempotent because handleMeshTalkResponse dedupes on responseId).
 */

import type express from 'express';
import {
  MailboxStore,
  MAILBOX_DEFAULT_TTL_MS,
  MAILBOX_MAX_TTL_MS,
  MAILBOX_MAX_CIPHERTEXT_BYTES,
  type MailboxEnvelope,
  type StoreEnvelopeResult,
} from '../services/mailbox-store';
import type { TechSupportDurableStore } from '../services/techsupport-durable-store';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { mailboxAckLockOf, opensMailboxAck } from '../../shared/mailbox-ack';
import { MAILBOX_LOOK_HEADER } from '../../shared/mailbox-look';
import type { MailboxLookGate } from '../services/mailbox-look-gate';
import { MailboxSenderLimits } from '../services/mailbox-sender-limits';
import { senderAddress } from '../services/sender-address';
import type { EmbeddedHubRelayClientLike } from '../../node-app/embedded-hub-relay-client';
import { HubLine } from '../../node-app/hub-line';
import { NEARBY_KNOCK_CHANNEL } from '../../shared/nearby-v3-knock';
import { QUIET_LINE } from '../../shared/quiet-line-pace';
import { NearbyKnockMailbox } from '../services/nearby-knock-mailbox';

export type RegisterMailboxRoutesDeps = {
  mailboxStore: MailboxStore;
  /** TechSupport's mail goes to the durable, radisk-backed store instead of the generic
   * in-memory/TTL one — see techsupport-durable-store.ts's doc comment for why. Every other
   * recipient is unaffected. */
  techSupportStore?: TechSupportDurableStore;
  /**
   * docs/TODO.md K7 follow-on: found via a real-hardware test
   * (09-android-techsupport-delegate-answers) — a TechSupport DELEGATE is an ORDINARY user id,
   * so mail addressed to one lands in the generic `mailboxStore` below, which (unlike
   * `techSupportStore`) has no durability or hub-visibility story of its own. An embedded node
   * dials the hub "for discovery only" (embedded-node.ts), so without this relay a delegate's
   * own separate device/process never sees mail a sender's embedded node stored only locally.
   */
  hubRelayClient?: EmbeddedHubRelayClientLike;
  /** Contact requests kept here for their recipients. */
  knocks?: NearbyKnockMailbox;
  /** A phone's open request at the hub. */
  hubLine?: HubLine;
  nodeEnv?: string | undefined;
  /** Who may look into a mailbox. Left out: everybody (tests of the store behind it). */
  mayLook?: MailboxLookGate;
  /** What one network address may leave here. */
  senderLimits?: MailboxSenderLimits;
  senderAddressOf?: (req: express.Request) => string | null;
};

/**
 * MailboxStore's methods are synchronous; TechSupportDurableStore's are async (Gun reads).
 * Union return types let both satisfy this interface, and every call site `await`s the result —
 * awaiting a plain (non-Promise) value is a no-op pass-through, so this costs nothing for the
 * sync store.
 */
type MailboxLike = {
  store(params: { id: string; recipientId: string; ciphertext: string; ttlMs?: number }):
    | StoreEnvelopeResult
    | Promise<StoreEnvelopeResult>;
  list(recipientId: string, now?: Date, withHidden?: boolean): MailboxEnvelope[] | Promise<MailboxEnvelope[]>;
  /** Without it (TechSupport's own store) a locked envelope is never deleted without a proof. */
  hide?(recipientId: string, envelopeId: string): boolean;
  delete(recipientId: string, envelopeId: string): boolean | Promise<boolean>;
  getTotalCount(): number | Promise<number>;
  getQueueSizes(): Record<string, number> | Promise<Record<string, number>>;
};

/** OPEN-44 long-poll bounds: how long a phone may wait at the hub, and its own service at its node. */
export const MAILBOX_WAIT_DEFAULT_MS = 4 * 60_000;
export const MAILBOX_WAIT_MAX_MS = QUIET_LINE.maxMs + 20_000;
const MAILBOX_NODE_WAIT_MAX_MS = 60 * 60_000;
/** Said to the phone's service with a list of mail: it need not look often. */
const HUB_LINE_HEADER = 'X-IinPublic-Hub-Line';
/**
 * When a phone's wait at the hub is repeated after it failed: every second while a new network
 * settles, then the pause doubles up to the last value.
 */
const HUB_WAIT_RETRY_MS = 1_000;
const HUB_WAIT_SETTLING_MS = 20_000;
const HUB_WAIT_RETRY_MAX_MS = 30_000;
/** A phone that changes networks leaves a dead wait behind each time, until its time is up. */
const MAILBOX_WAITERS_PER_RECIPIENT = 16;

export type MailboxWaitResult = { changed: boolean; ids: string[]; latest: string };

/** Envelopes stored after `since` (ISO), and the newest createdAt overall. */
export function mailboxWaitSnapshot(envelopes: readonly MailboxEnvelope[], since: string): MailboxWaitResult {
  const sinceMs = Date.parse(since);
  const ids = envelopes.map((envelope) => envelope.id).filter(Boolean);
  const latest = envelopes.reduce((max, envelope) => (envelope.createdAt > max ? envelope.createdAt : max), since || '');
  const changed = envelopes.some((envelope) =>
    !Number.isFinite(sinceMs) || Date.parse(envelope.createdAt) > sinceMs);
  return { changed: since === '' ? ids.length > 0 : changed, ids, latest };
}

export function registerMailboxRoutes(
  app: express.Application,
  {
    mailboxStore, techSupportStore, hubRelayClient, nodeEnv,
    knocks = new NearbyKnockMailbox(), hubLine = new HubLine(knocks),
    mayLook = async () => 'unsigned', senderLimits = new MailboxSenderLimits(), senderAddressOf = senderAddress,
  }: RegisterMailboxRoutesDeps,
): void {
  const storeFor = (recipientId: string): MailboxLike =>
    recipientId === TECHSUPPORT_ROOT_USER_ID && techSupportStore ? techSupportStore : mailboxStore;
  // OPEN-44: open long-polls per recipient, woken by a store for that recipient.
  const waiters = new Map<string, Set<() => void>>();
  const wakeWaiters = (recipientId: string): void => {
    const set = waiters.get(recipientId);
    if (!set) return;
    waiters.delete(recipientId);
    for (const wake of set) wake();
  };

  /** Answers the request itself and returns false if this one may not look. */
  const lookAllowed = async (req: express.Request, res: express.Response, recipientId: string): Promise<boolean> => {
    if (await mayLook(req, recipientId) !== 'refused') return true;
    res.status(401).json({ error: 'only the owner of this mailbox can look into it', hubTime: Date.now() });
    return false;
  };

  // ── POST /api/mailbox/:recipientId ────────────────────────────────────────
  // Store a ciphertext envelope for an offline recipient.
  // Body: { id: string, ciphertext: string, ttlMs?: number }
  app.post('/api/mailbox/:recipientId', async (req, res) => {
    try {
      const recipientId = String(req.params.recipientId || '').trim();
      if (!recipientId) {
        res.status(400).json({ error: 'recipientId is required' });
        return;
      }
      const body = req.body || {};
      const envelopeId = String(body.id || '').trim();
      const ciphertext = String(body.ciphertext || '').trim();
      if (!envelopeId) {
        res.status(400).json({ error: 'id is required' });
        return;
      }
      if (!ciphertext) {
        res.status(400).json({ error: 'ciphertext is required' });
        return;
      }
      // Validate ciphertext size before hitting the store (returns 400, not 429).
      if (Buffer.byteLength(ciphertext, 'utf8') > MAILBOX_MAX_CIPHERTEXT_BYTES) {
        res.status(400).json({ error: `ciphertext exceeds ${MAILBOX_MAX_CIPHERTEXT_BYTES} byte limit` });
        return;
      }
      // Optional TTL override — reject values outside [1, MAX_TTL_MS].
      let ttlMs: number | undefined;
      if (body.ttlMs != null) {
        const raw = Number(body.ttlMs);
        if (!Number.isFinite(raw) || raw < 1) {
          res.status(400).json({ error: 'ttlMs must be a positive number' });
          return;
        }
        if (raw > MAILBOX_MAX_TTL_MS) {
          res.status(400).json({ error: `ttlMs exceeds maximum of ${MAILBOX_MAX_TTL_MS} ms` });
          return;
        }
        ttlMs = raw;
      }
      const address = senderAddressOf(req);
      if (!senderLimits.allows(address, recipientId, envelopeId)) {
        res.status(429).json({ error: 'too many messages from this address are waiting' });
        return;
      }
      const storeParams: Parameters<MailboxLike['store']>[0] = { id: envelopeId, recipientId, ciphertext };
      if (ttlMs != null) storeParams.ttlMs = ttlMs;
      const result = await storeFor(recipientId).store(storeParams);
      if (!result.stored) {
        res.status(429).json({ error: result.reason });
        return;
      }
      senderLimits.add(address, recipientId, envelopeId, Date.parse(result.envelope.expiresAt));
      wakeWaiters(recipientId);
      // docs/TODO.md K7 follow-on: an embedded node's local store (generic or TechSupport's own
      // durable one) is invisible to every other device/process without this — found via a real
      // Honor-phone-as-delegate test where her fan-out envelope never reached the shared hub.
      if (hubRelayClient) {
        const relayParams: { id: string; ciphertext: string; ttlMs?: number } = { id: envelopeId, ciphertext };
        if (ttlMs != null) relayParams.ttlMs = ttlMs;
        // "Stored" means that the hub has it: nobody can fetch the copy kept here. Answered before
        // the hub had it, a message written without a network was taken off the sender's list, said
        // "Queued for delivery" and never left the phone (BUG-14, 2026-12-26).
        try {
          await hubRelayClient.postMailboxEnvelope(recipientId, relayParams);
        } catch (error) {
          const status = Number((error as { status?: unknown })?.status);
          res.status(status >= 400 && status < 500 ? status : 503)
            .json({ error: `the hub does not have it yet: ${(error as Error)?.message ?? String(error)}` });
          return;
        }
      }
      res.status(201).json({ stored: true, envelope: stripCiphertext(result.envelope) });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  let lastHubListWarnAt = Number.NEGATIVE_INFINITY;
  // ── GET /api/mailbox/:recipientId ─────────────────────────────────────────
  // List all non-expired envelopes for a recipient (full ciphertext included).
  app.get('/api/mailbox/:recipientId', async (req, res) => {
    try {
      const recipientId = String(req.params.recipientId || '').trim();
      if (!recipientId) {
        res.status(400).json({ error: 'recipientId is required' });
        return;
      }
      if (!await lookAllowed(req, res, recipientId)) return;
      let envelopes = await storeFor(recipientId).list(recipientId, undefined, req.query.proves === '1');
      if (hubRelayClient) {
        hubLine.checkOverdue();
        if (hubLine.up) res.set(HUB_LINE_HEADER, 'up');
        try {
          const remote = await hubRelayClient.listMailboxEnvelopes(recipientId, req.get(MAILBOX_LOOK_HEADER));
          const byId = new Map<string, MailboxEnvelope>();
          for (const envelope of [...envelopes, ...remote]) {
            if (envelope?.id) byId.set(envelope.id, envelope);
          }
          envelopes = Array.from(byId.values());
        } catch (error) {
          // Embedded nodes remain usable offline; local/already-cached envelopes still return.
          // Say why, at most every 30 s: after a Wi-Fi flap a phone answered "no envelopes" for a
          // minute while the hub held one (native-app/12, 2026-11-09) and nothing logged the cause.
          const now = Date.now();
          if (now - lastHubListWarnAt >= 30_000) {
            lastHubListWarnAt = now;
            const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
            console.warn(`[mailbox] hub list failed: ${(error as Error)?.message ?? error}${cause ? ` (cause: ${cause.code ?? ''} ${cause.message ?? ''})` : ''}`);
          }
        }
      }
      res.json({ recipientId, envelopes, count: envelopes.length });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // ── GET /api/mailbox/:recipientId/wait ────────────────────────────────────
  // OPEN-44: a phone whose vendor power layer withholds every background timer can still be woken
  // by incoming network data. Its always-on service keeps this request open; the response (ids
  // only, never ciphertext) arrives the moment an envelope is stored for it, or at the timeout,
  // when it simply re-asks. An embedded node forwards the wait to the hub, where senders post.
  app.get('/api/mailbox/:recipientId/wait', async (req, res) => {
    try {
      const recipientId = String(req.params.recipientId || '').trim();
      if (!recipientId) {
        res.status(400).json({ error: 'recipientId is required' });
        return;
      }
      if (!await lookAllowed(req, res, recipientId)) return;
      const since = typeof req.query.since === 'string' ? req.query.since.slice(0, 40) : '';
      const requested = Number(req.query.timeoutMs);
      const timeoutMs = Number.isFinite(requested) && requested > 0
        ? Math.min(hubRelayClient ? MAILBOX_NODE_WAIT_MAX_MS : MAILBOX_WAIT_MAX_MS, requested)
        : MAILBOX_WAIT_DEFAULT_MS;
      const snapshot = async (): Promise<MailboxWaitResult> =>
        mailboxWaitSnapshot(await storeFor(recipientId).list(recipientId, undefined, req.query.proves === '1'), since);
      const channel = !hubRelayClient && NEARBY_KNOCK_CHANNEL.test(String(req.query.knocks || '')) ? String(req.query.knocks) : '';
      const after = Math.max(0, Math.floor(Number(req.query.after) || 0));
      const withKnocks = async (result: MailboxWaitResult) => (channel ? { ...result, ...await knocks.read(channel, after, 0) } : result);
      const now = await snapshot();
      const knocked = channel ? (await knocks.read(channel, after, 0)).knocks.length : 0;
      if (now.changed || knocked) {
        res.json(await withKnocks(now));
        return;
      }
      const set = waiters.get(recipientId) ?? new Set<() => void>();
      if (set.size >= MAILBOX_WAITERS_PER_RECIPIENT) {
        res.status(429).json({ error: 'too many waiters for this recipient' });
        return;
      }
      const hubAbort = new AbortController();
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = async (fromHub?: MailboxWaitResult): Promise<void> => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        set.delete(wake);
        stopKnocks?.();
        hubAbort.abort();
        const local = await snapshot().catch(() => now);
        const result: MailboxWaitResult = fromHub
          ? {
              changed: local.changed || fromHub.changed,
              ids: [...new Set([...local.ids, ...fromHub.ids])],
              latest: fromHub.latest > local.latest ? fromHub.latest : local.latest,
            }
          : local;
        if (held) res.end(JSON.stringify(await withKnocks(result)));
        else if (!res.headersSent) res.json(await withKnocks(result));
      };
      const wake = (): void => { void finish(); };
      const stopKnocks = channel ? knocks.watch(channel, wake) : undefined;
      const held = req.query.held === '1';
      // Android closes every connection of a network it leaves, this one too. Not asked again, the
      // phone was deaf to its mailbox until the wait ran out, up to four minutes (2026-12-24).
      const waitAtHub = async (): Promise<void> => {
        const until = Date.now() + timeoutMs;
        const look = req.get(MAILBOX_LOOK_HEADER);
        let failingSince = 0;
        let failures = 0;
        let pauseMs = HUB_WAIT_RETRY_MS;
        while (!finished) {
          const askedAt = Date.now();
          // `timer` stands still while the phone sleeps. Without this, after an hour by the clock the hub was
          // asked to wait for one millisecond, every second, until the timer had caught up (BUG-54).
          if (askedAt >= until) return await finish();
          const line = hubLine.ask(until - askedAt);
          try {
            const answer = await hubRelayClient!.waitMailbox!(recipientId, since, line.waitMs, AbortSignal.any([hubAbort.signal, line.signal]), look, line);
            await line.answered(answer);
            if (failures) console.info(`[mailbox] the hub answered the wait at try ${failures + 1}, asked ${askedAt - failingSince} ms after it first failed`);
            failures = 0;
            if (answer.changed) return await finish(answer);
            // No mail: contact requests, or a quiet line's time was up. Asked again, but never in a rush.
            if (Date.now() - askedAt < HUB_WAIT_RETRY_MS) await new Promise<void>((resolve) => { setTimeout(resolve, HUB_WAIT_RETRY_MS).unref?.(); });
            continue;
          } catch {
            if (finished) return line.dropped();
            if (line.failed()) continue;
            // One that was held open for a while had reached the hub: this is a new interruption.
            if (!failures || Date.now() - askedAt >= HUB_WAIT_SETTLING_MS) {
              failingSince = Date.now();
              failures = 0;
              pauseMs = HUB_WAIT_RETRY_MS;
            }
            failures += 1;
          }
          if (finished) return;
          if (Date.now() - failingSince > HUB_WAIT_SETTLING_MS) pauseMs = Math.min(pauseMs * 2, HUB_WAIT_RETRY_MAX_MS);
          await new Promise<void>((resolve) => { setTimeout(resolve, failures === 1 ? HUB_WAIT_RETRY_MS / 2 : pauseMs).unref?.(); });
        }
      };
      set.add(wake);
      waiters.set(recipientId, set);
      timer = setTimeout(() => { void finish(); }, timeoutMs);
      (timer as ReturnType<typeof setTimeout> & { unref?: () => void }).unref?.();
      req.on('close', () => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        set.delete(wake);
        stopKnocks?.();
        hubAbort.abort();
      });
      if (held) { res.type('json'); res.write(' '); }
      if (hubRelayClient?.waitMailbox) void waitAtHub();
    } catch (error) {
      if (!res.headersSent) res.status(400).json({ error: (error as Error).message });
    }
  });

  // ── DELETE /api/mailbox/:recipientId/:envelopeId ──────────────────────────
  // Acknowledge and delete a drained envelope: with the proof of its sender or receiver, or by the
  // mailbox's owner. While that owner's app does not sign yet, a delete without either only hides a
  // locked envelope, and takes one without a lock out.
  app.delete('/api/mailbox/:recipientId/:envelopeId', async (req, res) => {
    try {
      const recipientId = String(req.params.recipientId || '').trim();
      const envelopeId = String(req.params.envelopeId || '').trim();
      if (!recipientId || !envelopeId) {
        res.status(400).json({ error: 'recipientId and envelopeId are required' });
        return;
      }
      const proof = typeof req.body?.proof === 'string' ? req.body.proof : undefined;
      const store = storeFor(recipientId);
      const lock = mailboxAckLockOf((await store.list(recipientId, undefined, true)).find((e) => e.id === envelopeId)?.ciphertext ?? '');
      const proven = Boolean(lock) && opensMailboxAck(lock!, proof);
      const asker = proven ? 'owner' : await mayLook(req, recipientId);
      const onlyHide = Boolean(lock) && asker !== 'owner';
      if (asker === 'refused' || (onlyHide && !store.hide?.(recipientId, envelopeId))) {
        res.status(403).json({ error: 'only who can open this envelope can delete it' });
        return;
      }
      const deleted = onlyHide ? false : await store.delete(recipientId, envelopeId);
      if (deleted) senderLimits.remove(recipientId, envelopeId);
      if (hubRelayClient?.deleteMailboxEnvelope) {
        try {
          await hubRelayClient.deleteMailboxEnvelope(recipientId, envelopeId, proof, req.get(MAILBOX_LOOK_HEADER));
        } catch {
          // Do not lie about a completed drain: keep the local ack successful, while the remote
          // copy remains available for an idempotent retry after connectivity returns.
        }
      }
      // Return 200 even when already gone — idempotent delete.
      res.json({ deleted });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // ── Diagnostics (non-production) ─────────────────────────────────────────
  if (nodeEnv !== 'production') {
    app.get('/api/mailbox-diagnostics', (_req, res) => {
      res.json({
        totalEnvelopes: mailboxStore.getTotalCount(),
        queueSizes: mailboxStore.getQueueSizes(),
        defaultTtlMs: MAILBOX_DEFAULT_TTL_MS,
        maxTtlMs: MAILBOX_MAX_TTL_MS,
      });
    });
    // What waits for somebody, for tests that look at the hub from outside. Only on a hub that keeps nothing.
    if (process.env.E2E_GUN_MEMORY_ONLY === '1') {
      app.get('/api/mailbox-diagnostics/:recipientId', async (req, res) => {
        const recipientId = String(req.params.recipientId);
        res.json({ envelopes: await storeFor(recipientId).list(recipientId, undefined, true) });
      });
    }
  }
}

/** Strip the ciphertext from an envelope for the POST 201 response (avoid echoing it back). */
function stripCiphertext(envelope: MailboxEnvelope): Omit<MailboxEnvelope, 'ciphertext'> {
  const { ciphertext: _ct, ...rest } = envelope;
  return rest;
}
