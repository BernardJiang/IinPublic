/**
 * Android 7 phones run a WebView as old as Chrome 101 (the FRD-L04, 2026-12-23): it skips `:has()` (105),
 * `dvh` (108) and `color-mix()` (111). Without a fallback my tags stood on the left and dialogs had no
 * height limit there.
 */
import * as fs from 'fs';
import * as path from 'path';

const lines = fs.readFileSync(path.join(__dirname, '../../web/styles/main.css'), 'utf8').split('\n');

describe('styles on an old Android WebView', () => {
  it('gives every dvh size a vh one first', () => {
    const bare = lines.filter((line, index) => /^\s*(max-)?height: \d+dvh;/.test(line)
      && lines[index - 1]!.trim() !== line.replace('dvh', 'vh').replace(/\/\*.*/, '').trim());
    expect(bare).toEqual([]);
  });

  // A line with var() is not skipped but fails later, when the vh line above it is already forgotten: the app had no
  // height on the FRD, and its bars covered what was to be tapped (release test of 1.0.519).
  it('takes the height in a calculation with var() from --viewport-height', () => {
    expect(lines.filter((line) => /\ddvh/.test(line) && line.includes('var('))).toEqual([]);
    expect(lines.filter((line) => line.includes('--viewport-height:')).map((line) => line.trim())).toEqual([
      '--viewport-height: 100vh;',
      '@supports (height: 100dvh) { :root { --viewport-height: 100dvh; } }',
    ]);
  });

  // The same with color-mix(): borders, the ring of a button and the paper under "Create" were missing (UI-46).
  it('names a colour of the palette instead of mixing one', () => {
    expect(lines.filter((line) => line.includes('color-mix('))).toEqual([]);
  });

  it('gives a map no height of its own: its legend and credits have to fit above the tabs (UI-8)', () => {
    const map = lines.indexOf('.chatroom-map {');
    expect(lines.slice(map, lines.indexOf('}', map)).filter((line) => /min-height|[^-]height:/.test(line)).map((line) => line.trim())).toEqual(['min-height: 0;']);
  });

  // Container queries came with 105: without these the editor kept its bars above the FRD's keyboard (merge of 2027-01-01).
  it('repeats each rule of a container query for a WebView without them', () => {
    const blocks = (start: RegExp) => lines.flatMap((line, index) => start.test(line)
      ? [lines.slice(index + 1, lines.indexOf(line.match(/^ */)![0] + '}', index)).map((rule) => rule.trim())] : []);
    const fallback = lines.indexOf('@supports not (container-type: size) {');
    expect(fallback).toBeGreaterThan(0);
    const end = lines.indexOf('}', fallback);
    for (const height of ['320px', '180px']) {
      const [container] = blocks(new RegExp(`^@container talk-editor \\(max-height: ${height}\\)`));
      const at = lines.indexOf(`  @media (max-height: ${height}) {`, fallback);
      expect(at > fallback && at < end).toBe(true);
      expect(lines.slice(at + 1, lines.indexOf('  }', at)).map((rule) => rule.trim())).toEqual(container);
    }
    expect(lines.filter((line) => line.startsWith('@container'))).toHaveLength(2);
  });

  it('uses :has() only where the fallback block covers it', () => {
    const uses = lines.filter((line) => line.includes(':has(') && !line.trim().startsWith('/*') && !line.startsWith('@supports not selector(:has'));
    // A new use needs its own rule under `@supports not selector(:has(a))`, or a class set in code.
    expect(uses.map((line) => line.trim())).toEqual([
      '.modal-header:has(.close-button) {',
      '.modal-header:has(.close-button) .modal-title {',
    ]);
  });
});
