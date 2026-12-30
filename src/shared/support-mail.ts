/**
 * What the two sides of a chat with TechSupport send each other (UI-45): one message, or the word that
 * messages have arrived. It travels encrypted in the other side's mailbox like any offline message, and no
 * server keeps a copy. Anybody can put an envelope into anybody's mailbox, so its writer signs it.
 */
import {
  createSignedP2PEnvelopeProof,
  verifySignedP2PEnvelopeProof,
  type SeaSigningPair,
  type SignedP2PEnvelopeProof,
} from './p2p-runtime';
import { TECHSUPPORT_ROOT_USER_ID } from './techsupport';

export const SUPPORT_MAIL_KIND = 'support-mail-v1';
const CHAT = `conv_support_${TECHSUPPORT_ROOT_USER_ID}_`;

export type SupportMessage = { id: string; senderId: string; text: string; timestamp: string };
type SupportMailContent = {
  conversationId: string;
  /** The account that sends it: the user, TechSupport, or a helper answering in TechSupport's name. */
  fromId: string;
  fromName: string;
  /** Where an answer to it is encrypted to. */
  fromEpub: string;
  toId: string;
  message?: SupportMessage;
  /** IDs of messages that arrived: their sender stops repeating them. */
  received?: string[];
};
export type SupportMail = SupportMailContent & { kind: typeof SUPPORT_MAIL_KIND; proof: SignedP2PEnvelopeProof };

/** The user whose chat with TechSupport this is; '' for any other chat. */
export const supportChatUser = (conversationId: string): string =>
  (conversationId.startsWith(CHAT) ? conversationId.slice(CHAT.length) : '');

const contentOf = (mail: SupportMailContent): SupportMailContent => ({
  conversationId: mail.conversationId,
  fromId: mail.fromId,
  fromName: mail.fromName,
  fromEpub: mail.fromEpub,
  toId: mail.toId,
  ...(mail.message ? {
    message: { id: mail.message.id, senderId: mail.message.senderId, text: mail.message.text, timestamp: mail.message.timestamp },
  } : {}),
  ...(mail.received ? { received: [...mail.received] } : {}),
});
const signingPayload = (content: SupportMailContent): unknown => ({ type: SUPPORT_MAIL_KIND, content });

const filled = (...values: unknown[]): boolean => values.every((value) => typeof value === 'string' && value.trim() !== '');

function isSupportMail(value: unknown): value is SupportMail {
  const mail = value as Partial<SupportMail> | null;
  if (!mail || typeof mail !== 'object' || mail.kind !== SUPPORT_MAIL_KIND) return false;
  if (!filled(mail.conversationId, mail.fromId, mail.fromEpub, mail.toId, mail.proof?.pub) || typeof mail.fromName !== 'string') return false;
  if (!supportChatUser(mail.conversationId!)) return false;
  const { message, received } = mail;
  if (message && !(filled(message.id, message.senderId, message.text, message.timestamp) && Number.isFinite(Date.parse(message.timestamp)))) return false;
  if (received && !(Array.isArray(received) && received.length > 0 && filled(...received))) return false;
  return !!(message || received);
}

export async function createSupportMail(
  content: Omit<SupportMailContent, 'fromEpub'>,
  pair: SeaSigningPair & { epub: string },
): Promise<SupportMail> {
  const signed = contentOf({ ...content, fromEpub: pair.epub });
  const mail = { kind: SUPPORT_MAIL_KIND, ...signed, proof: await createSignedP2PEnvelopeProof({ pair, payload: signingPayload(signed) }) } as const;
  if (!isSupportMail(mail)) throw new Error('malformed support mail');
  return mail;
}

/** The letter, when it is whole, for me, and signed by the key it names. Whose key that is, the caller checks. */
export async function verifySupportMail(value: unknown, me: string): Promise<SupportMail | null> {
  if (!isSupportMail(value) || value.toId !== me) return null;
  // It may have waited for weeks: no limit on its age.
  const verified = await verifySignedP2PEnvelopeProof({
    proof: value.proof, payload: signingPayload(contentOf(value)), maxSkewMs: Number.POSITIVE_INFINITY,
  });
  return verified.ok ? value : null;
}
