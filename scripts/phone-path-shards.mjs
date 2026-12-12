#!/usr/bin/env node
// Prints the phone-path spec files for shard <i> of <n>, balanced by measured run time.
// Used by scripts/run-test-all.sh, which runs each shard on its own hub and phone nodes.
// Files are dealt longest first to the shard with the least time so far. A file missing from
// SECONDS (a new spec) counts as 60 s; update the table when a spec's time changes a lot.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Seconds per file, from `npm run test:e2e:phone-path` 2026-11-29 (three shards side by side, after
// the Nearby leave fix and Talk delivery off the journal: 52.8 min one at a time → 10 min). A file
// missing here counts as 60 s.
const SECONDS = {
  '01-place-journey': 48,
  '02-talk-match-chat-journey': 46,
  '03-place-refusals-and-expiry': 206,
  '04-mismatch-block-leave': 210,
  '05-restart-keeps-identity': 29,
  '06-rename': 45,
  '07-mesh-reconnect-delivery': 28,
  '07b-reconnect-from-either-side': 25,
  '08-nearby-v3-gossip': 21,
  '09-tag-graph-tour': 44,
  '10-hung-hub-responsiveness': 109,
  '11-delete-answer': 44,
  '12-signed-exchange-chain': 58,
  '13-phone-and-browser-talk': 19,
  '14-auto-exchange': 59,
  '15-starter-tags': 67,
  '16-message-while-offline': 62,
  '17-location-refused': 11,
  '18-sent-burst-survives-restart': 56,
  '19-nearby-ring': 43,
  '20-row-gestures': 43,
  '21-domain-recovery': 45,
  '22-mixed-version-domain': 60,
  '21-dm-toast-and-inbox': 43,
  '22-deal-match': 46,
  '23-linked-devices-handoff-erase': 63,
  '24-phone-browser-match-chat': 75,
  '25-legacy-peer-dm': 82,
  '26-sender-killed-after-burst': 70,
  '28-unattended-match-share': 115,
};

export function phonePathShards(files, n) {
  const cost = (f) => SECONDS[path.basename(f, '.spec.ts')] ?? 60;
  const shards = Array.from({ length: n }, () => ({ total: 0, files: [] }));
  for (const f of [...files].sort((a, b) => cost(b) - cost(a) || a.localeCompare(b))) {
    const least = shards.reduce((a, b) => (b.total < a.total ? b : a));
    least.files.push(f);
    least.total += cost(f);
  }
  return shards.map((s) => s.files.sort());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [i, n] = process.argv.slice(2).map(Number);
  const dir = 'tests/e2e/phone-path';
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.spec.ts')).map((f) => `${dir}/${f}`);
  console.log((phonePathShards(files, n)[i - 1] ?? []).join(' '));
}
