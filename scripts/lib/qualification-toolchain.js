'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/** Resolve exactly the executable we will pass to spawn, then measure its file bytes and mode. */
function measureExecutable(command, cwd = process.cwd()) {
  const hasPath = command.includes('/') || command.includes('\\');
  const extensions = process.platform === 'win32' && !path.extname(command)
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  const directories = hasPath ? [''] : (process.env.PATH || '').split(path.delimiter);
  for (const dir of directories) for (const ext of extensions) {
    const candidate = path.resolve(cwd, dir || '.', `${command}${ext}`);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const real = fs.realpathSync(candidate);
      const stat = fs.statSync(real);
      if (!stat.isFile()) continue;
      const sha256 = crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex');
      return { path: real, measurement: { name: path.basename(real), mode: stat.mode & 0o7777, sha256 } };
    } catch { /* Try the next candidate. */ }
  }
  throw new Error(`Build executable not found: ${command}`);
}

module.exports = { measureExecutable };
