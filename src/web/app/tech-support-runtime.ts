import type { User } from '../../shared/types';
import { isTechSupportUser, TECHSUPPORT_ROOT_USER_ID, TECHSUPPORT_STAGE_NAME } from '../../shared/techsupport';
import { renderGreeting, verifyTechSupportGreeting, type GreetingLocale, type SignedGreeting } from '../../shared/techsupport-greeting';
import techsupportGreetingBundle from '../../shared/techsupport-greeting.signed.json';

type ConversationRecord = {
  conversationId: string;
  otherUserId: string;
  otherUserName: string;
  supportChannel: true;
  transportMode: 'star-gun';
};

type GreetingMessage = {
  id: string;
  senderId: string;
  text: string;
  timestamp: string;
  channel: 'public';
  transport: 'star-gun';
  greetingLocale: string;
  greetingSignature: string;
  greetingAuthorPub: string;
};

export interface TechSupportRuntimePorts {
  currentUser(): User | undefined;
  locale(user: User): GreetingLocale;
  persistConversation(input: { conversationId: string; ordinaryUserId: string; createdAt: string }): void;
  addConversation(record: ConversationRecord): void;
  upsertGreeting(conversationId: string, message: GreetingMessage, ordinaryUserId: string): Promise<unknown>;
  conversationPreview(conversationId: string): string | undefined;
  updatePreview(conversationId: string, text: string, timestamp: string): void;
  notificationsMuted(): boolean;
  notify(message: string): void;
  now?(): Date;
}

/** Owns deterministic TechSupport contact materialization and verified welcome messages. */
export class TechSupportRuntime {
  private bootstrapChecked = false;
  private greetingTimestamp: string | null = null;
  private greetingRendered: string | null = null;

  constructor(private readonly ports: TechSupportRuntimePorts) {}

  ensureConversation(peerId?: string, peerName?: string): string {
    const user = this.ports.currentUser();
    if (!user) throw new Error('Not logged in');
    const operator = user.id === TECHSUPPORT_ROOT_USER_ID;
    const ordinaryUserId = operator ? (peerId || '') : user.id;
    if (!ordinaryUserId) throw new Error('Missing peer id for TechSupport conversation');
    const conversationId = `conv_support_${TECHSUPPORT_ROOT_USER_ID}_${ordinaryUserId}`;
    const createdAt = (this.ports.now?.() ?? new Date()).toISOString();
    this.ports.persistConversation({ conversationId, ordinaryUserId, createdAt });
    this.ports.addConversation({
      conversationId,
      otherUserId: operator ? ordinaryUserId : TECHSUPPORT_ROOT_USER_ID,
      otherUserName: operator ? (peerName || ordinaryUserId) : TECHSUPPORT_STAGE_NAME,
      supportChannel: true,
      transportMode: 'star-gun',
    });
    return conversationId;
  }

  /**
   * App start does not await this (2026-12-03): the support conversation is made before the first
   * await, and saves to one conversation are queued, so only the greeting's encrypted save (~0.7 s)
   * lands after start-up.
   */
  async ensureBootstrap(): Promise<void> {
    const user = this.ports.currentUser();
    if (!user || this.bootstrapChecked || isTechSupportUser(user)) return;
    this.bootstrapChecked = true;
    this.greetingTimestamp = (this.ports.now?.() ?? new Date()).toISOString();
    await this.renderGreeting({ notify: true });
  }

  async renderGreeting(options: { notify: boolean }): Promise<void> {
    const user = this.ports.currentUser();
    if (!user || isTechSupportUser(user) || !this.greetingTimestamp) return;
    const conversationId = this.ensureConversation();
    const bundle = techsupportGreetingBundle.greetings as SignedGreeting[];
    const locale = this.ports.locale(user);
    const entry = bundle.find((g) => g.locale === locale) ?? bundle.find((g) => g.locale === 'en');
    const verified = entry ? await verifyTechSupportGreeting(entry) : null;
    if (!verified) return;
    const rendered = renderGreeting(verified.template, user.stageName);
    await this.ports.upsertGreeting(conversationId, {
      id: `support_welcome_${user.id}`,
      senderId: TECHSUPPORT_ROOT_USER_ID,
      text: rendered,
      timestamp: this.greetingTimestamp,
      channel: 'public',
      transport: 'star-gun',
      greetingLocale: verified.locale,
      greetingSignature: verified.signature,
      greetingAuthorPub: verified.authorPub,
    }, user.id);
    const preview = this.ports.conversationPreview(conversationId);
    if (options.notify || !preview || preview === this.greetingRendered) {
      this.ports.updatePreview(conversationId, rendered, this.greetingTimestamp);
    }
    this.greetingRendered = rendered;
    if (options.notify && !this.ports.notificationsMuted()) this.ports.notify(rendered);
  }
}
