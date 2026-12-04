import fs from 'fs';
import path from 'path';

const sourceFiles = (root: string): string[] => fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
  const target = path.join(root, entry.name);
  if (entry.isDirectory()) return sourceFiles(target);
  return entry.isFile() && entry.name.endsWith('.ts') ? [target] : [];
});

describe('architecture boundaries', () => {
  it('keeps portable core and shared policy independent of web adapters', () => {
    const roots = ['src/core', 'src/shared'].map((entry) => path.resolve(process.cwd(), entry));
    const offenders = roots.flatMap(sourceFiles).filter((file) => {
      const source = fs.readFileSync(file, 'utf8');
      return /from\s+['"][^'"]*\bweb\//.test(source);
    });
    expect(offenders).toEqual([]);
  });

  it('keeps extracted runtimes independent of the application coordinator', () => {
    const runtimes = [
      'src/web/app/app-lifecycle-runtime.ts',
      'src/web/app/device-graph-runtime.ts',
      'src/web/app/durable-recovery-runtime.ts',
      'src/web/app/startup-session-runtime.ts',
      'src/web/app/tech-support-runtime.ts',
      'src/web/services/nearby-connectivity-runtime.ts',
      'src/web/services/talk-transport-runtime.ts',
    ];
    for (const runtime of runtimes) {
      const source = fs.readFileSync(path.resolve(process.cwd(), runtime), 'utf8');
      expect(source).not.toMatch(/from\s+['"][^'"]*\/app(?:\.ts)?['"]/);
    }
  });

  it('ratchets explicit any contracts in the composition root', () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), 'src/web/app/app.ts'), 'utf8');
    const explicitAny = source.match(/\bas any\b|:\s*any\b|<any>/g) ?? [];
    expect(explicitAny.length).toBeLessThanOrEqual(106);
  });
});
