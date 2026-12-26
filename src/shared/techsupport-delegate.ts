import { canonicalSerialize } from './cid';
import SEA from 'gun/sea';
import { isTrustedDmPubWithRecovery, type RecoveryAnchorRecord } from './techsupport-recovery';

/**
 * Delegated TechSupport answers (docs/TODO.md K7, design note
 * docs/design/techsupport-k7-design-note.md — "signed redirect").
 *
 * The master TechSupport DM private key never leaves the operator's own device. Instead the
 * operator mints a small, signed, expiring credential extending trust to a co-operator's OWN
 * keypair ("may answer TechSupport questions"), revocable at any time. A delegate's answers are
 * signed with their own key; verification checks the answer's author against the master anchors
 * OR a currently-valid grant for that pub — never by handing over the master key.
 */

export interface TechSupportDelegateGrant {
  /** The delegate's OWN identity pub (an ordinary registered user) — never the master's. */
  delegatePub: string;
  /**
   * The delegate's ordinary app user id, as the operator entered it when issuing the grant.
   * Not part of the trust decision (that's `delegatePub` + the signature) — kept only so a
   * question-sender can resolve this delegate's epub for mailbox fan-out the same way it already
   * resolves any other peer's (`resolvePeerEpub(userId)`), without a second lookup scheme.
   */
  delegateUserId: string;
  /** Operator-chosen label (e.g. "Alice's phone") — audit-only, never shown to askers. */
  label: string;
  issuedAt: string;
  /** Hard cap; no grant is open-ended. */
  expiresAt: string;
  /** Set (and republished) to revoke before expiry. */
  revokedAt: string | null;
  /** Who issued this: a trust anchor, or a helper who may invite (then `viaJson` proves it). */
  masterPub: string;
  signature: string;
  /**
   * The root key lets this helper appoint helpers of their own ("may invite", owner 2026-12-25), without
   * a break since this time. Signed apart from the grant, so older apps still accept the grant itself.
   */
  mayInviteSince?: string;
  mayInviteSignature?: string;
  /** Only in a grant issued by such a helper: their own root-signed grant, as JSON. */
  viaJson?: string;
}

/** The part of a grant its signature covers. */
export type UnsignedDelegateGrant = Omit<TechSupportDelegateGrant, 'signature' | 'mayInviteSince' | 'mayInviteSignature' | 'viaJson'>;

/** What the Delegates window asks for: a new grant, a renewal, or a change of the right to invite. */
export type DelegateIssueInput = {
  delegateUserId: string;
  label: string;
  ttlDays: number;
  /** Only the root key's holder can give it. */
  mayInvite?: boolean;
  /** Keep this end instead of `ttlDays`. */
  expiresAt?: string;
};

export const DELEGATE_GRANT_DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DELEGATE_GRANT_MAX_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const DELEGATE_GRANTS_ROOT = 'techsupport-delegates';
export const DELEGATE_REVOCATIONS_ROOT = 'techsupport-delegate-revocations';

function normalizedTimestamp(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  return null;
}

export function delegateGrantSigningPayload(grant: UnsignedDelegateGrant): string {
  return canonicalSerialize({
    kind: 'techsupport-delegate-grant',
    delegatePub: grant.delegatePub,
    delegateUserId: grant.delegateUserId,
    label: grant.label,
    issuedAt: grant.issuedAt,
    expiresAt: grant.expiresAt,
    revokedAt: grant.revokedAt,
    masterPub: grant.masterPub,
  });
}

function mayInviteSigningPayload(grant: UnsignedDelegateGrant, mayInviteSince: string): string {
  return canonicalSerialize({
    kind: 'techsupport-delegate-may-invite',
    delegatePub: grant.delegatePub,
    issuedAt: grant.issuedAt,
    expiresAt: grant.expiresAt,
    mayInviteSince,
    masterPub: grant.masterPub,
  });
}

/** Signatures already found good: every client verifies the whole roster again at each poll. */
const goodSignatures = new Set<string>();
const MAX_GOOD_SIGNATURES = 500;

async function isSignedBy(pub: string, signature: string, payload: string): Promise<boolean> {
  const key = `${pub}|${signature}|${payload}`;
  if (goodSignatures.has(key)) return true;
  try {
    const verified = await SEA.verify(signature, pub);
    if ((typeof verified === 'string' ? verified : canonicalSerialize(verified)) !== payload) return false;
  } catch {
    return false;
  }
  if (goodSignatures.size >= MAX_GOOD_SIGNATURES) goodSignatures.clear();
  goodSignatures.add(key);
  return true;
}

/**
 * Issues or re-issues (edits/revokes) a grant. The signer is the root key's holder, or a helper who may
 * invite: they pass their own grant as `viaJson`. Only the root key can give `mayInviteSince`.
 */
export async function signDelegateGrant(
  input: {
    delegatePub: string; delegateUserId: string; label: string; expiresAt: string; issuedAt?: string; revokedAt?: string | null;
    mayInviteSince?: string | undefined; viaJson?: string | undefined;
  },
  pair: { pub: string; priv: string; epub?: string; epriv?: string },
): Promise<TechSupportDelegateGrant> {
  const unsigned: UnsignedDelegateGrant = {
    delegatePub: input.delegatePub,
    delegateUserId: input.delegateUserId,
    label: input.label,
    issuedAt: input.issuedAt || new Date().toISOString(),
    expiresAt: input.expiresAt,
    revokedAt: input.revokedAt ?? null,
    masterPub: pair.pub,
  };
  const signature = await SEA.sign(delegateGrantSigningPayload(unsigned), pair);
  if (!signature) throw new Error('Could not sign TechSupport delegate grant');
  if (input.viaJson) return { ...unsigned, signature, viaJson: input.viaJson };
  if (!input.mayInviteSince) return { ...unsigned, signature };
  const mayInviteSignature = await SEA.sign(mayInviteSigningPayload(unsigned, input.mayInviteSince), pair);
  if (!mayInviteSignature) throw new Error('Could not sign the right to invite');
  return { ...unsigned, signature, mayInviteSince: input.mayInviteSince, mayInviteSignature };
}

/** Since when a grant issued now may say "may invite": a renewal goes on, a new start does not bring old helpers back. */
export function mayInviteSinceFor(current: TechSupportDelegateGrant | null | undefined, now: Date = new Date()): string {
  return isValidDelegateGrant(current, now) && current?.mayInviteSince ? current.mayInviteSince : now.toISOString();
}

/** What a helper who may invite signs: never longer than their own grant, never before their right began. */
export function helperGrantTerms(own: TechSupportDelegateGrant, expiresAt: string, now: Date = new Date()): { viaJson: string; issuedAt: string; expiresAt: string } {
  // The clocks of two devices differ: a grant must not look older than the right it rests on.
  const issuedAt = new Date(Math.max(now.getTime(), new Date(own.issuedAt).getTime() + 1)).toISOString();
  return { viaJson: JSON.stringify(own), issuedAt, expiresAt: expiresAt < own.expiresAt ? expiresAt : own.expiresAt };
}

/**
 * Verifies signature + shape + anchor only — does NOT check expiry/revocation (see
 * `isValidDelegateGrant` for that). Never throws (fail-closed discipline matching
 * `verifyFaqBundle`/`verifyTechSupportGreeting`): callers get null on any malformed or
 * untrusted input.
 *
 * `options.recovery` (docs/TODO.md OPEN-29): when supplied, a grant signed by a `masterPub` the
 * recovery authority has since revoked is rejected even if that pub is still in the compiled
 * `dm.trusted` list — a compromised root's already-issued delegate grants must stop working the
 * moment recovery revokes it, not linger until the next client rebuild. Optional and additive:
 * every existing call site that doesn't pass it keeps its exact current behavior.
 *
 * A grant issued by a helper who may invite is accepted when the root-signed grant it carries says
 * so. Whether that helper may *still* invite is time-dependent: `isDelegateGrantInForce`.
 */
export async function verifyDelegateGrant(
  value: unknown,
  options?: { recovery?: RecoveryAnchorRecord | null | undefined },
): Promise<TechSupportDelegateGrant | null> {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<TechSupportDelegateGrant>;
  if (
    !candidate.delegatePub ||
    !candidate.delegateUserId ||
    typeof candidate.label !== 'string' ||
    !candidate.issuedAt ||
    !candidate.expiresAt ||
    candidate.revokedAt === undefined ||
    !candidate.masterPub ||
    !candidate.signature
  ) {
    return null;
  }
  const byRoot = isTrustedDmPubWithRecovery(candidate.masterPub, options?.recovery);
  if (!byRoot && typeof candidate.viaJson !== 'string') return null;

  // GunService deserializes ISO strings to Date objects on server reads. Normalize them back to
  // the exact signed wire representation before canonical verification; browser/Gun wire callers
  // already supply strings.
  const issuedAt = normalizedTimestamp(candidate.issuedAt);
  const expiresAt = normalizedTimestamp(candidate.expiresAt);
  const revokedAt = candidate.revokedAt === null ? null : normalizedTimestamp(candidate.revokedAt);
  if (!issuedAt || !expiresAt || (candidate.revokedAt !== null && !revokedAt)) return null;

  const unsigned: UnsignedDelegateGrant = {
    delegatePub: candidate.delegatePub,
    delegateUserId: candidate.delegateUserId,
    label: candidate.label,
    issuedAt,
    expiresAt,
    revokedAt,
    masterPub: candidate.masterPub,
  };
  const issuedAtMs = new Date(unsigned.issuedAt).getTime();
  const expiresAtMs = new Date(unsigned.expiresAt).getTime();
  const revokedAtMs = unsigned.revokedAt ? new Date(unsigned.revokedAt).getTime() : null;
  if (
    !Number.isFinite(issuedAtMs) ||
    !Number.isFinite(expiresAtMs) ||
    expiresAtMs <= issuedAtMs ||
    expiresAtMs - issuedAtMs > DELEGATE_GRANT_MAX_TTL_MS ||
    (revokedAtMs !== null && (!Number.isFinite(revokedAtMs) || revokedAtMs < issuedAtMs))
  ) {
    return null;
  }
  const signed = { ...unsigned, signature: candidate.signature };
  if (!(await isSignedBy(unsigned.masterPub, signed.signature, delegateGrantSigningPayload(unsigned)))) return null;
  if (!byRoot) {
    const viaJson = candidate.viaJson as string;
    const via = await verifyViaGrant(viaJson, options);
    return via && mayAppoint(via, unsigned) && !isTrustedDmPubWithRecovery(unsigned.delegatePub, options?.recovery) ? { ...signed, viaJson } : null;
  }
  // Gun merges records field by field: a right left over from an earlier issue does not fit this one, and is dropped.
  const mayInviteSince = normalizedTimestamp(candidate.mayInviteSince);
  if (
    !mayInviteSince || revokedAt || typeof candidate.mayInviteSignature !== 'string'
    || !(await isSignedBy(unsigned.masterPub, candidate.mayInviteSignature, mayInviteSigningPayload(unsigned, mayInviteSince)))
  ) return signed;
  return { ...signed, mayInviteSince, mayInviteSignature: candidate.mayInviteSignature };
}

const MAX_VIA_JSON_CHARS = 4_000;

/** The root-signed grant of a helper who may invite, as carried by what they issue. One step only: their helpers cannot invite. */
async function verifyViaGrant(viaJson: string, options?: { recovery?: RecoveryAnchorRecord | null | undefined }): Promise<TechSupportDelegateGrant | null> {
  if (viaJson.length > MAX_VIA_JSON_CHARS) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(viaJson);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const via = await verifyDelegateGrant({ ...raw, viaJson: undefined }, options);
  return via?.mayInviteSince ? via : null;
}

function mayAppoint(via: TechSupportDelegateGrant, grant: UnsignedDelegateGrant): boolean {
  const time = (value: string) => new Date(value).getTime();
  return via.delegatePub === grant.masterPub
    && grant.delegatePub !== grant.masterPub
    && !!via.mayInviteSince && time(grant.issuedAt) >= time(via.mayInviteSince)
    && time(grant.expiresAt) <= time(via.expiresAt);
}

/** The newer of what is known of the inviting helper and what the grant carries; both signature-verified. */
function newestInviter(viaJson: string, known: TechSupportDelegateGrant | null | undefined): TechSupportDelegateGrant {
  const carried = JSON.parse(viaJson) as TechSupportDelegateGrant;
  return known && isDelegateGrantRollback(known, carried) ? known : carried;
}

/**
 * A verified grant counts now: not revoked, not expired and, when a helper issued it, that helper may
 * still invite. `inviter` is what is known of them today (`grant.masterPub`): their revocation ends
 * the grants they gave.
 */
export function isDelegateGrantInForce(
  grant: TechSupportDelegateGrant | null | undefined,
  inviter: TechSupportDelegateGrant | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!grant || !isValidDelegateGrant(grant, now)) return false;
  if (!grant.viaJson) return true;
  const today = newestInviter(grant.viaJson, inviter);
  return isValidDelegateGrant(today, now) && !!today.mayInviteSince && today.delegatePub === grant.masterPub
    && new Date(grant.issuedAt).getTime() >= new Date(today.mayInviteSince).getTime();
}

/** Who may send an invitation: the root key, or a helper whose own grant allows it today. */
export async function isTrustedInviter(
  invite: { masterPub: string; viaJson?: string },
  fetchGrant: (delegatePub: string) => Promise<unknown>,
  recovery?: RecoveryAnchorRecord | null,
): Promise<boolean> {
  if (isTrustedDmPubWithRecovery(invite.masterPub, recovery)) return true;
  const via = invite.viaJson ? await verifyViaGrant(invite.viaJson, { recovery }) : null;
  if (!via || via.delegatePub !== invite.masterPub) return false;
  const known = await verifyDelegateGrant(await fetchGrant(invite.masterPub).catch(() => null), { recovery });
  const today = newestInviter(invite.viaJson as string, known);
  return isValidDelegateGrant(today) && !!today.mayInviteSince;
}

/** Pure time check on an already-signature-verified grant: not revoked, not expired. */
export function isValidDelegateGrant(
  grant: TechSupportDelegateGrant | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!grant) return false;
  if (grant.revokedAt) return false;
  const expiry = new Date(grant.expiresAt).getTime();
  if (!Number.isFinite(expiry)) return false;
  return expiry > now.getTime();
}

/**
 * Monotonic anti-rollback rule for the one-record-per-delegate v1 graph shape. It makes retries
 * idempotent, permits an explicitly newer re-issue, and refuses an older signed grant (including
 * the pre-revocation form of the same issue) from replacing newer locally-observed knowledge.
 * The append-only revocation discovery root supplies first-seen history when available; no local
 * rule can prove freshness if every transport withholds both current state and that history.
 */
export function isDelegateGrantRollback(
  current: TechSupportDelegateGrant,
  incoming: TechSupportDelegateGrant,
): boolean {
  if (current.delegatePub !== incoming.delegatePub) return true;
  // What the root key said of somebody stands above any helper's appointment, until it has expired.
  if (incoming.viaJson && !current.viaJson && (current.revokedAt || isValidDelegateGrant(current))) return true;
  const currentIssued = new Date(current.issuedAt).getTime();
  const incomingIssued = new Date(incoming.issuedAt).getTime();
  if (!Number.isFinite(incomingIssued)) return true;
  if (!Number.isFinite(currentIssued)) return false;
  if (incomingIssued < currentIssued) return true;
  if (incomingIssued > currentIssued) return false;
  if (current.revokedAt && !incoming.revokedAt) return true;
  if (current.revokedAt && incoming.revokedAt) {
    return new Date(incoming.revokedAt).getTime() < new Date(current.revokedAt).getTime();
  }
  // The same grant without its right to invite: somebody left the extra fields out on the way.
  return !!current.mayInviteSince && !incoming.mayInviteSince && !incoming.revokedAt;
}

/** Signature-verify AND validity-check in one call — the common case for a trust decision. */
export async function verifyValidDelegateGrant(value: unknown, now: Date = new Date()): Promise<TechSupportDelegateGrant | null> {
  const verified = await verifyDelegateGrant(value);
  return isValidDelegateGrant(verified, now) ? verified : null;
}

/**
 * True when `pub` may author content rendered as TechSupport: either a compiled master anchor
 * (or, docs/TODO.md OPEN-29, a recovery-extended one — and rejected outright if recovery has
 * revoked it, even though it's still compiled-trusted), or the holder of a currently-valid
 * delegate grant whose OWN masterPub passes that same recovery-aware check (a grant issued by a
 * since-revoked master stops authorizing its delegate immediately, not just at the next client
 * rebuild), or, for a grant issued by a helper who may invite, while that helper still may.
 * `fetchGrant` is injected so this module stays Gun-agnostic (callers supply a live
 * Gun read or a local verified-grant cache). Never throws — a `fetchGrant` failure is treated as
 * "no grant," not an error.
 */
export async function isTrustedTechSupportAuthorPub(
  pub: string | undefined | null,
  fetchGrant: (delegatePub: string) => Promise<unknown>,
  recovery?: RecoveryAnchorRecord | null,
): Promise<boolean> {
  const candidate = String(pub ?? '').trim();
  if (!candidate) return false;
  if (isTrustedDmPubWithRecovery(candidate, recovery)) return true;
  try {
    const grant = await verifyDelegateGrant(await fetchGrant(candidate), { recovery });
    const inviter = grant?.viaJson ? await verifyDelegateGrant(await fetchGrant(grant.masterPub), { recovery }) : null;
    return isDelegateGrantInForce(grant, inviter);
  } catch {
    return false;
  }
}

/** Gun path for one delegate's grant record — one soul per delegate pub, overwritten to edit/revoke. */
export function delegateGrantPath(delegatePub: string): string[] {
  return [DELEGATE_GRANTS_ROOT, delegatePub];
}

/**
 * Append-only discovery location for a signed revoked grant. The mutable per-delegate slot remains
 * the fast current-state lookup; this second root preserves each revocation as its own record so a
 * stale mutable slot cannot, by itself, resurrect authority for a newly installed client.
 */
export function delegateRevocationPath(grant: TechSupportDelegateGrant): string[] {
  if (!grant.revokedAt) throw new Error('A delegate revocation path requires revokedAt');
  const revision = encodeURIComponent(`${grant.delegatePub}|${grant.issuedAt}|${grant.revokedAt}`);
  return [DELEGATE_REVOCATIONS_ROOT, revision];
}
