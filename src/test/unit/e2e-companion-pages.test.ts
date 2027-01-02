/**
 * Every journey says in its companion page which part of the specification it covers
 * (`covers: SPEC-3.4`), so `npm run coverage:check` can tell what no journey covers (TEST-14).
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

const JOURNEYS = join(__dirname, '../../../tests/e2e');
const SPECIFICATION = join(__dirname, '../../../docs/specs/iinpublic-technical-specifications.md');

const specs = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return specs(path);
  // A throwaway spec of somebody's working copy.
  return entry.name.endsWith('.spec.ts') && !/^(99|zz)-scratch/.test(entry.name) ? [path] : [];
});

describe('the pages beside the journeys', () => {
  it('each names the sections it covers, and they exist', () => {
    const sections = new Set([...readFileSync(SPECIFICATION, 'utf8').matchAll(/^#{2,3}\s+(\d+(?:\.\d+)?)[.\s]/gm)].map((match) => match[1]));
    const files = specs(JOURNEYS);
    expect(files.length).toBeGreaterThan(400);
    const wrong = files.flatMap((file) => {
      const page = file.replace(/\.spec\.ts$/, '.md');
      const named = existsSync(page) ? /^covers:\s*(.+)$/m.exec(readFileSync(page, 'utf8'))?.[1]?.match(/SPEC-\d+(?:\.\d+)?/g) ?? [] : [];
      return named.length && named.every((anchor) => sections.has(anchor.slice('SPEC-'.length))) ? [] : [relative(JOURNEYS, file)];
    });
    expect(wrong).toEqual([]);
  });
});
