'use strict';

// A deterministic measurement primitive for qualification manifests. It measures the entire
// declared tree, including modes and empty directories; it deliberately rejects links and special
// files instead of silently skipping inputs or following paths outside the declared root.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function measurement(entries) {
  return { version: 1, entries, sha256: digest(JSON.stringify({ version: 1, entries })) };
}

function measureQualificationTree(root, options = {}) {
  const entries = [];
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
  return measurement(entries);
}

/** Outputs can also be standalone binaries. Hash those in bounded chunks. */
function measureQualificationArtifact(filename) {
  const location = path.resolve(filename);
  const before = fs.lstatSync(location);
  if (before.isDirectory()) return measureQualificationTree(location);
  if (!before.isFile()) throw new Error('Qualification artifact must be a regular file or directory');
  const sameFile = (stat) => stat.isFile() && stat.dev === before.dev && stat.ino === before.ino
    && stat.size === before.size && stat.mode === before.mode
    && stat.mtimeMs === before.mtimeMs && stat.ctimeMs === before.ctimeMs;
  const fd = fs.openSync(location, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    if (!sameFile(fs.fstatSync(fd))) throw new Error('Qualification artifact changed during measurement');
    const hash = crypto.createHash('sha256');
    const buffer = Buffer.alloc(1024 * 1024);
    let length;
    while ((length = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, length));
    if (!sameFile(fs.fstatSync(fd)) || !sameFile(fs.lstatSync(location))) {
      throw new Error('Qualification artifact changed during measurement');
    }
    return measurement([{
      path: '', type: 'file', mode: before.mode & 0o7777, size: before.size, sha256: hash.digest('hex'),
    }]);
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { measureQualificationArtifact, measureQualificationTree };
