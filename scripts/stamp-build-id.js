#!/usr/bin/env node
/**
 * S3 embedded-node: stamp a matching build-id into dist/web and dist/server.
 *
 * "Desktop autoupdate: ship UI + node together; never let dist/web and
 * dist/server drift across an update" (docs/TODO.md). electron-builder
 * packages both as extraResources of the SAME app bundle, so a normal
 * autoupdate already replaces them atomically as one unit — but that's a
 * packaging *convention*, not something enforced at runtime. If a build ever
 * ships partially (e.g. a CI step fails between `build:web` and
 * `build:server`, or someone manually copies one half of `dist/` into an
 * existing install), the UI and the embedded node could silently disagree
 * about API/Gun-graph shape with no signal to the user or the logs.
 *
 * This script writes the SAME build-id (git short SHA if available, else a
 * timestamp+random fallback) into both build outputs right after they're
 * produced:
 *   - dist/web/build-id.json   (served as a static file by the embedded node)
 *   - dist/server/server/build-id.json (read by this same server at boot)
 *
 * `src/server/bootstrap/http-bootstrap.ts` compares the two at startup, in
 * embedded mode only, and logs a loud warning (not a crash — a stale/missing
 * UI build-id should not block the node from serving) if they don't match.
 *
 * Run via `npm run build:embedded` (after build:web + build:server).
 *
 * The stamp also carries `sourceHash` (scripts/source-fingerprint.cjs): the hash of the build inputs
 * before and after the build, plus measurements of the actual output trees. A direct invocation
 * without the pre-build capture can still write an identity stamp for diagnosis.
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const buildOutputRoot = process.env.IINPUBLIC_BUILD_OUTPUT ? path.resolve(process.env.IINPUBLIC_BUILD_OUTPUT) : path.join(repoRoot, 'dist');

function resolveBuildId() {
  const qualificationCommit = process.env.IINPUBLIC_QUALIFICATION_COMMIT;
  if (qualificationCommit && /^[a-f0-9]{40,64}$/.test(qualificationCommit)) return qualificationCommit.slice(0, 12);
  try {
    const sha = execSync('git rev-parse --short HEAD', { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    if (sha) return sha;
  } catch {
    // Not a git checkout (e.g. extracted release tarball) — fall through.
  }
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function resolveBuiltAt() {
  const sourceDateEpoch = Number(process.env.SOURCE_DATE_EPOCH);
  if (Number.isFinite(sourceDateEpoch) && sourceDateEpoch >= 0) {
    return new Date(sourceDateEpoch * 1000).toISOString();
  }
  try {
    const epoch = execSync('git log -1 --format=%ct', { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    if (/^\d+$/.test(epoch)) return new Date(Number(epoch) * 1000).toISOString();
  } catch {
    // Source archive without Git metadata: retain a valid, explicit build time.
  }
  return new Date().toISOString();
}

function writeStamp(targetDir, label) {
  if (!fs.existsSync(targetDir)) {
    console.warn(`[stamp-build-id] skipping ${label}: ${targetDir} does not exist (build it first)`);
    return false;
  }
  const stampPath = path.join(targetDir, 'build-id.json');
  fs.writeFileSync(stampPath, `${JSON.stringify(stamp, null, 2)}\n`);
  console.log(`[stamp-build-id] wrote ${label} -> ${stampPath}`);
  return true;
}

// The content of every build input as built (OPEN-121 follow-on): a test run compares it with the
// sources it is about to test, since a commit hash says nothing about a dirty worktree.
const { computeSourceFingerprint, measureBuiltArtifacts } = require('./source-fingerprint.cjs');
const source = computeSourceFingerprint(repoRoot);
const expectedSourceHash = process.env.IINPUBLIC_BUILD_SOURCE_HASH;
if (expectedSourceHash && expectedSourceHash !== source.sourceHash) {
  console.error('[stamp-build-id] build inputs changed while the build was running; rebuild before stamping.');
  process.exit(1);
}

const stamp = {
  buildId: resolveBuildId(),
  builtAt: resolveBuiltAt(),
  sourceHash: source.sourceHash,
  sourceFiles: source.files,
  sourceDirty: source.dirty,
  commit: source.commit,
  sourceCapturedBeforeBuild: Boolean(expectedSourceHash),
  protocolRelease1: process.env.IINPUBLIC_E2E_PROTOCOL_RELEASE1 === '1',
  artifactHashes: measureBuiltArtifacts(buildOutputRoot),
};

const webOk = writeStamp(path.join(buildOutputRoot, 'web'), 'dist/web');
// Matches src/server/tsconfig.json outDir (../../dist/server) + rootDir (src),
// so src/server/index.ts -> dist/server/server/index.js.
const serverOk = writeStamp(path.join(buildOutputRoot, 'server', 'server'), 'dist/server/server');

if (!webOk || !serverOk) {
  console.error('[stamp-build-id] one or both build outputs are missing — run build:web and build:server first.');
  process.exit(1);
}

console.log(`[stamp-build-id] buildId=${stamp.buildId}`);
