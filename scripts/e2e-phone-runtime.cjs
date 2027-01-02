// Preload (`node --require scripts/e2e-phone-runtime.cjs ...`) that makes desktop Node look like
// the Node runtime inside the Android app (nodejs-mobile, Node 18): there is no global WebCrypto
// (`globalThis.crypto`), only `require('crypto')`. Code that reaches for `crypto.subtle` without
// a fallback works on desktop and in every browser test, then fails on phones — the 2026-10-13
// "can't create a room" bug. The phone-path E2E suite (tests/e2e/phone-path/) starts its
// embedded nodes with this preload so that class of bug fails in CI instead of on a phone.
'use strict';

function hideGlobal(name) {
  try {
    delete globalThis[name];
  } catch {
    // fall through to the defineProperty below
  }
  if (typeof globalThis[name] !== 'undefined') {
    Object.defineProperty(globalThis, name, { value: undefined, configurable: true, writable: true });
  }
}

hideGlobal('crypto');

// A full disk (phone-path/53): while the file E2E_FULL_DISK_WHILE exists, writes are refused, as Android does.
// Deleting a file of 100 KB or more gives its room back.
const fullWhile = process.env.E2E_FULL_DISK_WHILE;
if (fullWhile) {
  const fs = require('fs');
  const rmSync = fs.rmSync;
  let room = 0;
  const isFull = () => {
    if (!fs.existsSync(fullWhile)) { room = 0; return false; }
    return room <= 0;
  };
  fs.rmSync = (file, ...rest) => {
    const size = fs.existsSync(fullWhile) ? fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0 : 0;
    rmSync(file, ...rest);
    if (size >= 100_000) room += size;
  };
  const noSpace = (call) => Object.assign(new Error(`ENOSPC: no space left on device, ${call}`), { code: 'ENOSPC', syscall: call });
  const writes = { openSync: (flags) => /[wa]/.test(String(flags ?? 'r')), writeFileSync: () => true, appendFileSync: () => true };
  for (const [name, applies] of Object.entries(writes)) {
    const real = fs[name];
    fs[name] = (file, second, ...rest) => { if (applies(second) && isFull()) throw noSpace(name); return real(file, second, ...rest); };
  }
  for (const name of ['writeFile', 'appendFile']) {
    const real = fs[name];
    fs[name] = (...args) => (isFull() ? setImmediate(args[args.length - 1], noSpace(name)) : real(...args));
  }
  const statfsSync = fs.statfsSync;
  fs.statfsSync = (...args) => (isFull() ? { ...statfsSync(...args), bavail: 0, bfree: 0 } : statfsSync(...args));
}

if (process.env.E2E_PHONE_RUNTIME_QUIET !== '1') {
  // eslint-disable-next-line no-console
  console.log(`[e2e-phone-runtime] globalThis.crypto hidden (typeof crypto = ${typeof globalThis.crypto})`);
}
