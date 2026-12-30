#!/usr/bin/env node
// Prints the phone-path spec files for shard <i> of <n>, balanced by measured run time.
// Used by scripts/run-test-all.sh, which runs each shard on its own hub and phone nodes.
// Files are dealt longest first to the shard with the least time so far. A file missing from
// SECONDS (a new spec) counts as 60 s; update the table when a spec's time changes a lot.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Seconds per file, from test:all 2026-12-14 (three shards beside mass): shard 1 ran 14.8 min and
// the others 8-9 with the 2026-11-29 table (14 had grown a test; 21-domain-recovery, 27, 29 and 30
// were missing). A file missing here counts as 60 s.
const SECONDS = {
  '01-place-journey': 42,
  '02-talk-match-chat-journey': 34,
  '03-place-refusals-and-expiry': 149,
  '04-mismatch-block-leave': 164,
  '05-restart-keeps-identity': 16,
  '06-rename': 38,
  '07-mesh-reconnect-delivery': 72,
  '07b-reconnect-from-either-side': 15,
  '08-nearby-v3-gossip': 16,
  '09-tag-graph-tour': 50,
  '10-hung-hub-responsiveness': 102,
  '11-delete-answer': 30,
  '12-signed-exchange-chain': 41,
  '13-phone-and-browser-talk': 16,
  '14-auto-exchange': 62,
  '15-starter-tags': 78,
  '16-message-while-offline': 108,
  '17-location-refused': 5,
  '18-sent-burst-survives-restart': 39,
  '19-nearby-ring': 51,
  '20-row-gestures': 29,
  '21-dm-toast-and-inbox': 34,
  '21-domain-recovery': 152,
  '22-deal-match': 28,
  '23-linked-devices-handoff-erase': 53,
  '24-phone-browser-match-chat': 64,
  '26-sender-killed-after-burst': 43,
  '27-unattended-answer': 162,
  '28-unattended-match-share': 51,
  '29-node-takes-mailbox-dm': 46,
  '30-unattended-chatbot-off': 66,
  '31-withdrawn-file': 60,
  '32-interrupted-file': 60,
  '33-talks-survive-a-kill': 38,
  '34-talk-sent-before-the-link': 40,
  '35-link-goes-along': 28,
  '44-close-by-without-internet': 22,
  '49-someone-elses-keys': 58,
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
