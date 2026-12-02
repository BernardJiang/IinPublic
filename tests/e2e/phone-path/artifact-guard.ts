/**
 * Global setup for the phone path (OPEN-121 follow-on, "artifact identity", 2026-11-29): the
 * phone nodes and the hub run the prebuilt `dist/`, not `src/`, so a run against a stale build
 * tests code that no longer exists. Each build stamps the hash of its sources into
 * `build-id.json` (scripts/stamp-build-id.js); this compares it with the sources on disk now —
 * tracked, modified and untracked files alike — and stops the run before any spec if they differ.
 *
 * `npm run test:e2e:phone-path` rebuilds first, so it passes. A direct `npx playwright test
 * --config tests/e2e/phone-path/playwright.config.ts` after editing sources fails here, naming
 * the stale part. `PHONE_PATH_ALLOW_STALE_BUILD=1` skips the check (say so in any result you report).
 */
import * as path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { checkBuiltArtifacts } = require(path.resolve(__dirname, '..', '..', '..', 'scripts', 'source-fingerprint.cjs')) as {
  checkBuiltArtifacts: (root?: string) => string | null;
};

export default async function artifactGuard(): Promise<void> {
  const root = path.resolve(__dirname, '..', '..', '..');
  const problem = checkBuiltArtifacts(root);
  if (!problem) return;
  if (process.env.PHONE_PATH_ALLOW_STALE_BUILD === '1') {
    console.warn(`[phone-path] PHONE_PATH_ALLOW_STALE_BUILD=1: running against a stale build: ${problem}`);
    return;
  }
  throw new Error(`[phone-path] dist/ does not match the sources: ${problem}. Rebuild with \`npm run build:embedded\` (or run \`npm run test:e2e:phone-path\`, which builds first).`);
}
