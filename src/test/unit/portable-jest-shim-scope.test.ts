/**
 * The phone test bundle supplies `global` and `setImmediate` for test files
 * (src/test/support/portable-jest/process-shim.ts). A phone's WebView has neither, so app code that
 * used them would pass the phone test run and fail on the phone. Keep them out of app code.
 */
import fs from 'fs';
import path from 'path';

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : sourceFiles(full);
    return /\.ts$/.test(entry.name) && !/\.d\.ts$/.test(entry.name) ? [full] : [];
  });
}

describe('names only the phone test bundle provides', () => {
  it('are not used by app code that runs in the WebView', () => {
    const root = path.join(__dirname, '..', '..');
    const offenders = ['core', 'shared', 'web'].flatMap((dir) => sourceFiles(path.join(root, dir)))
      .filter((file) => {
        const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
        return /\bsetImmediate\b/.test(code) || /(^|[^.\w$])global\s*[.[]/m.test(code);
      })
      .map((file) => path.relative(root, file));
    expect(offenders).toEqual([]);
  });
});
