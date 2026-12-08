import { RadiskFlushPacer, installRadiskFlushPacer } from '../../server/services/radisk-flush-pacer';

describe('RadiskFlushPacer: an embedded node flushes soon unless Radisk is busy', () => {
  it('waits 100 ms while little is written, 1 s while ≥ 4 MB went to disk in the last 2 s, then 100 ms again', () => {
    const pacer = new RadiskFlushPacer();
    expect(pacer.waitMs(0)).toBe(100);
    pacer.flushed(1024 * 1024, 0);
    pacer.flushed(1024 * 1024, 100);
    expect(pacer.waitMs(200)).toBe(100);
    pacer.flushed(1024 * 1024, 300);
    pacer.flushed(1024 * 1024, 400);
    expect(pacer.waitMs(500)).toBe(1_000);
    // The first flushes leave the window; the rate is low again.
    expect(pacer.waitMs(2_050)).toBe(100);
  });

  it('sets the Gun option Radisk reads for each batch, and counts what each file write carries', () => {
    const written: string[] = [];
    const gun = { _: { opt: { until: 1_000, store: { put: (file: string, _data: string, cb: () => void) => { written.push(file); cb(); } } } } };
    const pacer = new RadiskFlushPacer({ busyBytes: 10 });
    expect(installRadiskFlushPacer(gun, pacer)).toBe(true);
    expect(gun._.opt.until).toBe(100);
    gun._.opt.store.put('a', '12345', () => undefined);
    expect(gun._.opt.until).toBe(100);
    gun._.opt.store.put('b', '678901', () => undefined);
    expect(written).toEqual(['a', 'b']);
    expect(gun._.opt.until).toBe(1_000);
    // Installed once only.
    expect(installRadiskFlushPacer(gun, pacer)).toBe(false);
  });
});
