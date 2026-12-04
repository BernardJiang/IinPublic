'use strict';

// A deterministic measurement primitive for qualification manifests. It measures the entire
// declared tree, including modes and empty directories; it deliberately rejects links and special
// files instead of silently skipping inputs or following paths outside the declared root.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function measureQualificationTree(root, options = {}) {
  const entries = [];
  const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  const rootPath = path.resolve(root);
  const realRoot = fs.realpathSync(rootPath);
  function visit(full, relative) {
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      if (!relative || !options.allowInternalSymlinks) throw new Error(`Symbolic link in qualification tree: ${relative || '.'}`);
      const resolved = fs.realpathSync(full);
      const inside = path.relative(realRoot, resolved);
      if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) throw new Error(`External symbolic link in qualification tree: ${relative}`);
      entries.push({ path: relative, type: 'symlink', mode: stat.mode & 0o7777, target: fs.readlinkSync(full) });
      return;
    }
    const mode = stat.mode & 0o7777;
    if (stat.isDirectory()) {
      entries.push({ path: relative, type: 'directory', mode });
      const names = fs.readdirSync(full).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
      for (const name of names) visit(path.join(full, name), relative ? `${relative}/${name}` : name);
    } else if (stat.isFile()) {
      entries.push({ path: relative, type: 'file', mode, size: stat.size, sha256: digest(fs.readFileSync(full)) });
    } else {
      throw new Error(`Unsupported file in qualification tree: ${relative || '.'}`);
    }
  }
  visit(rootPath, '');
  if (entries[0].type !== 'directory') throw new Error('Qualification tree root must be a directory');
  return { version: 1, entries, sha256: digest(JSON.stringify({ version: 1, entries })) };
}

module.exports = { measureQualificationTree };
