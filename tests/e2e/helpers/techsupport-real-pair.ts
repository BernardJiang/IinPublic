import type { TechSupportSeaPair } from '../../../src/shared/techsupport';
import { loadTechSupportPairSync } from '../../../src/server/security/techsupport-key-custody';

/**
 * Loads the real TechSupport signing key from the encrypted vault this machine's own `.env.local`
 * names (`TECHSUPPORT_KEY_FILE` + `TECHSUPPORT_KEY_PASSPHRASE_FILE`; or the older plaintext
 * `TECHSUPPORT_SEA_PAIR_JSON`, sourced into `process.env` by every `test:e2e*`/
 * `test:e2e:native-app*` npm script before Playwright starts). Rotated 2026-09-16 specifically
 * so this key is never committed to the repo — the previous value was a placeholder whose
 * private half sat in plaintext across multiple E2E spec files in a public repo, so it was
 * never actually private.
 *
 * Specs that need a real TechSupport signature call this and `test.skip(!pair, ...)` when it is
 * unset, rather than hardcoding a fixture. OPEN-27 coverage signs grants in the Node test process
 * and never injects this pair into a browser; older dev-only K3 specs still use browser mode.
 *
 * CI impact: unless a CI job is separately given the key as a secret, these
 * specs will skip there. That's the intended tradeoff of not committing the real key anywhere —
 * add the secret to CI if you want this coverage to run there too.
 */
export function loadRealTechSupportPair(): TechSupportSeaPair | null {
  if (!process.env.TECHSUPPORT_KEY_FILE && !process.env.TECHSUPPORT_SEA_PAIR_JSON) return null;
  // Set but unreadable is an error, not a skip: a wrong path must not pass as "not configured".
  return loadTechSupportPairSync() as TechSupportSeaPair;
}
