/**
 * What one person says about another: a rating (1-5 stars) or "this person is an adult". Signed, and
 * one per pair and kind, so a changed mind replaces the earlier word and nobody counts twice. The hub
 * counts them, like Friend marks (`friend-mark.ts`).
 */
import { portableSha256Hex } from './portable-sha256';
import {
  createSignedP2PEnvelopeProof,
  verifySignedP2PEnvelopeProof,
  type SeaSigningPair,
  type SignedP2PEnvelopeProof,
} from './p2p-runtime';
import type { Reputation } from './types';
import { hubDate } from './hub-time';

export const PERSON_MARKS_KEY = 'reputation-person-marks';
const KIND = 'iinpublic-person-mark';
/** The highest value of each kind; 0 withdraws it. */
const HIGHEST = { review: 5, adult: 1 } as const;
export type PersonMarkAbout = keyof typeof HIGHEST;

type PersonMarkContent = {
  version: 1;
  kind: typeof KIND;
  about: PersonMarkAbout;
  value: number;
  markerUserId: string;
  markerPub: string;
  targetUserId: string;
  targetPub: string;
  updatedAt: string;
};
export type SignedPersonMark = PersonMarkContent & { proof: SignedP2PEnvelopeProof };
/** What the hub keeps of a mark: never who made it. */
export type StoredPersonMark = { about: PersonMarkAbout; value: number; updatedAt: string };

export const personMarkPairHash = (mark: Pick<PersonMarkContent, 'about' | 'markerPub' | 'targetPub'>): string =>
  portableSha256Hex(`person-mark-v1::${mark.about}::${mark.markerPub}::${mark.targetPub}`);

function contentOf(mark: PersonMarkContent): PersonMarkContent {
  const { about, value, markerUserId, markerPub, targetUserId, targetPub, updatedAt } = mark;
  return { version: 1, kind: KIND, about, value, markerUserId, markerPub, targetUserId, targetPub, updatedAt };
}

const signingPayload = (content: PersonMarkContent): unknown => ({ type: `${KIND}-v1`, content });

function isPersonMark(value: unknown): value is SignedPersonMark {
  const mark = value as Partial<SignedPersonMark> | null;
  return !!mark && typeof mark === 'object' && mark.version === 1 && mark.kind === KIND
    && (mark.about === 'review' || mark.about === 'adult')
    && Number.isInteger(mark.value) && mark.value! >= 0 && mark.value! <= HIGHEST[mark.about]
    && [mark.markerUserId, mark.markerPub, mark.targetUserId, mark.targetPub].every((id) => typeof id === 'string' && !!id.trim())
    && mark.markerUserId !== mark.targetUserId && mark.markerPub !== mark.targetPub
    && typeof mark.updatedAt === 'string' && Number.isFinite(Date.parse(mark.updatedAt))
    && mark.proof?.pub === mark.markerPub && mark.proof?.timestamp === mark.updatedAt;
}

export async function createSignedPersonMark(input: {
  about: PersonMarkAbout;
  value: number;
  markerUserId: string;
  targetUserId: string;
  targetPub: string;
  pair: SeaSigningPair;
  updatedAt?: string;
}): Promise<SignedPersonMark> {
  const updatedAt = input.updatedAt ?? hubDate().toISOString();
  const content = contentOf({ ...input, version: 1, kind: KIND, markerPub: input.pair.pub, updatedAt });
  const mark = { ...content, proof: await createSignedP2PEnvelopeProof({ pair: input.pair, payload: signingPayload(content), timestamp: updatedAt }) };
  if (!isPersonMark(mark)) throw new Error('malformed person mark');
  return mark;
}

export async function verifySignedPersonMark(
  value: unknown,
  now = hubDate(),
): Promise<{ ok: true; mark: SignedPersonMark } | { ok: false; reason: string }> {
  if (!isPersonMark(value)) return { ok: false, reason: 'malformed person mark' };
  const verified = await verifySignedP2PEnvelopeProof({
    proof: value.proof, payload: signingPayload(contentOf(value)), now, maxSkewMs: 5 * 60 * 1000,
  });
  return verified.ok ? { ok: true, mark: value } : { ok: false, reason: verified.reason };
}

/** The credit numbers these marks add up to. */
export function creditFromPersonMarks(marks: Iterable<StoredPersonMark>, adultVotesNeeded: number): Partial<Reputation> {
  const given = [...marks].filter((mark) => mark.value > 0);
  const ratings = given.filter((mark) => mark.about === 'review').map((mark) => mark.value);
  const adultVotes = given.filter((mark) => mark.about === 'adult').length;
  return {
    reviewCount: ratings.length,
    starRating: ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : 3,
    likedCount: ratings.filter((rating) => rating >= 4).length,
    dislikedCount: ratings.filter((rating) => rating <= 2).length,
    ageVerificationVotes: adultVotes,
    ageVerified: adultVotes >= adultVotesNeeded,
  };
}
