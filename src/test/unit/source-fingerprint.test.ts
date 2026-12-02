/**
 * OPEN-121 follow-on (artifact identity): a phone-path run must not test a dist/ built from other
 * sources. The fingerprint hashes build inputs by content, so a dirty or untracked file changes it
 * while HEAD stays the same; Jest tests under src/test are not build inputs.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { computeSourceFingerprint, checkBuiltArtifacts } = require('../../../scripts/source-fingerprint.cjs') as {
  computeSourceFingerprint: (root: string) => { sourceHash: string; files: number; dirty: boolean | null; commit: string };
  checkBuiltArtifacts: (root: string) => string | null;
};

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-fingerprint-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  fs.mkdirSync(path.join(root, 'src', 'web'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'test'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'web', 'a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(root, 'src', 'test', 'a.test.ts'), 'test("a", () => {});\n');
  fs.writeFileSync(path.join(root, 'package.json'), '{"version":"1.0.0"}\n');
  fs.writeFileSync(path.join(root, '.gitignore'), 'dist/\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  return root;
}

function stamp(root: string, sourceHash: string | undefined): void {
  for (const dir of ['dist/web', 'dist/server/server']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, 'build-id.json'), JSON.stringify({ buildId: 'x', sourceHash }));
  }
}

describe('source fingerprint', () => {
  let root = '';
  beforeEach(() => { root = repo(); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  it('changes with an edit or a new untracked file at the same commit, and reports dirty', () => {
    const clean = computeSourceFingerprint(root);
    expect(clean.dirty).toBe(false);
    fs.writeFileSync(path.join(root, 'src', 'web', 'a.ts'), 'export const a = 2;\n');
    const edited = computeSourceFingerprint(root);
    expect(edited.sourceHash).not.toBe(clean.sourceHash);
    expect(edited.commit).toBe(clean.commit);
    expect(edited.dirty).toBe(true);
    fs.writeFileSync(path.join(root, 'src', 'web', 'b.ts'), 'export const b = 1;\n');
    expect(computeSourceFingerprint(root).sourceHash).not.toBe(edited.sourceHash);
  });

  it('ignores Jest tests and ignored files', () => {
    const before = computeSourceFingerprint(root);
    fs.writeFileSync(path.join(root, 'src', 'test', 'a.test.ts'), 'test("b", () => {});\n');
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'out.js'), 'built');
    const after = computeSourceFingerprint(root);
    expect(after.sourceHash).toBe(before.sourceHash);
    expect(after.dirty).toBe(false);
  });

  it('accepts a build stamped with the current sources and names a stale or unstamped one', () => {
    expect(checkBuiltArtifacts(root)).toMatch(/dist\/web has no build-id\.json/);
    stamp(root, undefined);
    expect(checkBuiltArtifacts(root)).toMatch(/without a source hash/);
    stamp(root, computeSourceFingerprint(root).sourceHash);
    expect(checkBuiltArtifacts(root)).toBeNull();
    fs.writeFileSync(path.join(root, 'src', 'web', 'a.ts'), 'export const a = 3;\n');
    expect(checkBuiltArtifacts(root)).toMatch(/built from other sources.*worktree dirty/);
  });
});
