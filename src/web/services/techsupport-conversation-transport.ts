import { nextMessageTime } from '../../shared/message-time';
import type { Message } from '../../shared/types';
import type { ConversationTransportMode } from '../../shared/p2p-runtime';
import { supportChatUser, type SupportMessage } from '../../shared/support-mail';
import type { ConversationTransport, SendMessageOptions } from './web-conversation-service';
import type { WebGunService } from './web-gun-service';
import { StarGunConversationTransport, type ConversationMessageWire } from './star-gun-conversation-transport';

/** Where a message of mine goes once it is saved here (`support-mail-service.ts`). */
export interface SupportMailbox {
  hold(conversationId: string, message: SupportMessage): { post(): Promise<void>; forget(): void };
  resend(): Promise<number>;
  stop(): void;
}

type Chat = { messages: Map<string, Message>; listeners: Set<(messages: Message[]) => void> };

/**
 * The chat with TechSupport (spec §19.7, UI-45): each side keeps its own copy in its private store, and the
 * messages travel encrypted through the mailbox. There is no copy on a server.
 */
export class TechSupportConversationTransport implements ConversationTransport {
  mode: ConversationTransportMode = 'star-gun';

  private readonly gunStore: StarGunConversationTransport;
  private readonly chats = new Map<string, Chat>();
  private mailbox: SupportMailbox | undefined;

  constructor(gunService: WebGunService) {
    this.gunStore = new StarGunConversationTransport(gunService);
  }

  setMailbox(mailbox: SupportMailbox): void { this.mailbox = mailbox; }
  resend(): Promise<number> { return this.mailbox?.resend() ?? Promise.resolve(0); }
  stop(): void { this.mailbox?.stop(); }

  /** Done once the message is safe here and noted as still to deliver; the network is not waited for. */
  async sendMessage(conversationId: string, senderId: string, text: string, opts?: SendMessageOptions): Promise<void> {
    if (!this.mailbox) throw new Error('The chat with TechSupport is not ready yet');
    const wire = await this.gunStore.buildMessage(conversationId, senderId, text, {
      // Named, so that nobody is looked up: the letter is what gets encrypted, not this record.
      ...opts, otherUserId: supportChatUser(conversationId) || conversationId,
      channel: 'public', transport: this.mode, sentAt: this.nextTime(conversationId),
    });
    const letter = this.mailbox.hold(conversationId, wire);
    try {
      await this.keep(conversationId, wire);
    } catch (error) {
      letter.forget();
      throw error;
    }
    void letter.post();
  }

  /** Save a message that is not sent from here: one that arrived, the greeting, an instant answer. */
  async keep(conversationId: string, wire: ConversationMessageWire): Promise<void> {
    await this.gunStore.putMessageRecord(conversationId, wire);
    // The store tells its subscribers too, but under load that word can get lost.
    this.show(conversationId, [{
      id: wire.id,
      senderId: wire.senderId,
      text: wire.text,
      timestamp: new Date(wire.timestamp),
      channel: 'public',
      readBy: [],
      isFromChatbot: !!wire.isFromChatbot,
    }]);
  }

  /** A time after everything shown in this chat, whatever the clocks of the two sides say. */
  nextTime(conversationId: string): Date {
    return nextMessageTime([...(this.chats.get(conversationId)?.messages.values() ?? [])]);
  }

  subscribeToMessages(conversationId: string, callback: (messages: Message[]) => void, myUserId?: string): () => void {
    const { listeners, messages } = this.chat(conversationId);
    const listener = (shown: Message[]) => callback(shown);
    listeners.add(listener);
    if (messages.size) listener(this.sorted(conversationId));
    const unsubscribe = this.gunStore.subscribeToMessages(conversationId, (saved) => this.show(conversationId, saved, true), myUserId);
    return () => {
      listeners.delete(listener);
      unsubscribe();
    };
  }

  private chat(conversationId: string): Chat {
    let chat = this.chats.get(conversationId);
    if (!chat) this.chats.set(conversationId, chat = { messages: new Map(), listeners: new Set() });
    return chat;
  }

  private sorted(conversationId: string): Message[] {
    return [...this.chat(conversationId).messages.values()].sort(
      (a, b) => a.timestamp.getTime() - b.timestamp.getTime() || String(a.id).localeCompare(String(b.id)),
    );
  }

  /** `always`: tell the listeners even without news, so that an empty chat is known to be empty. */
  private show(conversationId: string, messages: readonly Message[], always = false): void {
    const chat = this.chat(conversationId);
    let news = always;
    for (const message of messages) {
      const before = chat.messages.get(message.id);
      if (!before || before.text !== message.text) news = true;
      chat.messages.set(message.id, { ...before, ...message });
    }
    if (!news) return;
    const shown = this.sorted(conversationId);
    for (const listener of [...chat.listeners]) listener(shown);
  }
}
