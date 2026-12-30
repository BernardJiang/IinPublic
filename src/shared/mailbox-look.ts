/**
 * Who may look into a mailbox: the names of waiting messages tell who writes to whom, so the hub gives them only to
 * the mailbox's owner. The owner's app signs "I look into the mailbox of <user ID>" with the user's key and sends that
 * as a header with each look; the hub checks that the keys belong to the ID (user-key-id.ts, user-key-registry.ts).
 * A signature is used again for a few minutes, so a phone does not sign for every poll.
 */
import { createSignedP2PEnvelopeProof, verifySignedP2PEnvelopeProof, type SeaSigningPair, type SignedP2PEnvelopeProof } from './p2p-runtime';

export const MAILBOX_LOOK_HEADER = 'x-iinpublic-mailbox-look';
/** Phone clocks are off by minutes; one that is off by more is told the hub's time and signs again. */
export const MAILBOX_LOOK_MAX_SKEW_MS = 10 * 60_000;
const REUSE_MS = 4 * 60_000;
const MAX_HEADER = 4_096;

export type LookingPair = SeaSigningPair & { epub: string };
type Look = { epub: string; proof: SignedP2PEnvelopeProof };

const payload = (userId: string, epub: string): unknown => ({ type: 'iinpublic-mailbox-look-v1', userId, epub });
// Keys, times and signatures are ASCII, so btoa/atob are enough, in the page, a worker and Node.
const encode = (look: Look): string => btoa(JSON.stringify(look));

export async function signMailboxLook(userId: string, pair: LookingPair, now = Date.now()): Promise<string> {
  return encode({
    epub: pair.epub,
    proof: await createSignedP2PEnvelopeProof({ pair, payload: payload(userId, pair.epub), timestamp: new Date(now).toISOString() }),
  });
}

export type MailboxLookResult = { ok: true; pub: string; epub: string } | { ok: false; reason: string };

/** The keys that signed this look; whether they are that user's is for the caller to say. */
export async function readMailboxLook(header: string, userId: string, now = Date.now()): Promise<MailboxLookResult> {
  try {
    if (header.length > MAX_HEADER) return { ok: false, reason: 'too long' };
    const { epub, proof } = JSON.parse(atob(header)) as Look;
    if (typeof epub !== 'string' || !epub) return { ok: false, reason: 'malformed' };
    const checked = await verifySignedP2PEnvelopeProof({ proof, payload: payload(userId, epub), now: new Date(now), maxSkewMs: MAILBOX_LOOK_MAX_SKEW_MS });
    return checked.ok ? { ok: true, pub: proof.pub, epub } : { ok: false, reason: checked.reason };
  } catch {
    return { ok: false, reason: 'malformed' };
  }
}

/** What goes along with each look into one's own mailbox. */
export interface MailboxLook {
  headers(userId: string): Promise<Record<string, string>>;
  /** The hub did not accept the time of the signature and said its own. */
  correct?(hubTime: number): void;
}

/** Signs for `userId` with the keys that are there at that moment; without any, the look goes unsigned. */
export class MailboxLookSigner implements MailboxLook {
  private kept: { userId: string; pub: string; until: number; header: Promise<string> } | null = null;
  private clockOffset = 0;

  constructor(private readonly keysOf: (userId: string) => LookingPair | null | undefined, private readonly now: () => number = Date.now) {}

  async headers(userId: string): Promise<Record<string, string>> {
    const pair = this.keysOf(userId);
    if (!pair?.pub || !pair.priv || !pair.epub) return {};
    if (this.kept?.userId !== userId || this.kept.pub !== pair.pub || this.kept.until <= this.now()) {
      this.kept = { userId, pub: pair.pub, until: this.now() + REUSE_MS, header: signMailboxLook(userId, pair, this.now() + this.clockOffset) };
    }
    const kept = this.kept;
    try {
      return { [MAILBOX_LOOK_HEADER]: await kept.header };
    } catch {
      if (this.kept === kept) this.kept = null;
      return {};
    }
  }

  correct(hubTime: number): void {
    this.clockOffset = hubTime - this.now();
    this.kept = null;
  }
}

/** Ask with a signed look; once more with the hub's time when it says that ours is off. */
export async function lookIntoMailbox(
  look: MailboxLook | undefined,
  userId: string,
  ask: (headers: Record<string, string>) => Promise<Response>,
): Promise<Response> {
  const headers = await look?.headers(userId) ?? {};
  const response = await ask(headers);
  if (response.status !== 401 || !look?.correct || !headers[MAILBOX_LOOK_HEADER]) return response;
  const { hubTime } = await response.clone().json().catch(() => ({})) as { hubTime?: unknown };
  if (typeof hubTime !== 'number' || !Number.isFinite(hubTime)) return response;
  look.correct(hubTime);
  return ask(await look.headers(userId));
}
