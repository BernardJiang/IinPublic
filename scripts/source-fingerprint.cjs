#!/usr/bin/env node
/**
 * Fingerprint of the sources `dist/web` and `dist/server` are built from (OPEN-121 follow-on,
 * "artifact identity", 2026-11-29).
 *
 * A commit hash alone does not say what was built: a dirty worktree, an untracked file or an
 * edit made after the last build all leave HEAD the same. This hashes the CONTENT of every build
 * input as it is on disk now (tracked, modified and untracked-but-not-ignored files alike), so
 * `scripts/stamp-build-id.js` can write it into `build-id.json` and a test run can compare it with
 * the sources it is about to test (`tests/e2e/phone-path/artifact-guard.ts`).
 *
 *   node scripts/source-fingerprint.cjs          # prints { sourceHash, files, dirty, commit }
 *   node scripts/source-fingerprint.cjs --check  # exits 1 if dist/web or dist/server is stale
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { measureQualificationTree } = require('./lib/qualification-tree');

const repoRoot = path.resolve(__dirname, '..');

/** Everything webpack (dist/web) and tsc (dist/server) read, plus the post-build steps. */
const BUILD_INPUTS = [
  'src',
  'public',
  'webpack.config.js',
  'tsconfig.json',
  'tsconfig.webpack.json',
  'package.json',
  'package-lock.json',
  'scripts/add-sri.js',
  'scripts/generate-web-checksums.js',
  'scripts/copy-server-assets.mjs',
  'scripts/webpack-neutral-import-meta-loader.js',
  'scripts/protocol-manifest-tool.js',
  'scripts/build-embedded.js',
  'scripts/build-qualification-output.js',
  'scripts/stamp-build-id.js',
  'scripts/source-fingerprint.cjs',
  'scripts/lib/qualification-tree.js',
  'scripts/lib/sha256sums.js',
];

function git(args, root) {
  return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).toString();
}

function walk(root, rel, out) {
  const abs = path.join(root, rel);
  let stat;
  try { stat = fs.statSync(abs); } catch { return; }
  if (stat.isFile()) { out.push(rel); return; }
  if (!stat.isDirectory()) return;
  for (const name of fs.readdirSync(abs)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    walk(root, path.posix.join(rel, name), out);
  }
}

/** Under `src/` but never built into dist/ (Jest tests): editing them does not make a build stale. */
const NOT_BUILT = /^src\/test\//;

/** Input files, relative to the repo, sorted. Git decides what is ignored when it can. */
function listInputs(root = repoRoot) {
  let files;
  try {
    const listed = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...BUILD_INPUTS], root);
    files = listed.split('\0').filter(Boolean);
  } catch {
    files = [];
    for (const input of BUILD_INPUTS) walk(root, input, files);
  }
  return [...new Set(files.filter((file) => !NOT_BUILT.test(file)))].sort();
}

function computeSourceFingerprint(root = repoRoot) {
  const files = listInputs(root);
  const hash = crypto.createHash('sha256');
  for (const rel of files) {
    hash.update(rel);
    hash.update('\0');
    try {
      hash.update(fs.readFileSync(path.join(root, rel)));
    } catch {
      // Tracked but deleted in the worktree: the deletion is part of what gets built.
      hash.update('<missing>');
    }
    hash.update('\0');
  }
  let commit = '';
  let dirty = null;
  try {
    commit = git(['rev-parse', 'HEAD'], root).trim();
    dirty = git(['status', '--porcelain', '--', ...BUILD_INPUTS], root).split('\n').some((line) => line.trim() && !NOT_BUILT.test(line.slice(3)));
  } catch {
    // Not a git checkout.
  }
  return { sourceHash: hash.digest('hex'), files: files.length, dirty, commit };
}

function readStamp(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** The output trees before stamping. Exclude only the two generated metadata files. */
function measureBuiltArtifacts(outputRoot, webRoot = path.join(outputRoot, 'web')) {
  const digest = (root, excluded) => {
    const entries = measureQualificationTree(root).entries.filter((entry) => !excluded.includes(entry.path));
    return crypto.createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  };
  return {
    web: digest(webRoot, ['build-id.json', 'SHA256SUMS']),
    server: digest(path.join(outputRoot, 'server'), ['server/build-id.json']),
  };
}

/**
 * Compare `dist/web` and `dist/server` with the sources on disk. Returns `null` when both were
 * built from exactly these sources, else a sentence saying what is wrong.
 */
function checkBuiltArtifacts(root = repoRoot, webDir = 'dist/web') {
  const current = computeSourceFingerprint(root);
  const stamps = [
    [webDir, readStamp(path.join(root, webDir, 'build-id.json'))],
    ['dist/server', readStamp(path.join(root, 'dist', 'server', 'server', 'build-id.json'))],
  ];
  const problems = [];
  for (const [label, stamp] of stamps) {
    if (!stamp) problems.push(`${label} has no build-id.json (not built, or built before the source stamp)`);
    else if (!stamp.sourceHash) problems.push(`${label} was stamped without a source hash (build id ${stamp.buildId})`);
    else if (stamp.sourceHash !== current.sourceHash) {
      problems.push(`${label} was built from other sources (build ${String(stamp.sourceHash).slice(0, 12)}, sources now ${current.sourceHash.slice(0, 12)}${current.dirty ? ', worktree dirty' : ''})`);
    } else if (!stamp.sourceCapturedBeforeBuild || !stamp.artifactHashes?.web || !stamp.artifactHashes?.server) {
      problems.push(`${label} has no pre-build source capture and artifact measurements`);
    } else if (stamp.protocolRelease1 !== (process.env.IINPUBLIC_E2E_PROTOCOL_RELEASE1 === '1')) {
      problems.push(`${label} was built for a different protocol fixture`);
    }
  }
  if (!problems.length) {
    const [, web] = stamps[0];
    const [, server] = stamps[1];
    if (web.buildId !== server.buildId || web.artifactHashes.web !== server.artifactHashes.web
      || web.artifactHashes.server !== server.artifactHashes.server) {
      problems.push('web and server build evidence does not match');
    } else {
      try {
        const measured = measureBuiltArtifacts(path.join(root, 'dist'), path.join(root, webDir));
        if (measured.web !== web.artifactHashes.web) problems.push(`${webDir} contents changed after the build`);
        if (measured.server !== web.artifactHashes.server) problems.push('dist/server contents changed after the build');
      } catch (error) {
        problems.push(`could not measure build artifacts: ${error.message}`);
      }
    }
  }
  return problems.length ? problems.join('; ') : null;
}

module.exports = { BUILD_INPUTS, listInputs, computeSourceFingerprint, measureBuiltArtifacts, checkBuiltArtifacts };

if (require.main === module) {
  if (process.argv.includes('--check')) {
    const problem = checkBuiltArtifacts();
    if (problem) {
      console.error(`[source-fingerprint] stale build: ${problem}. Rebuild with \`npm run build:embedded\`.`);
      process.exit(1);
    }
    console.log('[source-fingerprint] dist/web and dist/server match the sources');
  } else if (process.argv.includes('--hash')) {
    console.log(computeSourceFingerprint().sourceHash);
  } else {
    console.log(JSON.stringify(computeSourceFingerprint(), null, 2));
  }
}
