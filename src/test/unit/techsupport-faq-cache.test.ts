/**
 * Unit tests for src/web/services/techsupport-faq-cache.ts (docs/TODO.md K5).
 *
 * No jsdom needed — the module only touches `localStorage`, which src/test/setup.ts already
 * polyfills for the default Node test environment (same as techsupport-faq-bundle.test.ts).
 */
import { readSeedFaqBundle } from '../../web/services/techsupport-faq-cache';
import { buildSeedFaqEntries } from '../../shared/techsupport-faq-seed';
import { TECHSUPPORT_PUB } from '../../shared/techsupport';

beforeEach(() => {
  localStorage.clear();
});

describe('readSeedFaqBundle (docs/TODO.md K5, curated starter FAQ)', () => {
  it('verifies the committed compiled seed bundle, signed by the trusted DM anchor, without touching Gun or localStorage', async () => {
    const seed = await readSeedFaqBundle();
    expect(seed).not.toBeNull();
    expect(seed?.authorPub).toBe(TECHSUPPORT_PUB);
    expect(seed?.entries.length).toBe(buildSeedFaqEntries('irrelevant-for-count').length);
    expect(localStorage.getItem('iinpublic_techsupport_faq_entries_v1')).toBeNull();
  });

  it('memoizes — repeated calls return the same verified value', async () => {
    const first = await readSeedFaqBundle();
    const second = await readSeedFaqBundle();
    expect(second).toBe(first);
  });
});
