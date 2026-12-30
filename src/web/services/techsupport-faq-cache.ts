import { verifyFaqBundle, type SignedFaqBundle } from '../../shared/techsupport-faq-bundle';
import { verifyFaqEntry, isFaqEntryRollback, type SignedFaqEntry } from '../../shared/techsupport-faq-entry';
import { fetchGrantFromCache, fetchGrantLive } from './techsupport-delegate-cache';
import { readCachedRecoveryAnchor } from './techsupport-recovery-cache';
import techsupportFaqSeedBundle from '../../shared/techsupport-faq-seed.signed.json';
import { settingsStorage } from './core-storage';

import { fetchWithTimeout } from './fetch-with-timeout';

/** Every hub call here gives up after 10 s (docs/testing/gui-responsiveness-audit.md F16). */
const boundedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => fetchWithTimeout(input, init, 10_000);
let verifiedSeedFaqBundle: SignedFaqBundle | null | undefined; // undefined = not checked yet

/**
 * The curated starter FAQ (docs/TODO.md K5, `techsupport-faq-seed.ts`), verified once and
 * memoized. Compiled straight into the client bundle: it never touches Gun or localStorage, so it is available even on a brand-new device that has never
 * synced anything and even if the TechSupport device has never come online. Verification still
 * runs (never trust a compiled JSON file blindly) so a corrupted build artifact fails closed
 * exactly like any other untrusted input.
 */
export async function readSeedFaqBundle(): Promise<SignedFaqBundle | null> {
  if (verifiedSeedFaqBundle !== undefined) return verifiedSeedFaqBundle;
  // docs/TODO.md OPEN-29: passes today's cached recovery record so a seed signed by a
  // since-revoked DM key is rejected. Caveat: this result is memoized on first read — if a
  // recovery revocation of the seed's signer arrives LATER in the same session, the seed does
  // not retroactively stop being trusted until reload. Acceptable for v1: the seed is low-stakes
  // static help text, not live operational content, and each live entry below re-checks recovery.
  verifiedSeedFaqBundle = await verifyFaqBundle(techsupportFaqSeedBundle, { recovery: readCachedRecoveryAnchor() });
  return verifiedSeedFaqBundle;
}

// ---------------------------------------------------------------------------------------------
// Per-entry cache (docs/TODO.md OPEN-31)
//
// A client fetches only the signed record its own question hashes to, and caches only records it
// has actually looked up. The cache is
// therefore proportional to what THIS device asked, never to the global FAQ — and is additionally
// hard-capped (least-recently-cached first) so it can never grow into the localStorage quota that
// broke a real session with the old bundle cache.
// ---------------------------------------------------------------------------------------------

const FAQ_ENTRIES_STORAGE_KEY = 'iinpublic_techsupport_faq_entries_v1';
export const FAQ_ENTRY_CACHE_MAX = 100;

/**
 * Grant lookup for a delegate-signed entry: the local verified-grant cache first (kept fresh by
 * the relay poll, and the only source that works on a native embedded node with no live Gun
 * peering to the hub), then a live Gun read for a grant published moments ago.
 */
function grantCacheThenLive(gun: { get: (key: string) => any }) {
  return async (delegatePub: string): Promise<unknown> =>
    (await fetchGrantFromCache(delegatePub)) ?? (await fetchGrantLive(gun, delegatePub));
}

type CachedFaqEntryRecord = { entry: SignedFaqEntry; cachedAt: number };

function readFaqEntryCacheMap(): Record<string, CachedFaqEntryRecord> {
  try {
    const raw = settingsStorage.getItem(FAQ_ENTRIES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeFaqEntryCacheMap(map: Record<string, CachedFaqEntryRecord>): void {
  const keys = Object.keys(map);
  if (keys.length > FAQ_ENTRY_CACHE_MAX) {
    keys
      .sort((a, b) => (map[a]?.cachedAt ?? 0) - (map[b]?.cachedAt ?? 0))
      .slice(0, keys.length - FAQ_ENTRY_CACHE_MAX)
      .forEach((key) => delete map[key]);
  }
  try {
    settingsStorage.setItem(FAQ_ENTRIES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* localStorage unavailable/full — the verified entry is still returned to the caller this session */
  }
}

/** The locally cached signed record for one question, or null. Re-verify before trusting for anything that renders. */
export function readCachedFaqEntry(questionKey: string): SignedFaqEntry | null {
  return readFaqEntryCacheMap()[questionKey]?.entry ?? null;
}

/** Verifies one raw record from any source; caches and returns it only if it verifies and is not older than what we already hold. */
export async function applyRawFaqEntry(
  gun: { get: (key: string) => any },
  data: unknown,
): Promise<SignedFaqEntry | null> {
  const verified = await verifyFaqEntry(data, {
    fetchGrant: grantCacheThenLive(gun),
    recovery: readCachedRecoveryAnchor(),
  });
  if (!verified) return null;
  const map = readFaqEntryCacheMap();
  const existing = map[verified.questionKey]?.entry;
  if (existing && isFaqEntryRollback(existing, verified)) return existing;
  map[verified.questionKey] = { entry: verified, cachedAt: Date.now() };
  writeFaqEntryCacheMap(map);
  return verified;
}

/**
 * One targeted read for one question. Never throws: on any network/verification failure it falls
 * back to whatever verified record this device already cached (so a known question still
 * auto-answers offline), or null when there is none.
 */
export async function fetchFaqEntryFromServer(
  apiBase: string,
  gun: { get: (key: string) => any },
  questionKey: string,
): Promise<SignedFaqEntry | null> {
  try {
    const res = await boundedFetch(`${apiBase}/api/support/faq-entries/${encodeURIComponent(questionKey)}`);
    if (res.ok) {
      const body = (await res.json()) as { entry?: unknown };
      if (body.entry) {
        const applied = await applyRawFaqEntry(gun, body.entry);
        if (applied) return applied;
      }
    }
  } catch {
    /* fall through to the local cache */
  }
  return readCachedFaqEntry(questionKey);
}

/**
 * Newest-first, server-capped listing for the master's "Delegate activity" audit view. Verified
 * but deliberately NOT cached — an admin listing must not fill the same bounded cache askers use.
 */
export async function fetchRecentFaqEntriesFromServer(
  apiBase: string,
  gun: { get: (key: string) => any },
  limit = 100,
): Promise<SignedFaqEntry[]> {
  try {
    const res = await boundedFetch(`${apiBase}/api/support/faq-entries?limit=${encodeURIComponent(String(limit))}`);
    if (!res.ok) return [];
    const body = (await res.json()) as { entries?: unknown[] };
    const out: SignedFaqEntry[] = [];
    for (const raw of Array.isArray(body.entries) ? body.entries : []) {
      const verified = await verifyFaqEntry(raw, {
        fetchGrant: grantCacheThenLive(gun),
        recovery: readCachedRecoveryAnchor(),
      });
      if (verified) out.push(verified);
    }
    return out;
  } catch {
    return [];
  }
}
