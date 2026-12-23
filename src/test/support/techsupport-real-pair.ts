import type { TechSupportSeaPair } from '../../shared/techsupport';
import { loadTechSupportPairSync } from '../../server/security/techsupport-key-custody';

/**
 * Loads the real TechSupport signing key from the encrypted vault this machine's own `.env.local`
 * names (`TECHSUPPORT_KEY_FILE` + `TECHSUPPORT_KEY_PASSPHRASE_FILE`; the key itself is not in
 * `.env.local`. `TECHSUPPORT_SEA_PAIR_JSON`, the older plaintext setting, still works; sourced into `process.env` by `npm test`/`test:unit`/
 * `test:integration` before Jest starts). Rotated 2026-09-16 specifically so this key is never
 * committed to the repo — the previous value was a placeholder whose private half sat in
 * plaintext across multiple E2E fixture files in a public repo, so it was never actually
 * private. Tests that need to sign as TechSupport call this and skip themselves (see
 * `describeWithRealTechSupportPair`) when it's unset, rather than falling back to a hardcoded
 * fixture.
 *
 * CI impact: unless a CI job is separately given the key as a secret, these
 * tests will skip there. That's the intended tradeoff of not committing the real key anywhere —
 * add the secret to CI if you want this coverage to run there too.
 */
export function loadRealTechSupportPair(): TechSupportSeaPair | null {
  if (!process.env.TECHSUPPORT_KEY_FILE && !process.env.TECHSUPPORT_SEA_PAIR_JSON) return null;
  // Set but unreadable is an error, not a skip: a wrong path must not pass as "not configured".
  return loadTechSupportPairSync() as TechSupportSeaPair;
}

/**
 * `describe.skip` when the real key isn't available locally, `describe` (running for real,
 * pair passed to the suite body) when it is — the standard shape for a suite that needs the
 * real TechSupport identity to sign anything.
 */
export function describeWithRealTechSupportPair(
  name: string,
  fn: (pair: TechSupportSeaPair) => void,
): void {
  const pair = loadRealTechSupportPair();
  if (!pair) {
    describe.skip(`${name} (skipped: no TECHSUPPORT_KEY_FILE in .env.local)`, () => {
      it('is skipped', () => {});
    });
    return;
  }
  describe(name, () => fn(pair));
}

/**
 * OPEN-29: the recovery authority's own key, loaded from a SEPARATE setting — deliberately never
 * the same variable as the DM key's, matching the real deployment's genuinely separate offline
 * custody for this key. Preferred: `TECHSUPPORT_RECOVERY_KEY_FILE` naming the encrypted vault on
 * attached cold storage, unlocked with `TECHSUPPORT_RECOVERY_KEY_PASSPHRASE_FILE` (or
 * `TECHSUPPORT_RECOVERY_KEY_PASSPHRASE`) — set them on the command line for a drill, never in
 * `.env.local`. Legacy: the plaintext `TECHSUPPORT_RECOVERY_SEA_PAIR_JSON`.
 */
export function loadRealTechSupportRecoveryPair(): TechSupportSeaPair | null {
  const keyFile = process.env.TECHSUPPORT_RECOVERY_KEY_FILE;
  if (keyFile) {
    return loadTechSupportPairSync({
      keyFile,
      env: {
        TECHSUPPORT_KEY_PASSPHRASE_FILE: process.env.TECHSUPPORT_RECOVERY_KEY_PASSPHRASE_FILE,
        TECHSUPPORT_KEY_PASSPHRASE: process.env.TECHSUPPORT_RECOVERY_KEY_PASSPHRASE,
      },
    }) as TechSupportSeaPair;
  }
  const raw = process.env.TECHSUPPORT_RECOVERY_SEA_PAIR_JSON;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TechSupportSeaPair>;
    if (!parsed.pub || !parsed.priv || !parsed.epub || !parsed.epriv) return null;
    return parsed as TechSupportSeaPair;
  } catch {
    return null;
  }
}

/** Same shape as {@link describeWithRealTechSupportPair}, for the recovery key. */
export function describeWithRealTechSupportRecoveryPair(
  name: string,
  fn: (pair: TechSupportSeaPair) => void,
): void {
  const pair = loadRealTechSupportRecoveryPair();
  if (!pair) {
    describe.skip(`${name} (skipped: no TECHSUPPORT_RECOVERY_KEY_FILE or TECHSUPPORT_RECOVERY_SEA_PAIR_JSON)`, () => {
      it('is skipped', () => {});
    });
    return;
  }
  describe(name, () => fn(pair));
}
