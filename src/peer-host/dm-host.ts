/**
 * Direct messages in the app's node (owner direction 2026-12-07: "everything goes into the node").
 *
 * The node owns every ordinary DM session, as it owns the mesh: it keeps the WebRTC links, records
 * sent and arriving messages in the device core, serves a shared file to the person it was shared
 * with, and keeps a file shared with me, whether or not a window is open. The window is a client
 * (`RemoteDmTransport`): it sends and subscribes through `peer.call`, and hears `dm-*` events.
 *
 * What only the window knows is asked of it while it is open (`gui-call`): a conversation's
 * control snapshot and a ledger delta. With no window those answer "nothing", which the sessions
 * already handle. A DM the link cannot deliver goes to the recipient's mailbox from here, journaled
 * in the device core first (`DurableMailboxTransport`), so it survives a node restart.
 */
import type { MailboxLook } from '../shared/mailbox-look';
import type { CoreRequest } from '../core/protocol';
import { parseAttachmentShareMessageText, retractedAttachmentCid } from '../core/attachment-share';
import type { OfficialBuildCredential } from '../shared/official-build-credential';
import type { InteractionEvent, LedgerState, Message } from '../shared/types';
import { DirectP2PConversationTransport, type ConversationLogMessage, type DmOutboxRecord } from '../web/services/direct-p2p-conversation-transport';
import { dmOutboxEntryOf, dmOutboxHooks } from '../web/services/dm-outbox-hooks';
import { erasedMarksHook } from '../web/services/erased-messages';
import type { ConversationMessageWire } from '../web/services/gun-message-store';
import { getP2PSession, onP2PSessionCreated, releaseP2PSession } from '../web/services/p2p-webrtc-session';
import type { SendMessageOptions } from '../web/services/web-conversation-service';
import type { HandshakeDiagnostics } from '../shared/p2p-handshake';
import { MailboxDeliveryService, mailboxEnvelopeId, type MailboxDeliveryTransport } from '../core/mailbox-delivery';
import { DurableMailboxTransport } from '../web/services/durable-mailbox-transport';
import { WebMailboxClient } from '../web/services/web-mailbox-client';
import { drainMailboxEnvelopes, type MailboxDrainSummary, type MailboxDrainTransport } from '../core/mailbox-drain';

type CoreRequester = (request: CoreRequest) => Promise<any>;
type KeyPair = { pub: string; priv: string; epub: string; epriv: string };

/** A message as the events carry it (a date does not survive JSON). */
export type DmMessageWire = Omit<Message, 'timestamp'> & { timestamp: string };
export const toDmWire = (message: Message): DmMessageWire => ({ ...message, timestamp: new Date(message.timestamp).toISOString() });
export const fromDmWire = (message: DmMessageWire): Message => ({ ...message, timestamp: new Date(message.timestamp) });

export type DmHostEvent =
  /** Messages of a conversation that changed (new, delivered, re-rendered), and ones taken away. */
  | { type: 'dm-messages'; conversationId: string; messages: DmMessageWire[]; removed?: string[] }
  /** A file shared with me arrived over a DM link and is kept in this node. */
  | { type: 'dm-attachment'; cid: string; senderId?: string }
  | { type: 'dm-control'; conversationId: string; otherUserId: string; metadata: Record<string, unknown> }
  | { type: 'dm-ledger'; otherUserId: string; events?: InteractionEvent[]; state?: LedgerState }
  /** How a DM I sent ended (delivered over WebRTC, or queued to the mailbox), for the window's log. */
  | { type: 'dm-notice'; line: string };

/** What the node asks an open window (answered with `guiReply`). */
export type GuiCallMethod = 'controlSnapshot' | 'ledgerDelta' | 'mailbox';
export type GuiCallEvent = { type: 'gui-call'; id: number; method: GuiCallMethod; args: unknown[] };

/** What the window tells the node for the hooks that must answer at once (handshakes). */
export type DmSettings = {
  /** The window keeps an interaction ledger: links exchange it on connect. */
  ledger?: boolean;
  ledgerState?: LedgerState;
  buildTrustCredential?: OfficialBuildCredential;
  officialApplicationId?: string;
  officialSigningIdentityHash?: string;
  /** E2E: no mailbox fallback (the window's `setMailboxFallbackDisabledForE2e`). */
  mailboxDisabled?: boolean;
};

export type DmConnection = { state: string; handshake: HandshakeDiagnostics | null };

export type DmCall =
  | { method: 'dmSend'; args: [conversationId: string, senderId: string, text: string, opts?: SendMessageOptions] }
  | { method: 'dmSubscribe'; args: [conversationId: string, myUserId: string, otherUserId?: string] }
  | { method: 'dmIngest'; args: [conversationId: string, localUserId: string, otherUserId: string, wire: ConversationMessageWire] }
  | { method: 'dmRequestAttachment'; args: [conversationId: string, localUserId: string, otherUserId: string, cid: string] }
  | { method: 'dmSyncControl'; args: [conversationId: string, localUserId: string, otherUserId: string, metadata: Record<string, unknown>] }
  | { method: 'dmEnsureConnected'; args: [conversationId: string, localUserId: string, timeoutMs?: number, otherUserId?: string] }
  | { method: 'dmResendOutbox'; args: [] }
  | { method: 'dmSettings'; args: [settings: DmSettings] }
  | { method: 'guiReply'; args: [id: number, value: unknown] };

export const isDmCall = (call: { method?: unknown }): call is DmCall =>
  typeof call?.method === 'string' && (call.method.startsWith('dm') || call.method === 'guiReply');

/** The bytes this node keeps by CID (the IPFS content service). */
export type DmContentPort = {
  read(cid: string): Promise<Uint8Array | null>;
  /** Keep bytes only if they are the content of this CID; false otherwise. */
  store(cid: string, bytes: Uint8Array): Promise<boolean>;
  /** From any IPFS peer that has them (null when none answered in time). */
  fetch?(cid: string): Promise<Uint8Array | null>;
};

export type DmHostPorts = {
  identity: () => { userId: string; stageName?: string; pair: KeyPair } | null;
  gun: () => unknown;
  apiBase: string;
  core: CoreRequester;
  publicUser: (userId: string) => Promise<{ pub?: unknown; epub?: unknown } | null>;
  emit: (event: DmHostEvent) => void;
  /** Ask the open window; undefined with no window (or no answer in time). */
  guiCall: (method: GuiCallMethod, args: unknown[]) => Promise<unknown>;
  /** Either of us blocked the other (an unanswered lookup is not a block). */
  blocked: (userId: string) => Promise<boolean>;
  content: DmContentPort | null;
  log?: (message: string) => void;
  /** Where mailbox envelopes are encrypted and posted (default: the hub's mailbox over HTTP). */
  mailboxTransport?: MailboxDeliveryTransport<KeyPair>;
  /** Tries and the wait between them for one mailbox post (tests shorten them). */
  mailboxAttempts?: number;
  mailboxRetryMs?: number;
  /** Where my own mailbox is read and acknowledged (default: this node's mailbox over HTTP). */
  mailboxInbox?: MailboxDrainTransport<KeyPair>;
  /** What lets me look into my mailbox at `apiBase`. */
  mailboxLook?: MailboxLook;
  /** Waits between tries to fetch a file shared with me (tests shorten them). */
  fetchDelaysMs?: number[];
};

const FETCH_DELAYS_MS = [0, 1_500, 3_000, 4_500, 6_000, 7_500, 60_000, 300_000];
const PENDING_FILES = 'pendingFiles';
type PendingFile = { conversationId: string; senderId: string; at: number };
/** After a round of tries, the next one (any IPFS peer may have it); the sender's link starts one at once. */
const PENDING_FILE_RETRY_MS = 30 * 60_000;
const PENDING_FILE_LIFETIME_MS = 30 * 24 * 60 * 60_000;
/** As the window posts a DM to the mailbox (app.ts DM_MAILBOX_POST_ATTEMPTS / _RETRY_MS). */
const DM_MAILBOX_POST_ATTEMPTS = 5;
const DM_MAILBOX_POST_RETRY_MS = 3_000;
/** How often the node looks for conversations it has no link for yet (a match made meanwhile). */
const CONVERSATION_WATCH_MS = 60_000;

type MessageImport = {
  sourceMessageId: string;
  senderId: string;
  text: string;
  when: number;
  talkId?: string;
  channel?: 'public' | 'known' | 'mutual';
  isFromChatbot?: boolean;
  outbox?: ReturnType<typeof dmOutboxEntryOf>;
};

export class DmHost {
  readonly transport: DirectP2PConversationTransport;
  /** Mailbox posts from this node (DMs, and shares of my Talk's files), journaled in the core. */
  readonly mailbox: MailboxDeliveryService<KeyPair>;
  private readonly durableMailbox: DurableMailboxTransport<KeyPair>;
  private settings: DmSettings = {};
  /** What each conversation's window already heard (id → text, state and time). */
  private readonly emitted = new Map<string, Map<string, string>>();
  private readonly subscriptions = new Map<string, () => void>();
  private readonly conversations = new Map<string, string>();
  private readonly writes = new Map<string, Promise<unknown>>();
  /** The next write per conversation, still taking messages until it starts. */
  private readonly batches = new Map<string, { otherUserId: string; entries: MessageImport[]; write: Promise<void> }>();
  /** Files being fetched now; `wake` ends the wait before the next try. */
  private readonly fetching = new Map<string, { wake?: () => void }>();
  /** Files shared with me that are not here yet, by CID (kept in the core's `pendingFiles`). */
  private readonly pendingFiles = new Map<string, PendingFile>();
  private readonly nextFileTry = new Map<string, number>();
  private verifierKeys = new Map<string, string>();
  private stopped = false;
  private stopSessionLog: (() => void) | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private receiving: Promise<MailboxDrainSummary | null> | null = null;

  constructor(private readonly ports: DmHostPorts) {
    const gunService = {
      getStoredPair: () => ports.identity()?.pair ?? null,
      getGun: () => ports.gun(),
      getPublicUser: async (userId: string) => {
        const user = await ports.publicUser(userId);
        if (!user) throw new Error(`no public record for ${userId}`);
        return user;
      },
    };
    // No window reopens a link here: each session answers the other side's later dial.
    this.transport = new DirectP2PConversationTransport(gunService as never, ports.apiBase, { standbyAfterFailure: true });
    // One line per DM link state change: a phone's node log then shows whether a link formed.
    this.stopSessionLog = onP2PSessionCreated((session) => {
      if (this.conversations.get(session.conversationId) !== session.localUserId) return;
      const started = Date.now();
      session.onStateChange((state) => {
        if (state === 'connected' || state === 'failed') {
          this.log(`[dm] link ${session.conversationId.slice(-8)} ${state} (${Date.now() - started} ms after the session began)`);
        }
        if (state !== 'connected') return;
        this.resumeFiles(session.conversationId);
        // There is a network again: what waits need not wait for its next minute.
        void this.transport.resendOutbox().catch((error) => this.log(`[dm] outbox resend failed: ${String(error)}`));
      });
    });
    this.transport.setLiveChangeListener((conversationId, messages) => this.forward(conversationId, messages));
    this.transport.setDeliveryNoticeListener((line) => ports.emit({ type: 'dm-notice', line }));
    this.transport.setMessageLogHooks({
      recordMessage: (conversationId, otherUserId, message, outbox) => this.record(conversationId, otherUserId, message, outbox),
      listMessages: (conversationId, otherUserId, limit) => this.listMessages(conversationId, otherUserId, limit),
      ...dmOutboxHooks(() => ports.core as never, () => ports.identity()?.userId),
      ...erasedMarksHook(() => ports.core, () => ports.identity()?.pair.epriv),
    });
    const mailboxTransport = ports.mailboxTransport ?? new WebMailboxClient(ports.apiBase);
    this.durableMailbox = new DurableMailboxTransport<KeyPair>({
      core: () => ports.core as never,
      transport: () => mailboxTransport,
      onError: (message, error) => this.log(`${message}: ${String(error)}`),
    });
    this.mailbox = new MailboxDeliveryService<KeyPair>({
      senderKey: () => ports.identity()?.pair,
      resolveRecipientEpub: async (recipientId, knownEpub) =>
        knownEpub || String((await ports.publicUser(recipientId))?.epub || ''),
      transport: () => this.durableMailbox,
      onEvent: (event) => {
        if (event.type === 'retrying') this.log(`[Mailbox] retrying ${event.context} envelope ${event.envelopeId} for ${event.recipientId}: ${event.error.message}`);
      },
    });
    this.transport.setUndeliverableHandler((wire, conversationId, recipientUserId, recipientEpub, options) =>
      this.postDm(wire, conversationId, recipientUserId, recipientEpub, options));
    this.transport.setAttachmentHooks({
      getAttachmentBytesForCid: (cid, requesterId) => this.serve(cid, requesterId),
      onAttachmentBytes: (cid, bytes, senderId) => { void this.keep(cid, bytes, senderId); },
    });
    this.transport.setConversationControlHooks({
      getConversationControlSnapshot: async (conversationId, localUserId, otherUserId) =>
        ((await ports.guiCall('controlSnapshot', [conversationId, localUserId, otherUserId])) as Record<string, unknown> | undefined) ?? null,
      onRemoteConversationControl: (conversationId, otherUserId, metadata) => {
        ports.emit({ type: 'dm-control', conversationId, otherUserId, metadata });
      },
    });
    this.applySettings({});
    void this.loadVerifierKeys();
  }

  /** The window's latest handshake inputs. */
  applySettings(settings: DmSettings): void {
    this.settings = settings;
    this.transport.setLedgerHandshakeHooks(settings.ledger ? {
      getLedgerState: () => this.settings.ledgerState ?? {},
      getLedgerDelta: async (state) => ((await this.ports.guiCall('ledgerDelta', [state])) as InteractionEvent[] | undefined) ?? [],
      onRemoteLedgerEvents: (otherUserId, events) => { this.ports.emit({ type: 'dm-ledger', otherUserId, events }); },
    } : {});
    this.transport.setBuildTrustHooks({
      getBuildTrustCredential: () => this.settings.buildTrustCredential,
      ...(settings.officialApplicationId ? { officialApplicationId: settings.officialApplicationId } : {}),
      ...(settings.officialSigningIdentityHash ? { officialSigningIdentityHash: settings.officialSigningIdentityHash } : {}),
      lookupVerifierKey: (verifierKeyId) => this.verifierKeys.get(verifierKeyId),
    });
  }

  async call(call: DmCall): Promise<unknown> {
    switch (call.method) {
      case 'dmSend': {
        const [conversationId, senderId, text, opts] = call.args;
        this.track(conversationId, senderId);
        await this.transport.sendMessage(conversationId, senderId, text, opts);
        return null;
      }
      case 'dmSubscribe': {
        const [conversationId, myUserId, otherUserId] = call.args;
        this.track(conversationId, myUserId);
        if (!this.subscriptions.has(conversationId)) {
          this.subscriptions.set(conversationId, this.transport.subscribeToMessages(conversationId, () => undefined, myUserId, otherUserId));
        } else {
          void this.transport.ensureSessionConnected(conversationId, myUserId, undefined, otherUserId).catch(() => undefined);
        }
        return this.transport.liveMessages(conversationId).map(toDmWire);
      }
      case 'dmIngest': {
        const [conversationId, localUserId, otherUserId, wire] = call.args;
        await this.transport.ingestMessageWire(conversationId, localUserId, otherUserId, wire);
        return null;
      }
      case 'dmRequestAttachment': {
        const [conversationId, localUserId, otherUserId, cid] = call.args;
        this.track(conversationId, localUserId);
        await this.transport.requestAttachment(conversationId, localUserId, otherUserId, cid);
        return null;
      }
      case 'dmSyncControl':
        this.track(call.args[0], call.args[1]);
        await this.transport.syncConversationControl(...call.args);
        return null;
      case 'dmEnsureConnected':
        this.track(call.args[0], call.args[1]);
        await this.transport.ensureSessionConnected(...call.args);
        return null;
      case 'dmResendOutbox': return this.transport.resendOutbox();
      case 'dmSettings': this.applySettings(call.args[0] ?? {}); return null;
      default: throw new Error(`unknown DM call ${(call as { method?: string }).method}`);
    }
  }

  /**
   * Send what still waits in the outbox (now and each minute), and keep a link open for each of my
   * conversations, as the window's conversation list did: a DM reaches this phone only if a session
   * for that conversation answers, whether or not a window is open.
   */
  start(): void {
    void this.transport.resendOutbox().catch((error) => this.log(`[dm] outbox resend failed: ${String(error)}`));
    void this.watchConversations();
    void this.drainMailbox();
    void this.loadPendingFiles();
    this.watchTimer = setInterval(() => { void this.watchConversations(); void this.drainMailbox(); this.resumeFiles(); }, CONVERSATION_WATCH_MS);
    (this.watchTimer as { unref?: () => void }).unref?.();
  }

  /** Our link to this person is open (again): the DMs they have not confirmed go over it. */
  linkOpened(userId: string): void {
    if (this.stopped) return;
    void this.transport.resendUnconfirmed(userId).catch((error) => this.log(`[dm] resend to ${userId.slice(0, 8)} failed: ${String(error)}`));
  }

  /** Subscribe to every ordinary conversation in my list (`myConversations` in the device core). */
  async watchConversations(): Promise<number> {
    const me = this.ports.identity()?.userId;
    if (!me || this.stopped) return 0;
    const rows = await this.ports.core({ name: 'collection.snapshot', collection: 'myConversations' } as CoreRequest)
      .catch(() => ({})) as Record<string, { otherUserId?: unknown; transportMode?: unknown } | null>;
    let added = 0;
    for (const [conversationId, row] of Object.entries(rows ?? {})) {
      const otherUserId = typeof row?.otherUserId === 'string' ? row.otherUserId : '';
      // TechSupport keeps its own server-backed transport (spec §19.7).
      if (!otherUserId || conversationId.startsWith('conv_support_') || this.subscriptions.has(conversationId)) continue;
      this.track(conversationId, me);
      this.subscriptions.set(conversationId, this.transport.subscribeToMessages(conversationId, () => undefined, me, otherUserId));
      added += 1;
    }
    return added;
  }

  /** Each DM link's state and handshake, for the window's synchronous reads. */
  connections(): Record<string, DmConnection> {
    const out: Record<string, DmConnection> = {};
    for (const [conversationId, userId] of this.conversations) {
      const session = getP2PSession(conversationId, userId);
      if (session) out[conversationId] = { state: session.getState(), handshake: session.getHandshakeDiagnostics() };
    }
    return out;
  }

  stop(): void {
    this.stopped = true;
    this.stopSessionLog?.();
    this.stopSessionLog = null;
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.watchTimer = null;
    for (const run of this.fetching.values()) run.wake?.();
    this.transport.stopOutboxResend();
    this.transport.setLiveChangeListener(undefined);
    for (const unsubscribe of this.subscriptions.values()) unsubscribe();
    this.subscriptions.clear();
    for (const [conversationId, userId] of this.conversations) releaseP2PSession(conversationId, userId);
    this.conversations.clear();
  }

  /** Post envelopes a restart (or a failed network) left journaled in the core. */
  drainMailbox(): Promise<number> {
    if (this.stopped) return Promise.resolve(0);
    return this.durableMailbox.drain().catch((error) => { this.log(`[Mailbox] drain failed: ${String(error)}`); return 0; });
  }

  /**
   * Take the DMs waiting in my mailbox into their conversations, for when no window is open (the
   * window drains the mailbox itself while it runs). Only an ordinary DM for a conversation in my
   * list, from the person that conversation is with, is taken; everything else (a new
   * conversation, a file share, a block signal, a TechSupport question) stays queued for the
   * window. Android's watcher calls this after it has counted the new envelopes for its
   * notification, so a DM taken here is still announced.
   */
  async receiveMailbox(): Promise<MailboxDrainSummary | null> {
    const me = this.ports.identity();
    if (this.stopped || this.settings.mailboxDisabled || !me?.userId || !me.pair?.epriv) return null;
    if (this.receiving) return this.receiving;
    const inbox = this.ports.mailboxInbox ?? (new WebMailboxClient(this.ports.apiBase, this.ports.mailboxLook) as unknown as MailboxDrainTransport<KeyPair>);
    const leave = (what: string) => { throw new Error(`${what}: left for the window`); };
    this.receiving = (async () => {
      const rows = await this.ports.core({ name: 'collection.snapshot', collection: 'myConversations' } as CoreRequest)
        .catch(() => ({})) as Record<string, { otherUserId?: unknown } | null>;
      const summary = await drainMailboxEnvelopes<KeyPair>({
        recipientId: me.userId,
        recipientKey: me.pair,
        transport: inbox,
        handlers: {
          ingestConversationMessage: async (raw) => {
            const payload = raw as { kind?: string; conversationId?: string; senderId?: string; wire?: ConversationMessageWire };
            const conversationId = String(payload.conversationId || '');
            const otherUserId = typeof rows?.[conversationId]?.otherUserId === 'string' ? rows[conversationId]!.otherUserId as string : '';
            if (payload.kind !== 'conversation-message-v1' || !payload.wire?.id) leave('not an ordinary DM');
            if (!otherUserId || conversationId.startsWith('conv_support_')) leave(`conversation ${conversationId.slice(-8)} not in my list`);
            if (String(payload.senderId || '') !== otherUserId || String(payload.wire!.senderId || '') !== otherUserId) {
              leave(`DM in ${conversationId.slice(-8)} not from its other person`);
            }
            this.track(conversationId, me.userId);
            await this.transport.ingestMessageWire(conversationId, me.userId, otherUserId, payload.wire!);
          },
          ingestAttachmentShare: async () => leave('file share'),
          ingestSupportQuestion: async () => false,
          ingestSupportMail: async () => false,
          ingestBlockSignal: async () => leave('block signal'),
        },
      });
      if (summary.acknowledged) this.log(`[Mailbox] node took ${summary.acknowledged} DM(s) with no window (${summary.fetched - summary.acknowledged} left for the window)`);
      return summary;
    })().catch((error) => { this.log(`[Mailbox] could not read my mailbox: ${String(error)}`); return null; })
      .finally(() => { this.receiving = null; });
    return this.receiving;
  }

  /** A DM the link could not deliver: into the recipient's mailbox, as the window posts it. */
  private async postDm(
    wire: ConversationMessageWire,
    conversationId: string,
    recipientUserId: string,
    knownEpub?: string,
    options: { quiet?: boolean } = {},
  ): Promise<boolean> {
    const me = this.ports.identity();
    if (this.settings.mailboxDisabled || !me || !recipientUserId || recipientUserId === me.userId) return false;
    const result = await this.mailbox.deliver({
      envelopeId: mailboxEnvelopeId.conversationMessage(conversationId, wire.id),
      recipientId: recipientUserId,
      payload: {
        kind: 'conversation-message-v1',
        conversationId,
        senderId: wire.senderId,
        recipientUserId,
        senderName: me.stageName || me.userId,
        wire,
      },
      ...(knownEpub ? { knownRecipientEpub: knownEpub } : {}),
      maxAttempts: this.ports.mailboxAttempts ?? DM_MAILBOX_POST_ATTEMPTS,
      retryDelayMs: this.ports.mailboxRetryMs ?? DM_MAILBOX_POST_RETRY_MS,
      context: 'conversation-message',
      ...(options.quiet ? { journal: false } : {}),
    });
    if (result.stored) {
      this.log(`[Mailbox] DM envelope accepted: ${result.observation?.state ?? 'unknown'}`);
      return true;
    }
    if (result.attempts > 0) {
      const line = `[Mailbox] Gave up posting DM ${wire.id} for ${recipientUserId}: ${String(result.error?.message ?? result.error)}`;
      this.log(line);
      if (!options.quiet) this.ports.emit({ type: 'dm-notice', line });
    }
    return false;
  }

  private track(conversationId: string, userId: string): void {
    if (conversationId && userId) this.conversations.set(conversationId, userId);
  }

  /** Tell the window what changed since it last heard. */
  private forward(conversationId: string, messages: Message[]): void {
    const me = this.ports.identity()?.userId;
    if (me) this.track(conversationId, me);
    const heard = this.emitted.get(conversationId) ?? new Map<string, string>();
    this.emitted.set(conversationId, heard);
    const changed: DmMessageWire[] = [];
    const present = new Set<string>();
    for (const message of messages) {
      present.add(message.id);
      const signature = `${message.text}\u0000${message.deliveryState ?? ''}\u0000${new Date(message.timestamp).getTime()}`;
      if (heard.get(message.id) === signature) continue;
      heard.set(message.id, signature);
      changed.push(toDmWire(message));
    }
    const removed = [...heard.keys()].filter((id) => !present.has(id));
    for (const id of removed) heard.delete(id);
    if (changed.length || removed.length) {
      this.ports.emit({ type: 'dm-messages', conversationId, messages: changed, ...(removed.length ? { removed } : {}) });
    }
  }

  /** The device core keeps every DM (one write at a time per conversation). */
  private record(conversationId: string, otherUserId: string, message: ConversationLogMessage, outbox?: DmOutboxRecord): Promise<void> {
    const me = this.ports.identity()?.userId;
    if (!me) return Promise.reject(new Error('Current user is unavailable'));
    const channel = message.channel === 'public' || message.channel === 'known' || message.channel === 'mutual' ? message.channel : undefined;
    const entry: MessageImport = {
      sourceMessageId: message.id,
      senderId: message.senderId,
      text: message.text,
      when: new Date(message.timestamp).getTime(),
      ...(message.talkId ? { talkId: message.talkId } : {}),
      ...(channel ? { channel } : {}),
      ...(message.isFromChatbot ? { isFromChatbot: true } : {}),
      ...(outbox ? { outbox: dmOutboxEntryOf(outbox) } : {}),
    };
    if (message.senderId !== me) this.fetchShared(conversationId, message);
    // A burst goes in one write: messages that arrive while the previous write runs (~1.5 s on a
    // phone) join the next one instead of each waiting for its own (phone-path/18, OPEN-122).
    const waiting = this.batches.get(conversationId);
    if (waiting && waiting.otherUserId === otherUserId && waiting.entries.length < 200) {
      waiting.entries.push(entry);
      return waiting.write;
    }
    const batch = { otherUserId, entries: [entry], write: Promise.resolve() };
    const previous = this.writes.get(conversationId) ?? Promise.resolve();
    const write = previous.catch(() => undefined).then(async () => {
      if (this.batches.get(conversationId) === batch) this.batches.delete(conversationId);
      await this.ports.core({ name: 'graph.recordMessages', conversationId, otherUserId, messages: batch.entries } as CoreRequest);
    });
    batch.write = write;
    this.batches.set(conversationId, batch);
    this.writes.set(conversationId, write);
    void write.finally(() => { if (this.writes.get(conversationId) === write) this.writes.delete(conversationId); }).catch(() => undefined);
    return write;
  }

  private async listMessages(conversationId: string, otherUserId: string, limit = 500): Promise<ConversationLogMessage[]> {
    const me = this.ports.identity()?.userId;
    if (!me) throw new Error('Device graph is unavailable');
    const rows = await this.ports.core({ name: 'graph.conversationMessages', conversationId, limit } as CoreRequest) as Array<{
      sourceMessageId?: string; eventId: string; direction: 'sent' | 'received'; otherUserId: string; text: string; when: number;
      channel?: Message['channel']; isFromChatbot?: boolean; talkId?: string;
    }>;
    return rows
      .filter((row) => row.otherUserId === otherUserId)
      .map((row) => ({
        id: row.sourceMessageId || row.eventId,
        senderId: row.direction === 'sent' ? me : row.otherUserId,
        text: row.text,
        timestamp: new Date(row.when).toISOString(),
        ...(row.channel ? { channel: row.channel } : {}),
        ...(row.isFromChatbot ? { isFromChatbot: true } : {}),
        ...(row.talkId ? { talkId: row.talkId } : {}),
      }));
  }

  /** A file I hold, to the person asking over our DM link, unless either of us blocked the other. */
  private async serve(cid: string, requesterId?: string): Promise<Uint8Array | null> {
    if (!this.ports.content) return null;
    if (!requesterId || await this.ports.blocked(requesterId)) {
      this.log(`[dm] declined a file request${requesterId ? ` from ${requesterId.slice(0, 8)} (blocked)` : ' with no requester'}`);
      return null;
    }
    return this.ports.content.read(cid);
  }

  /** Bytes a peer streamed to me: kept only if they are that CID's content. */
  private async keep(cid: string, bytes: Uint8Array, senderId?: string): Promise<boolean> {
    if (!this.ports.content) return false;
    try {
      if (!(await this.ports.content.store(cid, bytes))) {
        this.log(`[dm] dropped ${bytes.length} bytes from ${String(senderId || '').slice(0, 8)}: not the content of ${cid.slice(0, 16)}`);
        return false;
      }
      this.log(`[dm] ${cid.slice(0, 16)} is here: ${bytes.length} bytes`);
      this.dropPending(cid); // a long file can arrive after its round of tries ended
      this.ports.emit({ type: 'dm-attachment', cid, ...(senderId ? { senderId } : {}) });
      return true;
    } catch (error) {
      this.log(`[dm] could not keep ${cid.slice(0, 16)}: ${String(error)}`);
      return false;
    }
  }

  /**
   * A file shared with me (`IPFS_SHARE`): fetched into this node at once, over our DM link or from
   * any IPFS peer, so it is here when the window opens, and this node can pass it on. The bytes
   * stay as the sender stored them (encrypted for a private share); the window decrypts. Until it
   * is here it stays in the core's `pendingFiles`: this node goes on after a restart, and when the
   * sender's link is back. A file its sender withdrew meanwhile is not asked for any more.
   */
  private fetchShared(conversationId: string, message: ConversationLogMessage): void {
    if (!this.ports.content) return;
    const withdrawn = retractedAttachmentCid(message.text);
    if (withdrawn && this.pendingFiles.get(withdrawn)?.senderId === message.senderId) this.dropPending(withdrawn);
    const cid = String(parseAttachmentShareMessageText(message.text)?.cid || '').trim();
    if (!cid || this.pendingFiles.has(cid)) return;
    const file: PendingFile = { conversationId, senderId: message.senderId, at: Date.now() };
    void (async () => {
      if (await this.ports.content!.read(cid).catch(() => null)) return;
      if (this.pendingFiles.has(cid)) return;
      this.pendingFiles.set(cid, file);
      void this.ports.core({ name: 'collection.upsert', collection: PENDING_FILES, entries: { [cid]: file } } as CoreRequest)
        .catch((error) => this.log(`[dm] could not note ${cid.slice(0, 16)} as pending: ${String(error)}`));
      await this.fetchFile(cid, file);
    })();
  }

  /** What a node before this one did not get. */
  private async loadPendingFiles(): Promise<void> {
    if (!this.ports.content) return;
    const rows = await this.ports.core({ name: 'collection.snapshot', collection: PENDING_FILES } as CoreRequest)
      .catch(() => ({})) as Record<string, PendingFile | null>;
    for (const [cid, file] of Object.entries(rows ?? {})) {
      if (!file?.conversationId || !file.senderId || this.pendingFiles.has(cid)) continue;
      this.pendingFiles.set(cid, file);
    }
    if (this.pendingFiles.size) this.log(`[dm] still to fetch: ${[...this.pendingFiles.keys()].map((cid) => cid.slice(0, 16)).join(', ')}`);
    this.resumeFiles();
  }

  /** Go on with the files not here yet; `conversationId`: its link just opened, so ask now. */
  private resumeFiles(conversationId?: string): void {
    for (const [cid, file] of this.pendingFiles) {
      if (conversationId && file.conversationId !== conversationId) continue;
      if (Date.now() - file.at > PENDING_FILE_LIFETIME_MS) { this.dropPending(cid); continue; }
      const running = this.fetching.get(cid);
      if (running) { if (conversationId) running.wake?.(); continue; }
      if (conversationId || (this.nextFileTry.get(cid) ?? 0) <= Date.now()) void this.fetchFile(cid, file);
    }
  }

  private dropPending(cid: string): void {
    this.nextFileTry.delete(cid);
    if (!this.pendingFiles.delete(cid)) return;
    this.fetching.get(cid)?.wake?.();
    void this.ports.core({ name: 'collection.remove', collection: PENDING_FILES, keys: [cid] } as CoreRequest).catch(() => undefined);
  }

  private async fetchFile(cid: string, { conversationId, senderId }: PendingFile): Promise<void> {
    const content = this.ports.content;
    const me = this.ports.identity()?.userId;
    if (!content || !me || this.fetching.has(cid)) return;
    const run: { wake?: () => void } = {};
    this.fetching.set(cid, run);
    try {
      for (const delayMs of this.ports.fetchDelaysMs ?? FETCH_DELAYS_MS) {
        if (delayMs) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, delayMs);
            (timer as { unref?: () => void }).unref?.();
            run.wake = () => { clearTimeout(timer); resolve(); };
          });
          delete run.wake;
        }
        if (this.stopped || !this.pendingFiles.has(cid)) return;
        if (await content.read(cid) || await this.ports.blocked(senderId)) { this.dropPending(cid); return; }
        await this.transport.requestAttachment(conversationId, me, senderId, cid).catch(() => undefined);
        // The link streams it back on its own; give it a moment before trying IPFS.
        for (let waited = 0; waited < 3_000; waited += 250) {
          if (await content.read(cid)) { this.dropPending(cid); return; }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        const bytes = await content.fetch?.(cid).catch(() => null);
        if (bytes && await this.keep(cid, bytes, senderId)) { this.dropPending(cid); return; }
      }
      this.nextFileTry.set(cid, Date.now() + PENDING_FILE_RETRY_MS);
      this.log(`[dm] ${cid.slice(0, 16)} shared by ${senderId.slice(0, 8)} is not here yet; asked again when their link opens`);
    } catch (error) {
      this.nextFileTry.set(cid, Date.now() + PENDING_FILE_RETRY_MS);
      this.log(`[dm] fetching ${cid.slice(0, 16)} failed: ${String(error)}`);
    } finally {
      this.fetching.delete(cid);
    }
  }

  /** The attestation verifier's keys, so a peer's build credential can be checked with no window. */
  private async loadVerifierKeys(): Promise<void> {
    try {
      const response = await fetch(`${this.ports.apiBase}/api/attestation/verifier-keys`, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) return;
      const { keys } = await response.json() as { keys?: Array<{ verifierKeyId: string; publicKeyPem: string }> };
      for (const key of keys ?? []) if (key.verifierKeyId && key.publicKeyPem) this.verifierKeys.set(key.verifierKeyId, key.publicKeyPem);
    } catch { /* unreachable now: peers' credentials evaluate as community builds */ }
  }

  private log(message: string): void { (this.ports.log ?? console.warn)(message); }
}
