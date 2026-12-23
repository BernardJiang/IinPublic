#!/usr/bin/env node
/**
 * Fast local-env drift check, wired as `pretest:all` so a stale `.env.local` fails in
 * seconds with a remediation hint instead of producing a full night of red E2E phases.
 *
 * Checks that the configured key (TECHSUPPORT_KEY_FILE, the encrypted vault; or the older plaintext
 * TECHSUPPORT_SEA_PAIR_JSON) matches the current TechSupport
 * announcement trust anchor in src/shared/techsupport-trust-anchors.json. The server
 * fails closed on this mismatch at boot, which is correct but expensive to discover
 * from a 20-minute suite run.
 *
 * Rules:
 * - Unset variable is OK: the server tolerates unconfigured mode and the real-pair
 *   jest suites skip themselves by design (see src/test/support/techsupport-real-pair.ts).
 * - Only public halves are ever printed. Never print priv/epriv.
 * - process.env wins over .env.local so the check can be exercised without editing
 *   the real file: TECHSUPPORT_KEY_FILE=... TECHSUPPORT_KEY_PASSPHRASE_FILE=... npm run doctor:env
 *
 * Background: each sibling worktree (IinPublic, IinPublic.claude, IinPublic.codex)
 * keeps its own git-ignored .env.local, so a key rotation performed in one worktree
 * silently breaks the others. After any rotation, point every worktree at the current vault.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const anchorsPath = path.join(root, 'src', 'shared', 'techsupport-trust-anchors.json');
const envPath = path.join(root, '.env.local');

function fail(message, hints) {
  console.error(`doctor:env FAIL — ${message}`);
  for (const hint of hints) console.error(`  fix: ${hint}`);
  process.exit(1);
}

function readEnvValue(file, name) {
  if (!fs.existsSync(file)) return null;
  const line = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  if (!line) return null;
  return line.slice(name.length + 1).trim().replace(/^['"]|['"]\s*$/g, '');
}

const anchors = JSON.parse(fs.readFileSync(anchorsPath, 'utf8'));
const current = anchors.announcement && anchors.announcement.current;
if (!current) fail('trust anchors file has no announcement.current', ['restore src/shared/techsupport-trust-anchors.json']);

const setting = (name) => process.env[name] || readEnvValue(envPath, name);
const keyFile = setting('TECHSUPPORT_KEY_FILE');
const raw = keyFile ? null : setting('TECHSUPPORT_SEA_PAIR_JSON');
if (!keyFile && !raw) {
  console.log(
    'doctor:env OK — no TECHSUPPORT_KEY_FILE (unconfigured mode; real-pair suites will skip)',
  );
  process.exit(0);
}

let pair;
if (keyFile) {
  // Opened as the server opens it, so a wrong passphrase fails here too.
  try {
    pair = require('../src/server/security/techsupport-key-custody').loadTechSupportPairSync({
      env: { TECHSUPPORT_KEY_FILE: keyFile, TECHSUPPORT_KEY_PASSPHRASE_FILE: setting('TECHSUPPORT_KEY_PASSPHRASE_FILE'), TECHSUPPORT_KEY_PASSPHRASE: setting('TECHSUPPORT_KEY_PASSPHRASE') },
    });
  } catch (error) {
    fail(`the TechSupport vault cannot be opened: ${error.message}`, [
      'check TECHSUPPORT_KEY_FILE and TECHSUPPORT_KEY_PASSPHRASE_FILE in .env.local (absolute paths)',
    ]);
  }
} else {
  try {
    pair = JSON.parse(raw);
  } catch {
    fail('TECHSUPPORT_SEA_PAIR_JSON is not valid JSON', ['use TECHSUPPORT_KEY_FILE with the encrypted vault instead']);
  }
  for (const field of ['pub', 'priv', 'epub', 'epriv']) {
    if (!pair[field]) fail(`TECHSUPPORT_SEA_PAIR_JSON is missing "${field}"`, ['use TECHSUPPORT_KEY_FILE with the encrypted vault instead']);
  }
}

if (pair.pub !== current) {
  const trusted = (anchors.announcement.trusted || []).map(String);
  const isRetired = trusted.includes(pair.pub);
  fail(
    `configured TechSupport announcement key (${pair.pub.slice(0, 12)}…) is ${
      isRetired ? 'a retired/trusted key, not' : 'not'
    } the current announcement key (${current.slice(0, 12)}…). The server refuses to boot with this drift.`,
    [
      'point TECHSUPPORT_KEY_FILE and TECHSUPPORT_KEY_PASSPHRASE_FILE in this .env.local at the current vault',
      'see docs/security/techsupport-key-custody-and-rotation.md',
      'or unset both to run in unconfigured mode (real-pair suites will skip)',
    ],
  );
}

console.log(`doctor:env OK — TechSupport announcement key matches current anchor (${current.slice(0, 12)}…)`);
