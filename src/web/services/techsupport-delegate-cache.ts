import {
  DELEGATE_REVOCATIONS_ROOT,
  isDelegateGrantInForce,
  isDelegateGrantRollback,
  isTrustedTechSupportAuthorPub,
  verifyDelegateGrant,
  delegateGrantPath,
  type TechSupportDelegateGrant,
} from '../../shared/techsupport-delegate';
import { readCachedRecoveryAnchor } from './techsupport-recovery-cache';
import { settingsStorage } from './core-storage';

import { fetchWithTimeout } from './fetch-with-timeout';

/** Every hub call here gives up after 10 s (docs/testing/gui-responsiveness-audit.md F16). */
const boundedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => fetchWithTimeout(input, init, 10_000);
/**
 * Local cache of signature-verified TechSupport delegate grants (docs/TODO.md K7).
 *
 * Mirrors `techsupport-faq-cache.ts`'s pattern exactly: only a grant that `verifyDelegateGrant`
 * accepted is ever cached, so every reader here can trust the *signature* without re-checking it
 * — but expiry/revocation are time-dependent, so callers still run `isCurrentDelegateGrant` at the
 * point of use rather than trusting cache freshness. Used both to let `ui-manager.ts` (which has
 * no live Gun handle) re-verify a delegate-authored message's authority at render time, and to
 * build the master's delegate roster / an ordinary user's own eligibility check.
 */

const DELEGATE_GRANTS_STORAGE_KEY = 'iinpublic_techsupport_delegate_grants_v1';

function readAll(): Record<string, TechSupportDelegateGrant> {
  try {
    const raw = settingsStorage.getItem(DELEGATE_GRANTS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, TechSupportDelegateGrant>;
  } catch {
    return {};
  }
}

function writeAll(grants: Record<string, TechSupportDelegateGrant>): void {
  try {
    settingsStorage.setItem(DELEGATE_GRANTS_STORAGE_KEY, JSON.stringify(grants));
  } catch {
    /* localStorage unavailable/full — the in-memory subscription value still works this session */
  }
}

export function readCachedDelegateGrants(): TechSupportDelegateGrant[] {
  return Object.values(readAll());
}

export function readCachedDelegateGrant(delegatePub: string): TechSupportDelegateGrant | null {
  return readAll()[delegatePub] ?? null;
}

/** The grant counts now, as far as this installation knows (a helper's appointment ends with their own grant). */
export function isCurrentDelegateGrant(grant: TechSupportDelegateGrant | null | undefined, now: Date = new Date()): boolean {
  return isDelegateGrantInForce(grant, grant?.viaJson ? readCachedDelegateGrant(grant.masterPub) : null, now);
}

function writeCachedDelegateGrant(grant: TechSupportDelegateGrant): void {
  const all = readAll();
  all[grant.delegatePub] = grant;
  writeAll(all);
}

/** Reconcile a signature-verified record with this installation's monotonic local knowledge. */
export function reconcileVerifiedDelegateGrant(
  verified: TechSupportDelegateGrant,
): TechSupportDelegateGrant {
  const current = readCachedDelegateGrant(verified.delegatePub);
  if (current && isDelegateGrantRollback(current, verified)) return current;
  writeCachedDelegateGrant(verified);
  return verified;
}

/** Verifies + caches one raw grant record, regardless of where it came from (a live Gun `.on()`
 * push or an HTTP relay fetch — see `fetchDelegateGrantsFromServer`). Returns null and leaves the
 * cache untouched on any malformed/untrusted input (K2-3 discipline). */
export async function applyRawDelegateGrant(data: unknown): Promise<TechSupportDelegateGrant | null> {
  // docs/TODO.md OPEN-29: a grant signed by a since-revoked masterPub is rejected here too.
  const verified = await verifyDelegateGrant(data, { recovery: readCachedRecoveryAnchor() });
  if (!verified) return null;
  // OPEN-27: Gun paths are writable/replayable transport. Once this installation has observed a
  // newer issue or a revocation, never let an older still-valid signature roll local authority
  // backward. Returning the current record also makes subscribers immediately re-apply the safe
  // state instead of treating the replay as fresh authority.
  return reconcileVerifiedDelegateGrant(verified);
}

/**
 * docs/TODO.md K7 follow-on: a native (embedded-node) device has no generic Gun peering to the
 * hub (embedded-node.ts dials it "for discovery only"), so `subscribeToDelegateGrants`'s live
 * `.on()` subscription never fires there — a real phone would never see it holds a grant, nor
 * would an asker ever be able to verify a delegate-signed answer. This is the read-side relay
 * fetch for both cases: GET the full roster the hub actually holds and verify+cache each one.
 */
export async function fetchDelegateGrantsFromServer(apiBase: string): Promise<TechSupportDelegateGrant[]> {
  const res = await boundedFetch(`${apiBase}/api/support/delegate-grants`);
  // An unavailable relay is not an authoritative empty roster. Callers that use this result to
  // enable/disable delegate mode must be able to preserve the last signature-verified grant on a
  // transport failure instead of silently treating the person as revoked (OPEN-107).
  if (!res.ok) throw new Error(`Delegate grant roster returned ${res.status}`);
  const body = (await res.json()) as { grants?: unknown[]; revocations?: unknown[] };
  const grants = Array.isArray(body.grants) ? body.grants : [];
  const revocations = Array.isArray(body.revocations) ? body.revocations : [];
  const verified: TechSupportDelegateGrant[] = [];
  // Apply current slots first and append-only tombstones second. Reconciliation is monotonic in
  // either order, but this ordering also makes the fresh-install behavior explicit and stable.
  for (const raw of [...grants, ...revocations]) {
    const grant = await applyRawDelegateGrant(raw);
    if (grant) verified.push(grant);
  }
  return verified;
}

/** Persist a root-signed grant before presenting it as issued to the master. */
export async function publishDelegateGrantToServer(apiBase: string, grant: TechSupportDelegateGrant): Promise<void> {
  const res = await boundedFetch(`${apiBase}/api/support/delegate-grants`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(grant),
  });
  if (!res.ok) throw new Error(`Delegate grant storage returned ${res.status}`);
}

/** The `fetchGrant` callback shape `isTrustedTechSupportAuthorPub`/`verifyFaqBundle` expect, backed by the local cache. */
export async function fetchGrantFromCache(delegatePub: string): Promise<unknown> {
  return readCachedDelegateGrant(delegatePub);
}

/**
 * Whether what `pub` signs counts as TechSupport's word now: its own key, or a helper's with a grant in force.
 * A helper this device has not heard of is looked up; when the list cannot be read this rejects, for "not
 * from TechSupport" would be a guess.
 */
export async function isTechSupportKey(pub: string, apiBase: string): Promise<boolean> {
  const known = () => isTrustedTechSupportAuthorPub(pub, fetchGrantFromCache, readCachedRecoveryAnchor());
  if (await known()) return true;
  await fetchDelegateGrantsFromServer(apiBase);
  return known();
}

/**
 * Subscribe to the public delegate-grant roster and cache each signature-verified update
 * (revocations/edits republish the same soul, so this naturally picks those up too). Malformed or
 * untrusted-key publishes are silently dropped (K2-3 discipline) — the previous good cache
 * survives. Returns an unsubscribe function.
 */
export function subscribeToDelegateGrants(
  gun: { get: (key: string) => any },
  onVerified?: (grant: TechSupportDelegateGrant) => void,
): () => void {
  const grantRef = gun.get(delegateGrantPath('')[0]).map();
  const revocationRef = gun.get(DELEGATE_REVOCATIONS_ROOT).map();
  const handler = async (data: unknown, recordKey: string) => {
    if (!recordKey || recordKey === '_') return;
    const verified = await applyRawDelegateGrant(data);
    if (!verified) return;
    onVerified?.(verified);
  };
  grantRef.on(handler);
  revocationRef.on(handler);
  return () => {
    grantRef.off();
    revocationRef.off();
  };
}

/**
 * Live single-grant fetch reconciled against monotonic verified local knowledge. The transport
 * read is live, but a replayed older Gun value cannot roll a previously-seen revocation back.
 */
export function fetchGrantLive(
  gun: { get: (key: string) => any },
  delegatePub: string,
  timeoutMs = 800,
): Promise<TechSupportDelegateGrant | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    let ref = gun.get(delegateGrantPath(delegatePub)[0]);
    for (const segment of delegateGrantPath(delegatePub).slice(1)) ref = ref.get(segment);
    ref.once(async (data: unknown) => {
      clearTimeout(timer);
      resolve(await applyRawDelegateGrant(data));
    });
  });
}
