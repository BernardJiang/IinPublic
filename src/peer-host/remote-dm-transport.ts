/**
 * The window's DM transport when the app's node owns the DM links (owner direction 2026-12-07):
 * sending, subscribing and asking for a shared file go to the node (`peer.call` dm*), and what
 * the links do comes back as `dm-*` events. The window keeps only what it shows: each
 * conversation's live messages, merged by id like the in-page transport does.
 *
 * The hooks the app sets (ledger, conversation control, build trust, mailbox, shared files) stay
 * here: the node asks for them with `gui-call` while a window is open, and the handshake inputs it
 * must have at once are pushed to it (`dmSettings`).
 */
import type { InteractionEvent, LedgerState, Message } from '../shared/types';
import type { ConversationTransportMode } from '../shared/p2p-runtime';
import type { OfficialBuildCredential } from '../shared/official-build-credential';
import type { HandshakeDiagnostics } from '../shared/p2p-handshake';
import type { ConversationTransport, SendMessageOptions } from '../web/services/web-conversation-service';
import type { ConversationMessageWire } from '../web/services/gun-message-store';
import type { ConversationMessageLogHooks } from '../web/services/direct-p2p-conversation-transport';
import type { DmNodePort } from './client';
import { fromDmWire, type DmHostEvent, type DmMessageWire, type DmSettings, type GuiCallEvent } from './dm-host';

type LedgerHooks = {
  getLedgerState?: () => LedgerState;
  onRemoteLedgerState?: (otherUserId: string, state: LedgerState) => void | Promise<void>;
  getLedgerDelta?: (remoteState: LedgerState) => Promise<InteractionEvent[]>;
  onRemoteLedgerEvents?: (otherUserId: string, events: InteractionEvent[]) => void | Promise<void>;
};
type ControlHooks = {
  getConversationControlSnapshot?: (conversationId: string, localUserId: string, otherUserId: string) => Promise<Record<string, unknown> | null>;
  onRemoteConversationControl?: (conversationId: string, otherUserId: string, metadata: Record<string, unknown>) => void | Promise<void>;
};
type AttachmentHooks = {
  getAttachmentBytesForCid?: (cid: string, requesterId?: string) => Promise<Uint8Array | null>;
  onAttachmentBytes?: (cid: string, bytes: Uint8Array, senderId?: string) => void;
};
type BuildTrustHooks = {
  getBuildTrustCredential?: () => OfficialBuildCredential | undefined;
  officialApplicationId?: string;
  officialSigningIdentityHash?: string;
  lookupVerifierKey?: (verifierKeyId: string) => string | undefined;
};
type UndeliverableHandler = (
  wire: ConversationMessageWire,
  conversationId: string,
  recipientUserId: string,
  recipientEpub?: string,
  options?: { quiet?: boolean },
) => boolean | void | Promise<boolean | void>;

const SETTINGS_PUSH_MS = 5_000;

export class RemoteDmTransport implements ConversationTransport {
  mode: ConversationTransportMode = 'direct-p2p';
  private readonly live = new Map<string, Message[]>();
  private readonly listeners = new Map<string, Set<(messages: Message[]) => void>>();
  private ledgerHooks: LedgerHooks = {};
  private controlHooks: ControlHooks = {};
  private attachmentHooks: AttachmentHooks = {};
  private buildTrustHooks: BuildTrustHooks = {};
  private undeliverable: UndeliverableHandler | undefined;
  private attached: DmNodePort | null = null;
  private detach: (() => void) | null = null;
  private lastSettings = '';
  private settingsTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly node: () => DmNodePort | null) {}

  // ── the app's hooks (kept here; the node asks for them) ──
  setLedgerHandshakeHooks(hooks: LedgerHooks): void { this.ledgerHooks = hooks; void this.pushSettings(); }
  setConversationControlHooks(hooks: ControlHooks): void { this.controlHooks = hooks; }
  setAttachmentHooks(hooks: AttachmentHooks): void { this.attachmentHooks = hooks; }
  setBuildTrustHooks(hooks: BuildTrustHooks): void { this.buildTrustHooks = hooks; void this.pushSettings(); }
  setUndeliverableHandler(handler: UndeliverableHandler): void { this.undeliverable = handler; }
  /** The node records DMs in the device core itself. */
  setMessageLogHooks(_hooks: ConversationMessageLogHooks): void { /* node-owned */ }
  /** Release the old window's subscription and settings pump. The node owns outbox retries. */
  stopOutboxResend(): void {
    if (this.settingsTimer) clearInterval(this.settingsTimer);
    this.settingsTimer = null;
    this.detach?.();
    this.detach = null;
    this.attached = null;
  }

  // ── what the app asks ──
  async sendMessage(conversationId: string, senderId: string, text: string, opts?: SendMessageOptions): Promise<void> {
    const messageId = opts?.messageId ?? `msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const channel = opts?.channel ?? 'public';
    // Shown at once, as the in-page transport does; the node's own copy replaces it by id.
    this.merge(conversationId, [{
      id: messageId,
      senderId,
      text,
      timestamp: new Date(),
      channel,
      deliveryState: 'sending',
      readBy: [],
      isFromChatbot: !!opts?.isFromChatbot,
      ...(opts?.talkId && opts.talkId !== 'direct' ? { talkId: opts.talkId } : {}),
    }]);
    try {
      await this.call({ method: 'dmSend', args: [conversationId, senderId, text, { ...opts, messageId }] });
    } catch (error) {
      this.remove(conversationId, [messageId]);
      throw error;
    }
  }

  subscribeToMessages(conversationId: string, callback: (messages: Message[]) => void, myUserId?: string, otherUserId?: string): () => void {
    if (!myUserId) {
      callback([]);
      return () => undefined;
    }
    const set = this.listeners.get(conversationId) ?? new Set();
    set.add(callback);
    this.listeners.set(conversationId, set);
    callback([...(this.live.get(conversationId) ?? [])]);
    void this.call<DmMessageWire[]>({ method: 'dmSubscribe', args: [conversationId, myUserId, ...(otherUserId ? [otherUserId] : [])] as never })
      .then((messages) => { if (messages?.length) this.merge(conversationId, messages.map(fromDmWire)); })
      .catch((error) => console.warn(`Direct P2P (node) subscribe failed for ${conversationId}:`, error));
    return () => { set.delete(callback); };
  }

  async ingestMessageWire(conversationId: string, localUserId: string, otherUserId: string, wire: ConversationMessageWire): Promise<void> {
    await this.call({ method: 'dmIngest', args: [conversationId, localUserId, otherUserId, wire] });
  }

  async requestAttachment(conversationId: string, localUserId: string, otherUserId: string, cid: string): Promise<void> {
    await this.call({ method: 'dmRequestAttachment', args: [conversationId, localUserId, otherUserId, cid] });
  }

  async syncConversationControl(conversationId: string, localUserId: string, otherUserId: string, metadata: Record<string, unknown>): Promise<void> {
    await this.call({ method: 'dmSyncControl', args: [conversationId, localUserId, otherUserId, metadata] });
  }

  async ensureSessionConnected(conversationId: string, localUserId: string, timeoutMs?: number, otherUserId?: string): Promise<void> {
    await this.call({ method: 'dmEnsureConnected', args: [conversationId, localUserId, timeoutMs, otherUserId] as never });
  }

  resendOutbox(): Promise<number> {
    return this.call<number>({ method: 'dmResendOutbox', args: [] });
  }

  getConnectionState(conversationId: string, _localUserId: string): string {
    return this.port()?.dmConnections()[conversationId]?.state ?? 'idle';
  }

  getHandshakeDiagnostics(conversationId: string, _localUserId: string): HandshakeDiagnostics | null {
    return this.port()?.dmConnections()[conversationId]?.handshake ?? null;
  }

  // ── the node ──
  private port(): DmNodePort | null {
    const node = this.node();
    if (node !== this.attached) {
      this.detach?.();
      this.attached = node;
      this.lastSettings = '';
      this.detach = node ? node.onDm((event) => this.onEvent(event)) : null;
      if (node && !this.settingsTimer) {
        this.settingsTimer = setInterval(() => { void this.pushSettings(); }, SETTINGS_PUSH_MS);
        (this.settingsTimer as { unref?: () => void }).unref?.();
      }
      if (node) void this.pushSettings();
    }
    return node;
  }

  /** Start hearing the node's DM events (the app calls this once the node runs its peer host). */
  attach(): void { this.port(); }

  private call<T = unknown>(call: Parameters<DmNodePort['dmCall']>[0]): Promise<T> {
    const node = this.port();
    if (!node) return Promise.reject(new Error('the node peer host is not ready'));
    return node.dmCall<T>(call);
  }

  private async pushSettings(): Promise<void> {
    const node = this.attached;
    if (!node) return;
    const settings: DmSettings = {
      ledger: typeof this.ledgerHooks.getLedgerState === 'function',
      ...(this.ledgerHooks.getLedgerState ? { ledgerState: this.ledgerHooks.getLedgerState() } : {}),
      ...(() => { const credential = this.buildTrustHooks.getBuildTrustCredential?.(); return credential ? { buildTrustCredential: credential } : {}; })(),
      ...(this.buildTrustHooks.officialApplicationId ? { officialApplicationId: this.buildTrustHooks.officialApplicationId } : {}),
      ...(this.buildTrustHooks.officialSigningIdentityHash ? { officialSigningIdentityHash: this.buildTrustHooks.officialSigningIdentityHash } : {}),
    };
    const json = JSON.stringify(settings);
    if (json === this.lastSettings) return;
    this.lastSettings = json;
    await node.dmCall({ method: 'dmSettings', args: [settings] }).catch(() => { this.lastSettings = ''; });
  }

  private onEvent(event: DmHostEvent | GuiCallEvent): void {
    switch (event.type) {
      case 'dm-messages':
        if (event.removed?.length) this.remove(event.conversationId, event.removed);
        if (event.messages.length) this.merge(event.conversationId, event.messages.map(fromDmWire));
        return;
      case 'dm-attachment':
        void this.attachmentArrived(event.cid, event.senderId);
        return;
      case 'dm-notice':
        // The node's own log line, in this window's console too (where tests and people look).
        if (event.line.startsWith('[dm-notify]') && event.line.includes('delivered')) console.info(event.line);
        else console.warn(event.line);
        return;
      case 'dm-control':
        void Promise.resolve(this.controlHooks.onRemoteConversationControl?.(event.conversationId, event.otherUserId, event.metadata))
          .catch((error) => console.warn('[dm] conversation control from the node failed:', error));
        return;
      case 'dm-ledger':
        if (event.events) void Promise.resolve(this.ledgerHooks.onRemoteLedgerEvents?.(event.otherUserId, event.events)).catch(() => undefined);
        if (event.state) void Promise.resolve(this.ledgerHooks.onRemoteLedgerState?.(event.otherUserId, event.state)).catch(() => undefined);
        return;
      case 'gui-call':
        void this.answer(event);
        return;
    }
  }

  /** The node kept a file shared with me: hand its bytes to the app (it shows them). */
  private async attachmentArrived(cid: string, senderId?: string): Promise<void> {
    const bytes = await this.attachmentHooks.getAttachmentBytesForCid?.(cid).catch(() => null);
    if (bytes?.length) this.attachmentHooks.onAttachmentBytes?.(cid, bytes, senderId);
  }

  private async answer(event: GuiCallEvent): Promise<void> {
    let value: unknown = null;
    try {
      if (event.method === 'controlSnapshot') {
        const [conversationId, localUserId, otherUserId] = event.args as [string, string, string];
        value = await this.controlHooks.getConversationControlSnapshot?.(conversationId, localUserId, otherUserId) ?? null;
      } else if (event.method === 'ledgerDelta') {
        value = await this.ledgerHooks.getLedgerDelta?.(event.args[0] as LedgerState) ?? [];
      } else if (event.method === 'mailbox') {
        const [wire, conversationId, recipientUserId, recipientEpub, options] = event.args as [ConversationMessageWire, string, string, string | null, { quiet?: boolean }];
        const accepted = this.undeliverable
          ? await this.undeliverable(wire, conversationId, recipientUserId, recipientEpub ?? undefined, options)
          : false;
        value = accepted !== false && !!this.undeliverable;
      }
    } catch (error) {
      console.warn(`[dm] answering the node's ${event.method} failed:`, error);
      value = event.method === 'mailbox' ? false : null;
    }
    await this.attached?.dmCall({ method: 'guiReply', args: [event.id, value] }).catch(() => undefined);
  }

  private merge(conversationId: string, messages: Message[]): void {
    const bucket = this.live.get(conversationId) ?? [];
    const index = new Map(bucket.map((message, i) => [message.id, i]));
    for (const message of messages) {
      const at = index.get(message.id);
      if (at === undefined) { index.set(message.id, bucket.length); bucket.push(message); } else bucket[at] = { ...bucket[at], ...message };
    }
    bucket.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime() || String(a.id).localeCompare(String(b.id)));
    this.live.set(conversationId, bucket);
    this.notify(conversationId);
  }

  private remove(conversationId: string, ids: string[]): void {
    const gone = new Set(ids);
    this.live.set(conversationId, (this.live.get(conversationId) ?? []).filter((message) => !gone.has(message.id)));
    this.notify(conversationId);
  }

  private notify(conversationId: string): void {
    const snapshot = [...(this.live.get(conversationId) ?? [])];
    for (const listener of this.listeners.get(conversationId) ?? []) listener(snapshot);
  }
}
