import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'crypto';
import SEA from 'gun/sea';
import {
  appendBackgroundEvent,
  BACKGROUND_AGENT_MAX_EVENTS,
  backgroundTalkPassesPolicy,
  classifyBackgroundResponse,
  resolveBackgroundTalkAnswers,
  responseIdForBackgroundAnswers,
  type BackgroundAgentEvent,
  type BackgroundTalkAgentConfig,
} from '../../shared/background-talk-agent';
import {
  isP2PMeshTalkBodyPayload,
  isP2PMeshTalkResponsePayload,
  type P2PMeshTalkResponsePayload,
} from '../../shared/p2p-mesh-protocol';

type SeaPair = { pub: string; priv: string; epub: string; epriv: string };
type RemoteEnvelope = { id: string; ciphertext: string };
const DISCARD_ENVELOPE = Symbol('discard-envelope');
class StaleBackgroundSessionError extends Error {}
export class StaleBackgroundPolicyError extends Error {}

export type BackgroundTalkAgentStatus = {
  provisioned: boolean;
  enabled: boolean;
  userId?: string;
  pendingEvents: number;
};

export type BackgroundDrain = { events: BackgroundAgentEvent[]; discardedIds: string[] };

/** Android-only, loopback-owned background mailbox processor. */
export class BackgroundTalkAgent {
  private pair: SeaPair | null = null;
  private config: BackgroundTalkAgentConfig | null = null;
  private events: BackgroundAgentEvent[] = [];
  private drainPromise: Promise<{ result: BackgroundDrain; config: BackgroundTalkAgentConfig | null; pair: SeaPair | null }> | null = null;
  private sessionReady: Promise<void> = Promise.resolve();
  private journalWrites: Promise<void> = Promise.resolve();
  private identityGeneration = 0;

  constructor(
    private readonly apiBase: string,
    private readonly journalPath: string,
    private readonly relayEnvelope?: (
      recipientId: string,
      envelope: { id: string; ciphertext: string },
    ) => Promise<void>,
  ) {}

  async provision(config: BackgroundTalkAgentConfig, pair: SeaPair): Promise<void> {
    if (config.version !== 1 || !config.userId || config.userId.length > 256) {
      throw new Error('invalid background agent configuration');
    }
    if (![pair.pub, pair.priv, pair.epub, pair.epriv].every((value) => typeof value === 'string' && value.length > 0)) {
      throw new Error('invalid SEA pair');
    }
    if (config.publicKey !== undefined && config.publicKey !== pair.pub) {
      // Native custody now holds another identity's keys than the policy was approved for. Stop
      // the running session too: keeping it would go on answering under the previous snapshot.
      this.stop();
      throw new Error('background policy is for a different key');
    }
    if (config.revision !== undefined && (!Number.isSafeInteger(config.revision) || config.revision < 0)) {
      throw new Error('invalid background policy revision');
    }
    const current = this.config;
    if (current && this.pair?.pub === pair.pub && current.userId === config.userId.trim()
      && current.revision !== undefined && config.revision !== undefined && config.revision < current.revision) {
      throw new StaleBackgroundPolicyError('stale background policy revision');
    }
    const identityChanged = !this.pair || this.config?.userId !== config.userId.trim() || (['pub', 'priv', 'epub', 'epriv'] as const)
      .some((key) => this.pair?.[key] !== pair[key]);
    const nextConfig: BackgroundTalkAgentConfig = {
      ...config,
      userId: config.userId.trim(),
      stageName: config.stageName.trim().slice(0, 200),
      activeRoomId: config.activeRoomId.trim().slice(0, 256),
    };
    // Native polls provision repeatedly. Keep a stable session for unchanged snapshots, while
    // making a changed policy, scope or key immediately invalidate work currently awaiting I/O.
    if (JSON.stringify(this.config) === JSON.stringify(nextConfig)
      && this.pair && Object.keys(pair).every((key) => this.pair?.[key as keyof SeaPair] === pair[key as keyof SeaPair])) return this.sessionReady;
    const previousReady = this.sessionReady;
    const previousDrain = this.drainPromise;
    const previousWrites = this.journalWrites;
    this.pair = { ...pair };
    this.config = nextConfig;
    if (identityChanged) {
      const generation = ++this.identityGeneration;
      this.events = [];
      this.sessionReady = previousReady.catch(() => undefined).then(async () => {
        // An older drain may already be writing its encrypted journal. Let it settle before
        // reading the new identity's journal, so the old write cannot overwrite newer work.
        await previousDrain?.catch(() => undefined);
        await previousWrites.catch(() => undefined);
        if (this.identityGeneration === generation) await this.loadJournal(generation);
      });
    }
    await this.sessionReady;
  }

  /**
   * Drop the running session (keys and policy) without deleting the encrypted journal, so
   * in-flight work sees a changed session and sends nothing more under it.
   */
  private stop(): void {
    this.pair = null;
    this.config = null;
    this.events = [];
    this.identityGeneration += 1;
  }

  /** Erase this device: drop the person's keys, settings and events, and their journal file. */
  async forget(): Promise<void> {
    this.stop();
    await fs.rm(this.journalPath, { force: true });
  }

  status(): BackgroundTalkAgentStatus {
    return {
      provisioned: !!this.pair && !!this.config,
      enabled: !!this.config?.enabled,
      ...(this.config?.userId ? { userId: this.config.userId } : {}),
      pendingEvents: this.events.length,
    };
  }

  listEvents(): BackgroundAgentEvent[] {
    return this.events.map((event) => structuredClone(event));
  }

  async acknowledge(eventIds: string[]): Promise<void> {
    await this.sessionReady;
    const ids = new Set(eventIds.map(String));
    if (ids.size === 0) return;
    this.events = this.events.filter((event) => !ids.has(event.id));
    await this.saveJournal();
  }

  async drain(): Promise<BackgroundAgentEvent[]> {
    return (await this.drainDetailed()).events;
  }

  async drainDetailed(): Promise<BackgroundDrain> {
    if (!this.drainPromise) {
      const ready = this.sessionReady;
      this.drainPromise = ready.then(async () => {
        const config = this.config;
        const pair = this.pair;
        return { result: await this.drainOnce(), config, pair };
      }).finally(() => { this.drainPromise = null; });
    }
    const completed = await this.drainPromise;
    // A second caller may have joined an old drain after a new policy was provisioned. Never
    // expose the old session's results to the new one, even if some work completed before the swap.
    return completed.config === this.config && completed.pair === this.pair
      ? completed.result : { events: [], discardedIds: [] };
  }

  private requireSession(config: BackgroundTalkAgentConfig, pair: SeaPair): void {
    if (this.config !== config || this.pair !== pair || !config.enabled) throw new StaleBackgroundSessionError();
  }

  private async drainOnce(): Promise<BackgroundDrain> {
    const config = this.config;
    const pair = this.pair;
    if (!config?.enabled || !pair || !config.activeRoomId) return { events: [], discardedIds: [] };
    const response = await fetch(`${this.apiBase}/api/mailbox/${encodeURIComponent(config.userId)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`mailbox fetch failed: HTTP ${response.status}`);
    const body = await response.json() as { envelopes?: RemoteEnvelope[] };
    this.requireSession(config, pair);
    const created: BackgroundAgentEvent[] = [];
    const discardedIds: string[] = [];
    for (const envelope of Array.isArray(body.envelopes) ? body.envelopes : []) {
      if (!envelope?.id || !envelope.ciphertext) continue;
      // Keep unacknowledged UI work rather than evicting it when the bounded journal fills.
      // A replay of an already journaled envelope can still finish its interrupted deletion.
      if (this.events.length >= BACKGROUND_AGENT_MAX_EVENTS
        && !this.events.some((event) => event.id === `background:${envelope.id}`)) continue;
      try {
        const payload = await this.decryptOuter(envelope.ciphertext, pair);
        this.requireSession(config, pair);
        const event = isP2PMeshTalkBodyPayload(payload as any)
          ? await this.processTalkBody(envelope.id, payload as any, config, pair)
          : isP2PMeshTalkResponsePayload(payload as any)
            ? await this.processTalkResponse(envelope.id, payload as P2PMeshTalkResponsePayload, config, pair)
            : null;
        this.requireSession(config, pair);
        if (event === DISCARD_ENVELOPE) {
          await this.deleteEnvelope(config.userId, envelope.id);
          discardedIds.push(envelope.id);
          continue;
        }
        if (!event) continue;
        this.events = appendBackgroundEvent(this.events, event);
        await this.saveJournal();
        this.requireSession(config, pair);
        await this.deleteEnvelope(config.userId, envelope.id);
        created.push(event);
      } catch (error) {
        if (error instanceof StaleBackgroundSessionError) break;
        // Leave the envelope for a later retry. Unsupported payloads intentionally reach here
        // only when malformed; other mailbox kinds are skipped above and remain for the UI.
        if (error instanceof UnsupportedEnvelopeError) continue;
        // eslint-disable-next-line no-console
        console.warn(`[background-agent] envelope ${envelope.id} retained:`, error);
      }
    }
    return { events: created, discardedIds };
  }

  private async processTalkBody(
    envelopeId: string,
    payload: any,
    config: BackgroundTalkAgentConfig,
    pair: SeaPair,
  ): Promise<BackgroundAgentEvent | typeof DISCARD_ENVELOPE | null> {
    if (payload.authorId === config.userId || payload.roomId !== config.activeRoomId) return DISCARD_ENVELOPE;
    if (!backgroundTalkPassesPolicy(config, payload)) return DISCARD_ENVELOPE;
    try {
      const block = await fetch(
        `${this.apiBase}/api/users/${encodeURIComponent(config.userId)}/block-status/${encodeURIComponent(payload.authorId)}`,
        { cache: 'no-store' },
      );
      if (block.ok && !!((await block.json()) as { eitherBlocked?: boolean }).eitherBlocked) return DISCARD_ENVELOPE;
    } catch {
      // Match foreground behavior: an unavailable block-status lookup is not itself a block.
    }
    this.requireSession(config, pair);
    const answers = resolveBackgroundTalkAnswers(config, payload);
    let responsePayload: P2PMeshTalkResponsePayload | undefined;
    if (answers && answers.length > 0) {
      const authorEpub = String(payload.authorEpub || '').trim();
      if (!authorEpub) return null;
      const secret = await SEA.secret(authorEpub, pair as any);
      if (!secret) throw new Error('could not derive author secret');
      const responseId = await responseIdForBackgroundAnswers(payload.talkId, config.userId, answers);
      const now = new Date().toISOString();
      const payloadCiphertext = await SEA.encrypt(JSON.stringify({
        responderName: config.stageName,
        authorName: String(payload.authorName || payload.authorId),
        answers,
        isChatbotResponse: true,
        transportMode: 'mesh-p2p',
      }), secret);
      responsePayload = {
        responseId,
        talkId: payload.talkId,
        authorId: payload.authorId,
        responderId: config.userId,
        submittedAt: now,
        respondedAt: now,
        version: 1,
        encryption: 'sea-ecdh-v1',
        payloadCiphertext: String(payloadCiphertext),
        transportMode: 'mesh-p2p',
        responderEpub: pair.epub,
      };
      const outerCiphertext = await SEA.encrypt(JSON.stringify(responsePayload), secret);
      const envelope = {
        id: `mbx_${responseId}`,
        ciphertext: JSON.stringify({ senderEpub: pair.epub, ct: outerCiphertext }),
      };
      this.requireSession(config, pair);
      const post = await fetch(`${this.apiBase}/api/mailbox/${encodeURIComponent(payload.authorId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envelope),
      });
      if (post.status !== 201) throw new Error(`response mailbox post failed: HTTP ${post.status}`);
      // The generic embedded-node route relays asynchronously so the foreground UI stays fast.
      // An unattended outbox has a stronger contract: retain the incoming Talk until the shared
      // hub has accepted the response. Re-posting is idempotent on the deterministic envelope id.
      this.requireSession(config, pair);
      if (this.relayEnvelope) await this.relayEnvelope(payload.authorId, envelope);
    }
    const event: BackgroundAgentEvent = {
      version: 1,
      id: `background:${envelopeId}`,
      kind: 'incoming-talk',
      createdAt: new Date().toISOString(),
      envelopeId,
      payload,
      ...(answers && answers.length > 0 ? { answers } : {}),
      ...(responsePayload ? { response: responsePayload } : {}),
    };
    return event;
  }

  private async processTalkResponse(
    envelopeId: string,
    payload: P2PMeshTalkResponsePayload,
    config: BackgroundTalkAgentConfig,
    pair: SeaPair,
  ): Promise<BackgroundAgentEvent | null> {
    if (payload.authorId !== config.userId || !payload.responderEpub) return null;
    const secret = await SEA.secret(payload.responderEpub, pair as any);
    if (!secret) throw new Error('could not derive responder secret');
    const decrypted = await SEA.decrypt(payload.payloadCiphertext, secret);
    if (!decrypted) throw new Error('could not decrypt talk response');
    const privatePayload = typeof decrypted === 'string' ? JSON.parse(decrypted) : decrypted;
    const answers = Array.isArray((privatePayload as any)?.answers) ? (privatePayload as any).answers : [];
    const classification = classifyBackgroundResponse(config, payload, answers);
    if (!classification) return null;
    return {
      version: 1,
      id: `background:${envelopeId}`,
      kind: 'talk-response',
      createdAt: new Date().toISOString(),
      envelopeId,
      payload,
      ...classification,
    };
  }

  private async decryptOuter(ciphertext: string, pair: SeaPair): Promise<unknown> {
    let wrapper: { senderEpub?: string; ct?: string };
    try { wrapper = JSON.parse(ciphertext); } catch { throw new UnsupportedEnvelopeError(); }
    if (!wrapper.senderEpub || !wrapper.ct) throw new UnsupportedEnvelopeError();
    const secret = await SEA.secret(wrapper.senderEpub, pair as any);
    const decrypted = secret ? await SEA.decrypt(wrapper.ct, secret) : null;
    if (!decrypted) throw new Error('mailbox envelope decryption failed');
    return typeof decrypted === 'string' ? JSON.parse(decrypted) : decrypted;
  }

  private async deleteEnvelope(userId: string, envelopeId: string): Promise<void> {
    const deleted = await fetch(
      `${this.apiBase}/api/mailbox/${encodeURIComponent(userId)}/${encodeURIComponent(envelopeId)}`,
      { method: 'DELETE' },
    );
    if (!deleted.ok) throw new Error(`mailbox delete failed: HTTP ${deleted.status}`);
  }

  private async loadJournal(generation: number): Promise<void> {
    const pair = this.pair;
    const userId = this.config?.userId;
    if (!pair || !userId) return;
    try {
      const scoped = this.journalFor(pair, userId);
      let ciphertext: string;
      let legacy = false;
      try {
        ciphertext = await fs.readFile(scoped, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        // A pre-migration journal belongs only to the identity that can decrypt it. A scoped
        // journal, even an empty one, always wins so old acknowledged events cannot reappear.
        ciphertext = await fs.readFile(this.journalPath, 'utf8');
        legacy = true;
      }
      const decrypted = await SEA.decrypt(ciphertext, pair as any);
      const parsed = typeof decrypted === 'string' ? JSON.parse(decrypted) : decrypted;
      if (legacy && Array.isArray(parsed)) {
        // Bind an old unscoped journal to the first successfully decrypted user/key pair.
        // The same SEA key later paired with a different app user must not inherit its events.
        const marker = `${this.journalPath}.legacy-owner`;
        const owner = path.basename(scoped);
        try { await fs.writeFile(marker, owner, { flag: 'wx', mode: 0o600 }); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || await fs.readFile(marker, 'utf8') !== owner) return;
        }
      }
      if (this.identityGeneration === generation) this.events = Array.isArray(parsed) ? parsed.slice(-500) : [];
    } catch {
      if (this.identityGeneration === generation) this.events = [];
    }
  }

  private async saveJournal(): Promise<void> {
    const pair = this.pair;
    const userId = this.config?.userId;
    if (!pair || !userId) return;
    const events = this.events;
    const journal = this.journalFor(pair, userId);
    const write = this.journalWrites.catch(() => undefined).then(async () => {
      await fs.mkdir(path.dirname(journal), { recursive: true });
      const ciphertext = await SEA.encrypt(JSON.stringify(events), pair as any);
      const temporary = `${journal}.tmp`;
      await fs.writeFile(temporary, String(ciphertext), { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporary, journal);
    });
    this.journalWrites = write;
    await write;
  }

  private journalFor(pair: SeaPair, userId: string): string {
    return `${this.journalPath}.${createHash('sha256').update(JSON.stringify([pair.pub, userId])).digest('hex')}`;
  }
}

class UnsupportedEnvelopeError extends Error {}
