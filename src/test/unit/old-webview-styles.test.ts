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

  it('uses :has() only where the fallback block covers it', () => {
    const uses = lines.filter((line) => line.includes(':has(') && !line.trim().startsWith('/*') && !line.startsWith('@supports not selector(:has'));
    // A new use needs its own rule under `@supports not selector(:has(a))`, or a class set in code.
    expect(uses.map((line) => line.trim())).toEqual([
      '.modal-header:has(.close-button) {',
      '.modal-header:has(.close-button) .modal-title {',
    ]);
  });
});
