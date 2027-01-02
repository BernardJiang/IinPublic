#!/usr/bin/env node
/**
 * Patches a real, reproducible bug in Gun.js's on-disk radix-tree implementation
 * (node_modules/gun/lib/radix.js, used by Radisk for on-device persistence on embedded/mobile
 * nodes — the production relay never hits this since it runs permanently ephemeral).
 *
 * A tree position can end up holding a raw primitive (observed: a bare HAM timestamp number)
 * instead of an object. Two sites in this file assume every tree node is an object and crash
 * when it isn't:
 *   - Radix()'s write path: `at[''] = val` throws "Cannot create property '' on number '...'".
 *   - Radix.map's read path: `t[_] = ...` throws the same shape (the property name there is a
 *     non-printable control character, invisible in logs, so it also *looks* like an empty
 *     property name even though it's a different site).
 *
 * Reproduced live, 2026-09-04: this corrupts itself from a completely empty on-device store
 * within seconds of a fresh boot under normal write activity, not just from stale/legacy data —
 * confirmed by wiping the relay and all three affected phones simultaneously and watching it
 * recur. A process-level guard (quarantine + restart, src/node-app/embedded-node.ts) could not
 * keep up: the corruption regenerates fast enough to crash-loop indefinitely. Patching the
 * actual defect is the only fix that stops the loop rather than just reacting to it.
 *
 * Runs as an npm `postinstall` hook on the root package so the patch survives `npm
 * install`/`npm ci` there (the VPS, any future `npm ci`), and is also invoked explicitly
 * against every OTHER location that installs its own separate copy of gun:
 *   - platforms/desktop/.prod-deps-staging (scripts/stage-desktop-prod-deps.mjs) — desktop
 *     (Windows/macOS) ships the unbundled dist/server tree and requires('gun') from here at
 *     real runtime, with IINPUBLIC_EMBEDDED_NODE=1 (real on-device radisk persistence) — so
 *     this copy is just as exposed to the corruption as the root copy.
 *   - platforms/mobile/nodejs-project — the Android/iOS embedded Node. Since 2026-09-23
 *     `gun`/`gun/sea` are left OUT of the esbuild bundle (scripts/build-embedded-mobile.js) and
 *     the phone's Node requires them from this copy, so it needs the patch too. The android:*
 *     build scripts in package.json patch it right after its `npm install` (found 2026-11-02:
 *     phones up to 1.0.217 ran this copy unpatched). The same copy is also served to the core
 *     worker (importScripts), which runs Radisk over IndexedDB without yson.
 *
 * Idempotent: safe to run against an already-patched file (checks for the marker comment
 * first). Target defaults to node_modules/gun relative to the repo root; pass a directory as
 * argv[2] to instead resolve node_modules/gun under that directory (used for the desktop
 * staging dir, whose gun copy lives at <dir>/node_modules/gun).
 */
const fs = require('fs');
const path = require('path');

const targetRoot = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(__dirname, '..');
const TARGET = path.join(targetRoot, 'node_modules', 'gun', 'lib', 'radix.js');
const MARKER = 'IinPublic patch (scripts/patch-gun-radix.js)';

function main() {
  if (!fs.existsSync(TARGET)) {
    console.warn(`[patch-gun-radix] ${TARGET} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(TARGET, 'utf8');
  if (source.includes(MARKER)) {
    console.log('[patch-gun-radix] already applied, skipping.');
    return;
  }

  const writePathFind = `\t\t\tif(u === val){ return (u === (tmp = at['']))? at : ((radix.unit = 1) && tmp) } // temporary help??
\t\t\t\tat[''] = val;`;
  const writePathReplace = `\t\t\tif(u === val){ return (u === (tmp = at['']))? at : ((radix.unit = 1) && tmp) } // temporary help??
\t\t\t\t// ${MARKER}: a corrupted tree position can hold a raw primitive (observed: a bare HAM
\t\t\t\t// timestamp number) instead of an object, which throws "Cannot create property '' on
\t\t\t\t// number" on the plain assignment below and crashes the process. Self-heal by promoting
\t\t\t\t// it to a proper object first, preserving the old primitive as its own '' leaf value.
\t\t\t\tif(at && 'object' != typeof at){ at = t[k] = {'': at}; }
\t\t\t\tat[''] = val;`;

  const readPathFind = `\t\t\tif(!t){ return }
\t\t\tif('string' == typeof t){ if(Radix.debug){ throw ['BUG:', radix, cb, opt, pre] } return; }
\t\t\tvar keys = (t[_]||no).sort`;
  const readPathReplace = `\t\t\tif(!t){ return }
\t\t\tif('string' == typeof t){ if(Radix.debug){ throw ['BUG:', radix, cb, opt, pre] } return; }
\t\t\t// ${MARKER}: same corruption as the write-path patch above — a tree position can hold a
\t\t\t// raw primitive instead of an object. \`t[_] = ...\` below throws "Cannot create property
\t\t\t// '<ctrl>' on number" (a non-printable control char, invisible in logs) and crashes the
\t\t\t// process. A primitive here has no children to enumerate, so stop this branch instead.
\t\t\tif('object' != typeof t){ return }
\t\t\tvar keys = (t[_]||no).sort`;

  if (!source.includes(writePathFind)) {
    throw new Error(
      '[patch-gun-radix] write-path anchor text not found in radix.js — gun.js was likely ' +
        'updated and this patch needs to be re-derived against the new source before it can be ' +
        'safely applied. Failing the install rather than silently skipping a known crash fix.',
    );
  }
  if (!source.includes(readPathFind)) {
    throw new Error(
      '[patch-gun-radix] read-path anchor text not found in radix.js — gun.js was likely ' +
        'updated and this patch needs to be re-derived against the new source before it can be ' +
        'safely applied. Failing the install rather than silently skipping a known crash fix.',
    );
  }

  source = source.split(writePathFind).join(writePathReplace);
  source = source.split(readPathFind).join(readPathReplace);
  fs.writeFileSync(TARGET, source);
  console.log('[patch-gun-radix] applied write-path and read-path fixes to', TARGET);
}

/**
 * Root cause of the corruption above (found 2026-11-02): on Node, radisk.js loads Gun's own
 * time-sliced JSON (lib/yson.js) and uses JSON.parseAsync to read every storage file.
 * yson's parser loses its place when it pauses mid-object: e.g. a stored link
 * `{"":{":":{"#":"ev/1"},">":1793…}}` comes back as `{"":{"#":"ev/1",">":1793…}}`, another
 * entry lands under the key `""`, and a state key comes back as `"undefined"`. Radisk then
 * writes the damaged tree back to disk. Gun's merge loop stops at the first entry with no
 * state, so every later field of that node is dropped on each read (a 10,000-entry list read
 * back as 2,539). Measured: 6 of 8,000 entries were damaged by one parse of an ~0.75 MB file.
 * Fix: radisk uses the plain synchronous JSON.parse/stringify (what it already does in browsers,
 * where yson is not loaded). A 1 MB file (opt.chunk) parses in a few milliseconds.
 */
const RADISK_TARGET = path.join(targetRoot, 'node_modules', 'gun', 'lib', 'radisk.js');
const RADISK_MARKER = 'IinPublic patch (scripts/patch-gun-radix.js): sync JSON';

function patchRadiskJson() {
  if (!fs.existsSync(RADISK_TARGET)) {
    console.warn(`[patch-gun-radix] ${RADISK_TARGET} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(RADISK_TARGET, 'utf8');
  if (source.includes(RADISK_MARKER)) {
    console.log('[patch-gun-radix] radisk sync JSON already applied, skipping.');
    return;
  }
  const find = `\t\tvar parse = JSON.parseAsync || function(t,cb,r){ var u; try{ cb(u, JSON.parse(t,r)) }catch(e){ cb(e) } }
\t\tvar json = JSON.stringifyAsync || function(v,cb,r,s){ var u; try{ cb(u, JSON.stringify(v,r,s)) }catch(e){ cb(e) } }`;
  const replace = `\t\t// ${RADISK_MARKER} — yson's JSON.parseAsync corrupts nested objects when it pauses
\t\t// mid-object, and radisk writes the damage back to disk. Always use the synchronous JSON.
\t\tvar parse = function(t,cb,r){ var u; try{ cb(u, JSON.parse(t,r)) }catch(e){ cb(e) } }
\t\tvar json = function(v,cb,r,s){ var u; try{ cb(u, JSON.stringify(v,r,s)) }catch(e){ cb(e) } }`;
  if (!source.includes(find)) {
    throw new Error(
      '[patch-gun-radix] radisk.js JSON anchor text not found — gun.js was likely updated and ' +
        'this patch needs to be re-derived against the new source. Failing the install rather ' +
        'than silently skipping a known data-loss fix.',
    );
  }
  source = source.split(find).join(replace);
  fs.writeFileSync(RADISK_TARGET, source);
  console.log('[patch-gun-radix] applied radisk sync JSON fix to', RADISK_TARGET);
}

main();
patchRadiskJson();

/** Gun's unsupported-chain warning otherwise formats the entire cyclic runtime graph. */
function patchGunChainWarning() {
  const target = path.join(targetRoot, 'node_modules', 'gun', 'gun.js');
  const marker = 'IinPublic bounded unsupported-chain warning';
  if (!fs.existsSync(target)) {
    console.warn(`[patch-gun-radix] ${target} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(target, 'utf8');
  if (source.includes(marker)) return;
  const find = 'console.log("chain not yet supported for", tmp, \'...\', msg, cat);';
  const replacement = '/* ' + marker + ' */ if(!Gun._iinpublicChainWarning){ Gun._iinpublicChainWarning = true; console.warn("Gun ignored an unsupported chain update"); }';
  if (!source.includes(find)) {
    throw new Error('[patch-gun-radix] Gun unsupported-chain warning anchor not found; review the installed Gun version.');
  }
  source = source.replace(find, replacement);
  fs.writeFileSync(target, source);
  console.log('[patch-gun-radix] bounded Gun unsupported-chain warning in', target);
}

patchGunChainWarning();

/** Let exact-soul storage readers opt out of waiting for an unrelated Gun write batch. */
function patchGunOnceHatch() {
  const target = path.join(targetRoot, 'node_modules', 'gun', 'gun.js');
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): forward the once hatch option';
  if (!fs.existsSync(target)) {
    console.warn(`[patch-gun-radix] ${target} not found — gun not installed yet? skipping.`);
    return;
  }
  const source = fs.readFileSync(target, 'utf8');
  if (source.includes(marker)) return;
  const find = "\t\t\t}, {on: 1});\n\t\t\treturn gun;\n\t\t}\n\t\tfunction none(gun,opt,chain){";
  if (source.split(find).length !== 2) {
    throw new Error('[patch-gun-radix] Gun once hatch anchor not found once; review the installed Gun version.');
  }
  fs.writeFileSync(target, source.replace(find, () => find.replace('{on: 1});', `{on: 1, hatch: opt.hatch}); // ${marker}`)));
  console.log('[patch-gun-radix] forwarded the Gun once hatch option in', target);
}

patchGunOnceHatch();

/**
 * Radisk keeps the names of its files in one directory file (`%1C`), rewritten for every new file.
 * Gun's disk store (rfs.js) writes a temporary file and renames it, with nothing keeping two writes
 * of the same file in order: when several files are made at almost the same time, an older directory
 * can be renamed into place last. Until the next new file, a restart then no longer finds the files
 * it leaves out: their records read as absent although they are on disk (2026-12-22: 5 of 6 trial
 * runs left out 2-4 of 15 files). Fix: one write per file at a time, the newest content last.
 */
function patchRfsWriteOrder() {
  const target = path.join(targetRoot, 'node_modules', 'gun', 'lib', 'rfs.js');
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): one write per file at a time';
  if (!fs.existsSync(target)) {
    console.warn(`[patch-gun-radix] ${target} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(target, 'utf8');
  if (source.includes(marker)) return;
  const find = '\tstore.get = function(file, cb){ var tmp; // this took 3s+?';
  const replacement = `\t// ${marker}. A write made meanwhile waits;
\t// of several waiting ones only the newest content is written, and all are answered then.
\tvar write = store.put, busy = {};
\tstore.put = function(file, data, cb){ var b = busy[file];
\t\tif(b){
\t\t\tb.data = data; (b.cbs || (b.cbs = [])).push(cb);
\t\t\tputs[file] = {id: 'waiting', data: data}; // reads see the newest content
\t\t\treturn;
\t\t}
\t\tbusy[file] = b = {};
\t\twrite(file, data, function(err, ok){
\t\t\tdelete busy[file];
\t\t\tif(b.cbs){ store.put(file, b.data, function(err, ok){ b.cbs.forEach(function(cb){ cb(err, ok) }) }) }
\t\t\tcb(err, ok);
\t\t});
\t};
${find}`;
  if (!source.includes(find)) {
    throw new Error('[patch-gun-radix] rfs.js anchor not found; review the installed Gun version.');
  }
  source = source.replace(find, () => replacement);
  fs.writeFileSync(target, source);
  console.log('[patch-gun-radix] ordered disk writes in', target);
}

/**
 * With `opt.sync` (the embedded node, radisk-write-journal.ts) a file's content is on the disk before it
 * is renamed into place and reported stored. Without it a power cut could leave the new name with
 * nothing in it, and the journal that still had the records was already gone. Node 21 and newer.
 */
function patchRfsSync() {
  const target = path.join(targetRoot, 'node_modules', 'gun', 'lib', 'rfs.js');
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): on the disk before the rename';
  if (!fs.existsSync(target)) {
    console.warn(`[patch-gun-radix] ${target} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(target, 'utf8');
  if (source.includes(marker)) return;
  const find = '\t\tfs.writeFile(tmp, data, function(err, ok){';
  if (!source.includes(find)) {
    throw new Error('[patch-gun-radix] rfs.js write anchor not found; review the installed Gun version.');
  }
  source = source.replace(find, () => `\t\tfs.writeFile(tmp, data, {flush: !!opt.sync}, function(err, ok){ // ${marker}`);
  fs.writeFileSync(target, source);
  console.log('[patch-gun-radix] files forced to disk with opt.sync in', target);
}

/**
 * Forced writes go one at a time. A Radisk flush rewrites dozens of files at once, and each forced
 * write holds one of Node's four file threads until the disk has it: every read and the write journal
 * waited behind them (reads 111 ms instead of 0.1 ms in a burst of 40; with 1,300 Talks arriving on the
 * M10 "storage did not answer" 49 times, 2026-12-24). Nobody waits for these writes, the journal has
 * already confirmed the records. A file written again before its turn is written once, with the newest
 * content.
 */
function patchRfsOneForcedWrite() {
  const target = path.join(targetRoot, 'node_modules', 'gun', 'lib', 'rfs.js');
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): one forced write at a time';
  if (!fs.existsSync(target)) {
    console.warn(`[patch-gun-radix] ${target} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(target, 'utf8');
  if (source.includes(marker)) return;
  // What patchRfsWriteOrder put there.
  const find = `\t\tbusy[file] = b = {};
\t\twrite(file, data, function(err, ok){
\t\t\tdelete busy[file];
\t\t\tif(b.cbs){ store.put(file, b.data, function(err, ok){ b.cbs.forEach(function(cb){ cb(err, ok) }) }) }
\t\t\tcb(err, ok);
\t\t});
\t};`;
  if (!source.includes(find)) {
    throw new Error('[patch-gun-radix] rfs.js ordered write not found; review patchRfsWriteOrder.');
  }
  source = source.replace(find, () => `\t\tbusy[file] = b = {};
\t\tvar go = function(done){ var cbs = [cb];
\t\t\tif(b.cbs){ data = b.data; cbs = cbs.concat(b.cbs); b.cbs = null } // newer content came before its turn
\t\t\twrite(file, data, function(err, ok){ var more = b.cbs;
\t\t\t\tdelete busy[file];
\t\t\t\tif(more){ store.put(file, b.data, function(err, ok){ more.forEach(function(cb){ cb(err, ok) }) }) }
\t\t\t\tdone();
\t\t\t\tcbs.forEach(function(cb){ cb(err, ok) });
\t\t\t});
\t\t};
\t\tif(!opt.sync){ go(function(){}); return }
\t\tputs[file] = {id: 'waiting', data: data};
\t\tline.push(go); turn();
\t};
\t// ${marker}: reads and the journal keep the other file threads.
\tvar line = [], forcing = false;
\tfunction turn(){ var go;
\t\tif(forcing || !(go = line.shift())){ return }
\t\tforcing = true;
\t\tgo(function(){ forcing = false; turn() });
\t}`);
  fs.writeFileSync(target, source);
  console.log('[patch-gun-radix] one forced write at a time in', target);
}

/**
 * A write that fails takes its half-written copy with it. On a full phone each new try left another one
 * (up to ~1 MB) until the node's next start, and took the room that small writes still had (BUG-66).
 */
function patchRfsNoLeftovers() {
  const target = path.join(targetRoot, 'node_modules', 'gun', 'lib', 'rfs.js');
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): a failed write leaves nothing behind';
  if (!fs.existsSync(target)) {
    console.warn(`[patch-gun-radix] ${target} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(target, 'utf8');
  if (source.includes(marker)) return;
  const written = `\t\t\tif(err){
\t\t\t\tif(random === (puts[file]||'').id){ delete puts[file] }
\t\t\t\treturn cb(err);`;
  const moved = `\t\t\tmove(tmp, opt.file+'/'+file, function(err, ok){
`;
  for (const find of [written, moved]) {
    if (source.split(find).length !== 2) throw new Error('[patch-gun-radix] rfs.js failure anchor not found; review the installed Gun version.');
  }
  source = source
    .replace(written, () => written.replace('return cb(err);', `fs.unlink(tmp, function(){}); // ${marker}\n\t\t\t\treturn cb(err);`))
    .replace(moved, () => `${moved}\t\t\t\tif(err){ fs.unlink(tmp, function(){}) }\n`);
  fs.writeFileSync(target, source);
  console.log('[patch-gun-radix] failed writes leave nothing behind in', target);
}

/**
 * The other half: a device whose directory already leaves files out (see above, or killed between a
 * new file and its directory) finds them again. At start the files on disk are compared with the
 * directory, and those it does not name are added. A name marked bad (0) stays out. Records written
 * meanwhile into the neighbouring file are moved to the right one by Radisk's own check.
 */
function patchRadiskDirectory() {
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): files the directory left out';
  if (!fs.existsSync(RADISK_TARGET)) {
    console.warn(`[patch-gun-radix] ${RADISK_TARGET} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(RADISK_TARGET, 'utf8');
  if (source.includes(marker)) return;
  const find = '\t\t\t\tif(disk){ drain(disk); return }\n\t\t\t\tdir = dir || disk || Radix();';
  const replacement = `\t\t\t\tif(disk){ // ${marker}
\t\t\t\t\tvar found = 0;
\t\t\t\t\ttry{ opt.store.list && opt.store.list(function(name){ var has;
\t\t\t\t\t\tif(!name){ return }
\t\t\t\t\t\ttry{ name = decodeURIComponent(name) }catch(e){ return }
\t\t\t\t\t\tif(name === f){ return }
\t\t\t\t\t\thas = disk(name);
\t\t\t\t\t\tif(u !== has && 'object' != typeof has){ return } // named already
\t\t\t\t\t\tdisk(name, 1); found++;
\t\t\t\t\t}) }catch(e){ console.warn('[radisk] could not list the files on disk', e) }
\t\t\t\t\tdrain(disk);
\t\t\t\t\tif(found){
\t\t\t\t\t\tconsole.warn('[radisk] ' + found + ' files were missing from the directory: added');
\t\t\t\t\t\tr.write(f, dir, function(){}, true);
\t\t\t\t\t}
\t\t\t\t\treturn;
\t\t\t\t}
\t\t\t\tdir = dir || disk || Radix();`;
  if (!source.includes(find)) {
    throw new Error('[patch-gun-radix] radisk.js directory anchor not found; review the installed Gun version.');
  }
  source = source.replace(find, () => replacement);
  fs.writeFileSync(RADISK_TARGET, source);
  console.log('[patch-gun-radix] directory repair in', RADISK_TARGET);
}

/**
 * Radisk lost records it had confirmed as saved (2026-12-22: 41-108 of 1,500 on a slow disk; on two
 * slow phones a few of 1,300 received Talks). Its open files (`r.disk`) are plain objects shared by
 * saves that are still running, with nothing telling an old copy from the current one:
 *   - a finished write dropped whatever copy was open under that name, also a newer one made by a
 *     split, with records in it that were not written yet;
 *   - a read that began before a write and ended after it brought the old content back as the open
 *     copy, and the next save wrote that to disk (Gun's own source asks: "What if memory disk gets
 *     filled with updates, and we get an old one back?");
 *   - a save that waited for its file while that file was split went into the wrong half, and the
 *     later move to the right one could put an older value over a newer one;
 *   - the first write of a new file waits for the directory, a second one did not: the older landed last;
 *   - a new file whose name begins a longer one was never put in the directory;
 *   - two saves of one record that waited for its file could end in the wrong order;
 *   - a split wrote both halves at once: killed in between, the half that moved could be gone.
 * Fix: `r.gen` counts the contents of each file; a copy that is not the current one is read again.
 * A write drops only its own copy, a save looks up its file again after a split, an older
 * value never replaces a newer one, and the shortened file is written after the new one is on disk.
 */
function patchRadiskLostWrites() {
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): no lost writes';
  if (!fs.existsSync(RADISK_TARGET)) {
    console.warn(`[patch-gun-radix] ${RADISK_TARGET} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(RADISK_TARGET, 'utf8');
  if (source.includes(marker)) return;
  const edits = [
    // Which content of a file is the current one.
    [`\t\tr.save = function(key, data, cb, tag, DBG){
\t\t\tvar s = {key: key}, tags, f, d, q;
\t\t\ts.find = function(file){ var tmp;
`, `\t\t// ${marker}. gen: counts the contents of each file; files: how many
\t\t// files were added; hold: shortened files that wait for the file with their other half.
\t\tr.gen = {}; r.files = 0; r.hold = {};
\t\tr.stale = function(file, disk, op){
\t\t\tvar gen = r.gen[file];
\t\t\tif(!gen || r.disk[file] || (disk && disk.gen === gen)){ return false }
\t\t\treturn (op.again = (op.again || 0) + 1) < 9; // a file that cannot be written must not loop
\t\t}
\t\tr.save = function(key, data, cb, tag, DBG, moved){
\t\t\tvar s = {key: key}, tags, f, d, q;
\t\t\ts.find = function(file){ var tmp;
\t\t\t\ts.files = r.files;
`],
    [`\t\t\t\tvar file = s.file = (disk||'').file || s.file, tmp;
\t\t\t\tif(!disk && file !== opt.code.from){ // corrupt file?
\t\t\t\t\tr.find.bad(file); // remove from dir list
\t\t\t\t\tr.save(key, data, cb, tag); // try again
`, `\t\t\t\tvar file = s.file = (disk||'').file || s.file, tmp;
\t\t\t\tif(s.files !== r.files || r.stale(file, disk, s)){ r.find(key, s.find); return }
\t\t\t\tif(!disk && file !== opt.code.from){ // corrupt file?
\t\t\t\t\tr.find.bad(file); // remove from dir list
\t\t\t\t\tr.save(key, data, cb, tag, u, moved); // try again
`],
    [`\t\t\t\t(s.disk = disk)(key, data);
`, `\t\t\t\ts.disk = disk; tmp = (disk(key)||'')['>']; // never an older value over a newer one: waiting saves may end in any order
\t\t\t\tif(moved && tmp >= data['>']){ cb(u, -1); return }
\t\t\t\tif(!(tmp > (data||'')['>'])){ disk(key, data) }
`],
    // Writing.
    [`\t\t\t\tr.disk[file = rad.file || f.file || file] = rad;
`, `\t\t\t\tr.disk[file = rad.file || f.file || file] = rad;
\t\t\t\trad.gen = r.gen[file] = (r.gen[file] || 0) + 1;
`],
    [`\t\t\t\t\topt.store.put(ename(file), text, function safe(err, ok){
`, `\t\t\t\t\tif(r.gen[file] !== rad.gen || rad.raw !== text){ // written again while the directory was: only the newest counts
\t\t\t\t\t\tvar newest = (r.disk[file]||'').raw;
\t\t\t\t\t\tif(!newest){ safe(u, 1); return }
\t\t\t\t\t\ttext = newest;
\t\t\t\t\t}
\t\t\t\t\tvar put = function(cb){ opt.store.put(ename(file), text, cb) }, hold = r.hold[file];
\t\t\t\t\tif(hold){ hold.put = put; hold.cbs.push(safe); return }
\t\t\t\t\tput(safe);
\t\t\t\t\tfunction safe(err, ok){
`],
    [`\t\t\t\t\t\tif(!rad.Q){ delete r.disk[file] } // VERY IMPORTANT! Clean up memory, but not if there is already queued writes on it!
\t\t\t\t\t});
`, `\t\t\t\t\t\tif(!rad.Q && r.disk[file] === rad){ delete r.disk[file] } // VERY IMPORTANT! Clean up memory, but not if there is already queued writes on it!
\t\t\t\t\t}
`],
    [`\t\t\t\tr.write(f.end, f.sub, f.both, o);
`, `\t\t\t\tvar name = rad.file, hold = r.hold[name] || (r.hold[name] = {wait: 0, cbs: []});
\t\t\t\thold.wait++;
\t\t\t\tr.write(f.end, f.sub, function(err, ok){
\t\t\t\t\tif(!--hold.wait){
\t\t\t\t\t\tdelete r.hold[name];
\t\t\t\t\t\thold.put && hold.put(function(err, ok){ for(var i = 0; i < hold.cbs.length; i++){ hold.cbs[i](err, ok) } });
\t\t\t\t\t}
\t\t\t\t\tf.both(err, ok);
\t\t\t\t}, o);
`],
    // Reading.
    [`\t\t\t\t\t//console.log(4, process.memoryUsage().heapUsed);
\t\t\t\t\tg.get(err, disk, info);
`, `\t\t\t\t\t//console.log(4, process.memoryUsage().heapUsed);
\t\t\t\t\tvar name = (info||'').file || (disk||'').file || g.file;
\t\t\t\t\tif(!err && r.stale(name, disk, g)){ r.parse(name, g.check); return }
\t\t\t\t\tg.get(err, disk, info);
`],
    [`\t\t\t\t\t\t\t\tif(err){ r.save(key, val, ack); return } // ad infinitum???
`, `\t\t\t\t\t\t\t\tif(err){ r.save(key, val, ack, u, u, true); return } // ad infinitum???
`],
    [`"MISLOCATED DATA CORRECTED", id, ename(key), ename(info.file), ename(file));
\t\t\t\t\t\t\t});
`, `"MISLOCATED DATA CORRECTED", id, ename(key), ename(info.file), ename(file));
\t\t\t\t\t\t\t}, u, u, true);
`],
    [`\t\t\t\t(p.disk = Radix()).file = file;
`, `\t\t\t\t(p.disk = Radix()).file = file;
\t\t\t\tp.disk.gen = r.gen[file];
`],
    [`\t\t\t\tif(has || file === f){ cb(u, 1); return }
\t\t\t\tdir(file, 1);
\t\t\t\tcb.found = (cb.found || 0) + 1;
`, `\t\t\t\tif((has && 'object' != typeof has && 'function' != typeof has) || file === f){ cb(u, 1); return } // not: a longer name starts with it
\t\t\t\tdir(file, 1);
\t\t\t\tr.files++;
\t\t\t\tcb.found = (cb.found || 0) + 1;
`],
  ];
  for (const [find, replacement] of edits) {
    if (source.split(find).length !== 2) {
      throw new Error(`[patch-gun-radix] radisk.js lost-writes anchor not found once: ${find.trim().slice(0, 80)}; review the installed Gun version.`);
    }
    source = source.replace(find, () => replacement);
  }
  fs.writeFileSync(RADISK_TARGET, source);
  console.log('[patch-gun-radix] no lost writes in', RADISK_TARGET);
}

/**
 * A file that outgrows its size gives its last half to a new file; one that is far too big does so several times:
 * `!` gives [h…), then [c…h). A record is looked for in the last file whose name is not above it, so once `c` is on
 * disk nothing from `c` on is looked for in `!` any more. `c` could be written before `h`: an app killed in between
 * did not find the confirmed records from `h` on after its restart (1 run in 250 of the simulation in
 * src/test/unit/gun-radisk-lost-writes.test.ts, 2026-12-28). A new half now waits for the half given away before it.
 */
function patchRadiskSplitOrder() {
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): halves in order';
  if (!fs.existsSync(RADISK_TARGET)) return;
  let source = fs.readFileSync(RADISK_TARGET, 'utf8');
  if (source.includes(marker)) return;
  const find = `\t\t\t\thold.wait++;
\t\t\t\tr.write(f.end, f.sub, function(err, ok){
\t\t\t\t\tif(!--hold.wait){
\t\t\t\t\t\tdelete r.hold[name];
\t\t\t\t\t\thold.put && hold.put(function(err, ok){ for(var i = 0; i < hold.cbs.length; i++){ hold.cbs[i](err, ok) } });
\t\t\t\t\t}
\t\t\t\t\tf.both(err, ok);
`;
  if (source.split(find).length !== 2) {
    throw new Error('[patch-gun-radix] radisk.js split anchor not found once; review the installed Gun version.');
  }
  source = source.replace(find, () => `\t\t\t\thold.wait++;
\t\t\t\t// ${marker}: this half waits for the one given away before it.
\t\t\t\tvar before = hold.half, half = hold.half = {after: []}, free = function(name, hold){
\t\t\t\t\tif(--hold.wait){ return }
\t\t\t\t\tdelete r.hold[name];
\t\t\t\t\thold.put && hold.put(function(err, ok){ for(var i = 0; i < hold.cbs.length; i++){ hold.cbs[i](err, ok) } });
\t\t\t\t};
\t\t\t\tif(before && !before.done){
\t\t\t\t\tvar end = f.end, mine = r.hold[end] || (r.hold[end] = {wait: 0, cbs: []});
\t\t\t\t\tmine.wait++; mine.half = before; // what this half gives away itself waits as well
\t\t\t\t\tbefore.after.push(function(){ free(end, mine) });
\t\t\t\t}
\t\t\t\tr.write(f.end, f.sub, function(err, ok){
\t\t\t\t\thalf.done = true;
\t\t\t\t\tfor(var i = 0; i < half.after.length; i++){ half.after[i]() }
\t\t\t\t\tfree(name, hold);
\t\t\t\t\tf.both(err, ok);
`);
  fs.writeFileSync(RADISK_TARGET, source);
  console.log('[patch-gun-radix] storage halves in order in', RADISK_TARGET);
}

/**
 * Gun throws away a storage answer it no longer waits for (`opt.lack`, 9 s), yet the store has already
 * marked the record as read, so it is never asked for again: what was written meanwhile passes for the
 * whole record. src/core/gun-storage-reads.ts noticed, and the record stayed unreadable until the app
 * was restarted (five received Talks on a busy tablet, 2026-12-24). The store now tells it about every
 * answer, and Gun merges a late one to a read of this app's own (`miss`: as it does one in time).
 */
function patchStoreAnswered() {
  const target = path.join(targetRoot, 'node_modules', 'gun', 'lib', 'store.js');
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): storage answered';
  if (!fs.existsSync(target)) {
    console.warn(`[patch-gun-radix] ${target} not found — gun not installed yet? skipping.`);
    return;
  }
  const source = fs.readFileSync(target, 'utf8');
  if (source.includes(marker)) return;
  const find = "            root.on('in', {'@': id, put: graph, '%': info.more? 1 : u, err: err? err : u, _: faith, DBG: DBG});";
  if (source.split(find).length !== 2) {
    throw new Error('[patch-gun-radix] store.js answer anchor not found once; review the installed Gun version.');
  }
  fs.writeFileSync(target, source.replace(find, () => `            if(opt.storageAnswered && opt.storageAnswered(id, graph, info.more, err)){ faith.miss = 1 } // ${marker}\n${find}`));
  console.log('[patch-gun-radix] storage answers announced in', target);
}

/**
 * Which file holds a record: Radisk walked the directory tree for every read, every save and every
 * record of a file it had just read. With 14 files that was a fifth of a slow phone's node while it
 * received 1,300 Talks (M10, 2026-12-24). The names are now kept in order and searched by halves.
 * Same answer: the last name that is not after the record's; for no name at all, the last file. An
 * error in the caller's own code is reported as before, but no longer sends it to the first file too.
 */
function patchRadiskFind() {
  const marker = 'IinPublic patch (scripts/patch-gun-radix.js): file names in order';
  if (!fs.existsSync(RADISK_TARGET)) {
    console.warn(`[patch-gun-radix] ${RADISK_TARGET} not found — gun not installed yet? skipping.`);
    return;
  }
  let source = fs.readFileSync(RADISK_TARGET, 'utf8');
  if (source.includes(marker)) return;
  const edits = [
    [`\t\t\t\tRadix.map(r.list = dir, function(val, key){
\t\t\t\t\tif(!val){ return }
\t\t\t\t\treturn cb(key) || true;
\t\t\t\t}, {reverse: 1, end: key}) || cb(opt.code.from);
`, `\t\t\t\t// ${marker}, until one is added or removed.
\t\t\t\tif(!names){ names = []; Radix.map(r.list = dir, function(val, name){ if(val){ names.push(name) } }); names.sort() }
\t\t\t\tvar low = 0, high = names.length, mid;
\t\t\t\twhile(key && low < high){ if(names[mid = (low + high) >> 1] <= key){ low = mid + 1 } else { high = mid } }
\t\t\t\ttry{ cb(names[(key? low : high) - 1] || opt.code.from) }catch(e){ console.error(e) }
`],
    [`\t\t\tvar dir, f = String.fromCharCode(28), Q;
`, `\t\t\tvar dir, f = String.fromCharCode(28), Q, names;
`],
    [`\t\t\t\tdir(file, 1);
\t\t\t\tr.files++;
`, `\t\t\t\tdir(file, 1); names = u;
\t\t\t\tr.files++;
`],
    [`\t\t\t\tdir(file, 0);
`, `\t\t\t\tdir(file, 0); names = u;
`],
    [`\t\t\t\tdir = dir || rad;
`, `\t\t\t\tdir = dir || rad; names = u;
`],
  ];
  for (const [find, replacement] of edits) {
    if (source.split(find).length !== 2) {
      throw new Error(`[patch-gun-radix] radisk.js file lookup anchor not found once: ${find.trim().slice(0, 80)}; review the installed Gun version.`);
    }
    source = source.replace(find, () => replacement);
  }
  fs.writeFileSync(RADISK_TARGET, source);
  console.log('[patch-gun-radix] file names in order in', RADISK_TARGET);
}

patchStoreAnswered();
patchRfsWriteOrder();
patchRfsSync();
patchRfsOneForcedWrite();
patchRfsNoLeftovers();
patchRadiskDirectory();
patchRadiskLostWrites();
patchRadiskSplitOrder();
patchRadiskFind();
