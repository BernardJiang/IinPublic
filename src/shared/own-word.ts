/**
 * What a person says to the network about themselves: their public record, and whom they block. It is signed as a
 * whole with the keys that belong to their user ID, so it means the same whoever hands it on (their app, their
 * phone's node, another phone on the same Wi-Fi), nobody else can say it for them, and the newest word counts.
 */
import { createSignedP2PEnvelopeProof, verifySignedP2PEnvelopeProof, type SeaSigningPair, type SignedP2PEnvelopeProof } from './p2p-runtime';
import type { UserKeys } from './user-key-id';

export type OwnWordKind = 'record' | 'block';
export type OwnWordPair = SeaSigningPair & { epub: string };
/** `content` is kept as the text that was signed: a record comes out the same whatever JSON it went through. */
type OwnWord = { content: string; epub: string; proof: SignedP2PEnvelopeProof };

const payload = (kind: OwnWordKind, userId: string, epub: string, content: string): unknown =>
  ({ type: `iinpublic-own-${kind}-v1`, userId, epub, content });

function parse(word: unknown): OwnWord | null {
  if (typeof word !== 'string') return null;
  try {
    const { content, epub, proof } = JSON.parse(word) as OwnWord;
    return typeof content === 'string' && typeof epub === 'string' && epub && typeof proof?.pub === 'string' ? { content, epub, proof } : null;
  } catch {
    return null;
  }
}

export async function signOwnWord(kind: OwnWordKind, userId: string, content: object, pair: OwnWordPair, at = Date.now()): Promise<string> {
  const text = JSON.stringify(content);
  const proof = await createSignedP2PEnvelopeProof({ pair, payload: payload(kind, userId, pair.epub, text), timestamp: new Date(at).toISOString() });
  return JSON.stringify({ content: text, epub: pair.epub, proof } satisfies OwnWord);
}

/** When it says it was signed, before anything is checked: an old word is not worth the check. */
export function ownWordTime(word: unknown): number | null {
  const at = Date.parse(parse(word)?.proof.timestamp ?? '');
  return Number.isFinite(at) ? at : null;
}

/** What was said and the keys that signed it, or null. Whether those are this user's keys is for the caller to say. */
export async function readOwnWord<T extends object>(
  kind: OwnWordKind, userId: string, word: unknown,
): Promise<{ content: T; keys: UserKeys; at: number } | null> {
  const said = parse(word);
  if (!said) return null;
  const checked = await verifySignedP2PEnvelopeProof({
    proof: said.proof, payload: payload(kind, userId, said.epub, said.content), maxSkewMs: Infinity,
  }).catch(() => ({ ok: false }));
  if (!checked.ok) return null;
  const content = JSON.parse(said.content) as T | null;
  if (!content || typeof content !== 'object') return null;
  return { content, keys: { pub: said.proof.pub, epub: said.epub }, at: Date.parse(said.proof.timestamp) };
}

/** The content of a word about blocking: `about` is the other person's user ID. */
export type BlockWord = { about: string; blocked: boolean };
