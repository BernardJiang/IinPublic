/**
 * The post office of the chat with TechSupport (UI-45, spec §19.7). The chat itself lies in the private
 * store of each side; between them go signed letters (`src/shared/support-mail.ts`) through the encrypted
 * mailbox, and no server has a readable copy.
 *
 * TechSupport's own mailbox keeps a letter until it is fetched. A user's keeps it for two days, and a
 * restart of the hub empties it, so a letter to a user is repeated until their app says that it has it.
 */
import type { MailboxDeliveryRequest } from '../../core/mailbox-delivery';
import { portableSha256Hex } from '../../shared/portable-sha256';
import { createSupportMail, supportChatUser, verifySupportMail, type SupportMail, type SupportMessage } from '../../shared/support-mail';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import type { GunPair } from '../sea-gun';

export interface SupportMailPorts {
  me(): { id: string; stageName: string } | undefined;
  pair(): GunPair | undefined;
  /** App data: every item whose name starts with `prefix`; null while the device core has not loaded it. */
  items(prefix: string): Record<string, string> | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
  /** TechSupport's encryption key out of its signed record; '' while that is not known. */
  supportEpub(): Promise<string>;
  userEpub(userId: string): Promise<string>;
  /** The signing key in a user's public record, if the hub has one now. */
  publishedPub(userId: string): Promise<string | undefined>;
  /** TechSupport's key, or that of a helper who may answer today. Rejects while the helpers cannot be read. */
  isSupport(pub: string): Promise<boolean>;
  /** This session answers for TechSupport. */
  isOperator(): boolean;
  deliver(request: MailboxDeliveryRequest): Promise<{ stored: boolean }>;
  /** Save a message that arrived, and show it. */
  take(conversationId: string, message: SupportMessage, from: { id: string; name: string }): Promise<void>;
  now?(): number;
}

/** One letter still to deliver. */
type Waiting = { conversationId: string; message: SupportMessage; to: string; createdAt: number; postedAt?: number };

const OUTBOX = 'iinpublic_support_outbox_v1:';
const ASKER = 'iinpublic_support_asker_v1:';
const MINUTE = 60_000;
const REPEAT_MIN_MS = 10 * MINUTE;
const REPEAT_MAX_MS = 6 * 60 * MINUTE;
const GIVE_UP_MS = 30 * 24 * 60 * MINUTE;

const nameOf = (letter: Pick<Waiting, 'conversationId' | 'message' | 'to'>): string =>
  `${OUTBOX}${portableSha256Hex(JSON.stringify([letter.conversationId, letter.message.id, letter.to])).slice(0, 32)}`;

const parsed = <T>(text: string | undefined): T | undefined => {
  try { return text ? JSON.parse(text) as T : undefined; } catch { return undefined; }
};

export class SupportMailService {
  private readonly posting = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly ports: SupportMailPorts) {}

  private now(): number { return this.ports.now?.() ?? Date.now(); }

  /**
   * Notes a message of mine as still to deliver, before it is saved, so that a kill in between loses nothing.
   * `post` sends it; `forget` takes the note back when the message could not be saved.
   */
  hold(conversationId: string, message: SupportMessage): { post(): Promise<void>; forget(): void } {
    const me = this.ports.me();
    const user = supportChatUser(conversationId);
    if (!me || !user) throw new Error('Not a chat with TechSupport');
    // A helper's answer goes to TechSupport too: the chat there stays whole.
    const to = user === me.id ? [TECHSUPPORT_ROOT_USER_ID] : [user, ...(me.id === TECHSUPPORT_ROOT_USER_ID ? [] : [TECHSUPPORT_ROOT_USER_ID])];
    const letters = to.map((id): Waiting => ({
      conversationId, to: id, createdAt: this.now(),
      message: { id: message.id, senderId: message.senderId, text: message.text, timestamp: message.timestamp },
    }));
    for (const letter of letters) this.ports.setItem(nameOf(letter), JSON.stringify(letter));
    return {
      post: async () => { await Promise.all(letters.map((letter) => this.post(letter))); },
      forget: () => { for (const letter of letters) this.ports.removeItem(nameOf(letter)); },
    };
  }

  /** Send what still waits: now, and from then on every minute. */
  async resend(): Promise<number> {
    if (!this.timer) {
      this.timer = setInterval(() => { void this.resend().catch(() => undefined); }, MINUTE);
      (this.timer as { unref?: () => void }).unref?.();
    }
    let sent = 0;
    for (const [name, item] of Object.entries(this.ports.items(OUTBOX) ?? {})) {
      const letter = parsed<Waiting>(item);
      const age = this.now() - Number(letter?.createdAt);
      if (!letter?.message || !(letter.postedAt === undefined || age < GIVE_UP_MS)) { this.ports.removeItem(name); continue; }
      const pause = Math.min(REPEAT_MAX_MS, Math.max(REPEAT_MIN_MS, age / 4));
      if (letter.postedAt !== undefined && this.now() - letter.postedAt < pause) continue;
      if (await this.post(letter)) sent += 1;
    }
    return sent;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async post(letter: Waiting): Promise<boolean> {
    const name = nameOf(letter);
    if (this.posting.has(name)) return false;
    this.posting.add(name);
    try {
      if (!await this.mail(letter.conversationId, letter.to, { message: letter.message })) return false;
      // It may have been confirmed meanwhile: do not write it back.
      if (letter.to === TECHSUPPORT_ROOT_USER_ID) this.ports.removeItem(name);
      else if (this.ports.items(OUTBOX)?.[name]) this.ports.setItem(name, JSON.stringify({ ...letter, postedAt: this.now() }));
      return true;
    } catch (error) {
      console.warn('[support-mail] not sent yet, it is tried again:', error);
      return false;
    } finally {
      this.posting.delete(name);
    }
  }

  private async mail(conversationId: string, to: string, what: Pick<SupportMail, 'message' | 'received'>, knownEpub = ''): Promise<boolean> {
    const me = this.ports.me();
    const pair = this.ports.pair();
    if (!me || !pair) return false;
    const recipientEpub = to === TECHSUPPORT_ROOT_USER_ID
      ? await this.ports.supportEpub()
      : knownEpub || this.asker(to)?.epub || await this.ports.userEpub(to);
    if (!recipientEpub) return false;
    const payload = await createSupportMail({ conversationId, fromId: me.id, fromName: me.stageName || '', toId: to, ...what }, pair);
    const result = await this.ports.deliver({
      // Anyone can list the IDs in a mailbox: this one tells nothing.
      envelopeId: `mbx_support_${portableSha256Hex(JSON.stringify([conversationId, to, what.message?.id ?? what.received])).slice(0, 40)}`,
      recipientId: to, recipientEpub, payload, context: 'support-mail', journal: false,
    });
    return result.stored;
  }

  private asker(userId: string): { pub: string; epub: string } | undefined {
    return parsed(this.ports.items(ASKER + userId)?.[ASKER + userId]);
  }

  /** The first key a user wrote with stays theirs; nobody else can take over their chat. */
  private async isAsker(userId: string, mail: SupportMail): Promise<boolean> {
    const known = this.asker(userId);
    const pub = known?.pub ?? await this.ports.publishedPub(userId).catch(() => undefined);
    if (pub && pub !== mail.proof.pub) return false;
    if (!known) this.ports.setItem(ASKER + userId, JSON.stringify({ pub: mail.proof.pub, epub: mail.fromEpub }));
    return true;
  }

  /**
   * A letter out of my mailbox. `false`: it stays there (a helper who may not answer at the moment). It
   * rejects when it cannot be judged or saved now; it stays then too. A forged one is thrown away.
   */
  async receive(raw: unknown): Promise<boolean> {
    const me = this.ports.me();
    if (!me) return false;
    const mail = await verifySupportMail(raw, me.id);
    if (!mail) return this.refuse('it is not signed, or not for me');
    if (!this.ports.items(OUTBOX)) throw new Error('app data is not loaded yet');
    const user = supportChatUser(mail.conversationId);
    const mine = user === me.id;
    if (!mine && !this.ports.isOperator()) return false;
    const fromUser = !mine && mail.fromId === user;
    if (!(fromUser ? await this.isAsker(user, mail) : await this.ports.isSupport(mail.proof.pub))) {
      return this.refuse(fromUser ? 'another key than this user\'s' : 'not from TechSupport');
    }
    for (const id of mail.received ?? []) {
      this.ports.removeItem(nameOf({ conversationId: mail.conversationId, to: mail.fromId, message: { id } as SupportMessage }));
    }
    if (!mail.message) return true;
    // Everybody who answers does so as TechSupport.
    if (mail.message.senderId !== (fromUser ? user : TECHSUPPORT_ROOT_USER_ID)) return this.refuse('written in another\'s name');
    await this.ports.take(mail.conversationId, mail.message, { id: mail.fromId, name: mail.fromName });
    // Said again for one that comes twice: the first word was lost.
    if (mine) {
      void this.mail(mail.conversationId, mail.fromId, { received: [mail.message.id] }, mail.fromEpub)
        .catch((error) => console.warn('[support-mail] could not confirm a message:', error));
    }
    return true;
  }

  private refuse(why: string): true {
    console.warn(`[support-mail] a letter was thrown away: ${why}`);
    return true;
  }
}
