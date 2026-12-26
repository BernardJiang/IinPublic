import { nextMessageTime } from '../../shared/message-time';
import type { Message } from '../../shared/types';
import type { ConversationTransportMode } from '../../shared/p2p-runtime';
import type { ConversationTransport, SendMessageOptions } from './web-conversation-service';
import { pageBackendApiBase, WebGunService } from './web-gun-service';
import {
  StarGunConversationTransport,
  type ConversationMessageWire,
} from './star-gun-conversation-transport';
import { throttleWhileHidden } from './throttle-while-hidden';

import { fetchWithTimeout } from './fetch-with-timeout';

/** Every hub call here gives up after 15 s (docs/testing/gui-responsiveness-audit.md F16). */
const boundedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => fetchWithTimeout(input, init, 15_000);
type SupportWire = ConversationMessageWire & { supportMessage?: boolean };

/** After a message, the server is polled every 5 s for this long; then every 30 s. */
const TECHSUPPORT_ACTIVE_WINDOW_MS = 2 * 60_000;
const TECHSUPPORT_QUIET_POLL_MS = 30_000;

/**
 * P2P-N: TechSupport is the only server-durable chat channel (spec §19.7).
 * Gun local replica + server message store.
 */
export class TechSupportConversationTransport implements ConversationTransport {
  mode: ConversationTransportMode = 'star-gun';

  private readonly gunStore: StarGunConversationTransport;
  private readonly apiBase: string;
  private lastSentAt = 0;
  /** The messages last shown in each chat: a new one is timed after them. */
  private readonly shown = new Map<string, readonly Message[]>();

  constructor(
    gunService: WebGunService,
    apiBase?: string,
  ) {
    this.gunStore = new StarGunConversationTransport(gunService);
    this.apiBase = apiBase || pageBackendApiBase();
  }

  private async persistToServer(conversationId: string, wire: SupportWire): Promise<void> {
    const res = await boundedFetch(`${this.apiBase}/api/support/messages/${encodeURIComponent(conversationId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: wire.id,
        senderId: wire.senderId,
        text: wire.text,
        timestamp: wire.timestamp,
        channel: wire.channel,
        // Was dropped here previously — loadFromServer then reconstructed every message with
        // isFromChatbot: false, and this transport's 5s poll merge (serverMessages applied AFTER
        // latestGunMessages, same id wins) silently overwrote the correct Gun-sourced value.
        ...(wire.isFromChatbot ? { isFromChatbot: true } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`TechSupport server persist failed: ${res.status} ${body}`);
    }
  }

  private async loadFromServer(conversationId: string): Promise<Message[]> {
    const res = await boundedFetch(
      `${this.apiBase}/api/support/messages/${encodeURIComponent(conversationId)}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return [];
    const body = (await res.json()) as {
      messages?: Array<{
        id: string;
        senderId: string;
        text: string;
        timestamp: string;
        channel?: string;
        isFromChatbot?: boolean;
      }>;
    };
    return (body.messages || []).map((m) => ({
      id: m.id,
      senderId: m.senderId,
      text: m.text,
      timestamp: new Date(m.timestamp),
      channel: (m.channel as Message['channel']) || 'public',
      readBy: [],
      isFromChatbot: !!m.isFromChatbot,
    }));
  }

  async sendMessage(
    conversationId: string,
    senderId: string,
    text: string,
    opts?: SendMessageOptions,
  ): Promise<void> {
    const wire = await this.gunStore.buildAndPersistMessage(conversationId, senderId, text, {
      ...opts,
      transport: this.mode,
      sentAt: nextMessageTime(this.shown.get(conversationId) ?? []),
    });
    const supportWire: SupportWire = { ...wire, supportMessage: true };
    this.lastSentAt = Date.now();
    await this.persistToServer(conversationId, supportWire);
    console.log(`📤 TechSupport message sent in ${conversationId}`);
  }

  subscribeToMessages(
    conversationId: string,
    callback: (messages: Message[]) => void,
    myUserId?: string,
  ): () => void {
    let disposed = false;
    // Messages known from the live Gun subscription — a message can legitimately live here
    // and NEVER reach the server (e.g. the local-only welcome greeting, K2-2, or a message
    // whose server persist failed/hasn't completed yet). The poll/initial-load paths below
    // used to call `mergeAndNotify(serverOnly)`, i.e. pass the server-only snapshot in as if
    // it were this Gun snapshot — silently dropping any Gun-only message from the merged
    // result on every 5s tick, so it would flash in (from the live Gun push) and then vanish
    // (on the next poll). Caching the latest Gun snapshot here and always merging against it
    // (never substituting it) fixes that.
    let latestGunMessages: Message[] = [];
    let lastCount = -1;
    // A message seen or sent within the last two minutes: a conversation is going on.
    let lastActivityAt = Date.now();
    const mergeAndNotify = async () => {
      if (disposed) return;
      const serverMessages = await this.loadFromServer(conversationId);
      const byId = new Map<string, Message>();
      for (const m of [...latestGunMessages, ...serverMessages]) {
        byId.set(m.id, m);
      }
      const merged = [...byId.values()].sort(
        (a, b) => a.timestamp.getTime() - b.timestamp.getTime() || String(a.id).localeCompare(String(b.id)),
      );
      this.shown.set(conversationId, merged);
      if (merged.length !== lastCount) {
        if (lastCount >= 0) lastActivityAt = Date.now();
        lastCount = merged.length;
      }
      callback(merged);
    };

    const unsubscribeGun = this.gunStore.subscribeToMessages(
      conversationId,
      (msgs) => {
        latestGunMessages = msgs;
        void mergeAndNotify();
      },
      myUserId,
    );

    void mergeAndNotify();

    // The live Gun subscription still pushes; the server poll slows while hidden, and to every
    // 30 s once nobody has written for two minutes (OPEN-73). Sending a message (any new message
    // in the merge) brings it back to 5 s.
    const poll = setInterval(throttleWhileHidden(() => {
      void mergeAndNotify();
    }, 60_000, {
      visibleMs: () => (Date.now() - Math.max(lastActivityAt, this.lastSentAt) < TECHSUPPORT_ACTIVE_WINDOW_MS ? 0 : TECHSUPPORT_QUIET_POLL_MS),
    }), 5000);

    return () => {
      disposed = true;
      clearInterval(poll);
      unsubscribeGun();
    };
  }
}
