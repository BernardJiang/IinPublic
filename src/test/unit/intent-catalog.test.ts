import { INTENT_CATALOG_VERSION, INTENT_DOMAINS, parseIntentSelection } from '../../shared/intent-catalog';

it('provides the twenty distinct bilingual starter domains with locale-independent ids', () => {
  expect(INTENT_DOMAINS).toHaveLength(20);
  expect(new Set(INTENT_DOMAINS.map(({ id }) => id)).size).toBe(20);
  for (const entry of INTENT_DOMAINS) {
    expect(entry.id).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(entry.en.trim()).toBeTruthy();
    expect(entry.zh.trim()).toBeTruthy();
  }
});

it('round-trips versioned intent selections and rejects malformed or unsupported data', () => {
  const selection = { version: INTENT_CATALOG_VERSION, intent: 'buy', domainTag: 'coffee_tea', scope: 'nearby' };
  expect(parseIntentSelection(JSON.parse(JSON.stringify(selection)))).toEqual(selection);
  expect(parseIntentSelection({ version: 1, intent: 'sell', domainTag: 'furniture' })).toEqual({ version: 1, intent: 'sell', domainTag: 'furniture' });
  for (const value of [null, [], {}, { ...selection, version: 2 }, { ...selection, intent: 'BUY' },
    { ...selection, domainTag: 'unknown' }, { ...selection, scope: 'world' }, { ...selection, extra: true }]) {
    expect(parseIntentSelection(value)).toBeNull();
  }
});
