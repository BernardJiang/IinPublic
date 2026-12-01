#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

/** Move the previous merged outputs aside; namespaced blobs remain in place. */
function archiveTestAllReports(root, archiveDir) {
  const moved = [];
  for (const name of ['blob-merged', 'playwright-report']) {
    const source = path.join(root, name);
    if (!fs.existsSync(source)) continue;
    fs.mkdirSync(archiveDir, { recursive: true });
    const destination = path.join(archiveDir, name);
    if (fs.existsSync(destination)) throw new Error(`report archive already exists: ${destination}`);
    fs.renameSync(source, destination);
    moved.push(name);
  }
  return moved;
}

if (require.main === module) {
  const [root, archiveDir] = process.argv.slice(2);
  if (!root || !archiveDir) throw new Error('expected repository root and archive directory');
  const moved = archiveTestAllReports(root, archiveDir);
  if (moved.length) console.log(`[test:all] preserved previous reports in ${archiveDir}`);
}

module.exports = { archiveTestAllReports };
