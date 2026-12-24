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

  it('uses :has() only where the fallback block covers it', () => {
    const uses = lines.filter((line) => line.includes(':has(') && !line.trim().startsWith('/*') && !line.startsWith('@supports not selector(:has'));
    // A new use needs its own rule under `@supports not selector(:has(a))`, or a class set in code.
    expect(uses.map((line) => line.trim())).toEqual([
      '.modal-header:has(.close-button) {',
      '.modal-header:has(.close-button) .modal-title {',
      '.talk-type-option:has(input:checked) {',
      '.talk-tag-chip:has(.graph-place-link) { flex-wrap: wrap; }',
    ]);
  });
});
