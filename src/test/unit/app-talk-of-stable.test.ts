import { appTalkOf } from '../../core/device-graph/sync/graph-host';

/**
 * The same graph Talk read twice is the same app body. A Talk whose first version this device
 * never held reads createdAt 0; it used to get the time of reading, so every Me-tab history read
 * looked changed and the list redrew in a loop (stage3/82, 2026-12-17).
 */
describe('appTalkOf is stable across reads', () => {
  const base = { id: 'ev1', versionId: 'v2', title: 'Pizza', updatedAt: 1_797_000_000_000 };

  it('gives the same body for a Talk with no known first version, read at different times', () => {
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1_800_000_000_000);
    const first = appTalkOf({ ...base, createdAt: 0 });
    now.mockReturnValue(1_800_000_005_000);
    const second = appTalkOf({ ...base, createdAt: 0 });
    now.mockRestore();
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first.createdAt).toBe(new Date(base.updatedAt).toISOString());
  });

  it('keeps a known first-version time', () => {
    expect(appTalkOf({ ...base, createdAt: 1_796_000_000_000 }).createdAt).toBe(new Date(1_796_000_000_000).toISOString());
  });

  it('leaves createdAt out when no time is known at all', () => {
    expect(appTalkOf({ id: 'ev1', versionId: 'v1', title: 'x', createdAt: 0, updatedAt: 0 })).not.toHaveProperty('createdAt');
  });
});
