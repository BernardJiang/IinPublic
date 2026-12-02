/**
 * Gun prints `console.log("chain not yet supported for", put, '...', msg, cat)` when a put arrives
 * without a state (`'>'` undefined, gun.js `input`). `cat` is the chain context: Node's inspect
 * of it walks the whole in-memory graph, ~9,000 lines per call. On 2026-11-30 a test hub printed
 * it 1,981 times in a few seconds (mass/05 seeding users mass/04 had made on the same hub); into a
 * pipe that output is held in memory until written, and the hub died at its 8 GB heap limit.
 *
 * This keeps the message and drops the dump: one line naming the soul and key, at most one per
 * `intervalMs`, with how many were folded since the last line.
 */
const GUN_CHAIN_WARNING = 'chain not yet supported for';

type ConsoleLike = { log: (...args: unknown[]) => void };

export function installGunConsoleGuard(
  target: ConsoleLike = console,
  options: { intervalMs?: number; now?: () => number } = {},
): () => void {
  const intervalMs = options.intervalMs ?? 10_000;
  const now = options.now ?? Date.now;
  const original = target.log;
  let lastAt = -Infinity;
  let folded = 0;
  const guarded = (...args: unknown[]): void => {
    if (args[0] !== GUN_CHAIN_WARNING) {
      original.apply(target, args);
      return;
    }
    const at = now();
    if (at - lastAt < intervalMs) {
      folded += 1;
      return;
    }
    const put = (args[1] && typeof args[1] === 'object' ? args[1] : {}) as Record<string, unknown>;
    const where = `${String(put['#'] ?? '?')}.${String(put['.'] ?? '?')}`;
    original.call(target, `[gun] ${GUN_CHAIN_WARNING} ${where} (put without state)${folded ? `; ${folded} more since last` : ''}`);
    lastAt = at;
    folded = 0;
  };
  target.log = guarded;
  return () => {
    if (target.log === guarded) target.log = original;
  };
}
