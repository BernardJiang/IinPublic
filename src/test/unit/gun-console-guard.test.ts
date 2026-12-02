import { installGunConsoleGuard } from '../../server/bootstrap/gun-console-guard';

describe('installGunConsoleGuard', () => {
  function fakeConsole() {
    const lines: unknown[][] = [];
    return { lines, target: { log: (...args: unknown[]) => { lines.push(args); } } };
  }

  it("prints Gun's chain warning as one line without the graph, folded per interval", () => {
    const { lines, target } = fakeConsole();
    let t = 0;
    const restore = installGunConsoleGuard(target, { intervalMs: 10_000, now: () => t });
    const hugeContext = { graph: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`users/sc-${i}`, {}])) };
    const put = { '#': 'users/sc-1', '.': 'languages', ':': { '#': 'users/sc-1/languages' }, '>': undefined };

    // 2026-11-30: 1,981 of these in seconds, each dumping the whole graph, ran the hub out of memory.
    for (let i = 0; i < 1981; i += 1) target.log('chain not yet supported for', put, '...', { put }, hugeContext);
    expect(lines).toEqual([['[gun] chain not yet supported for users/sc-1.languages (put without state)']]);

    t = 10_000;
    target.log('chain not yet supported for', put, '...', { put }, hugeContext);
    expect(lines[1]).toEqual(['[gun] chain not yet supported for users/sc-1.languages (put without state); 1980 more since last']);
    restore();
  });

  it('passes every other log through unchanged and restores console.log', () => {
    const { lines, target } = fakeConsole();
    const original = target.log;
    const restore = installGunConsoleGuard(target);
    target.log('Hello wonderful person!', 1, { a: 1 });
    expect(lines).toEqual([['Hello wonderful person!', 1, { a: 1 }]]);
    restore();
    expect(target.log).toBe(original);
  });
});
