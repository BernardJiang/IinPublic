/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Gun 0.2020 schedules a 9 s timeout for each request, resets it on reply (even after
 * detaching the listener), and schedules duplicate cleanup at 9009 ms. gun.off() doesn't
 * cancel these deadlines. Keep them working normally without holding a Jest worker open.
 */
export function gunFixture(Gun: any, options: Record<string, unknown>): any {
  const gun = Gun({ ...options, stats: false });
  const root = gun._;
  const ask = root.ask;
  root.ask = function (this: any, callback: any, payload: any) {
    const existing = callback && this.tag?.[callback['#'] || callback]?.to;
    const result = ask.call(this, callback, payload);
    const listener = typeof callback === 'function' ? this.tag?.[result]?.to : existing;
    listener?.err?.unref?.();
    return result;
  };
  const track = root.dup.track;
  root.dup.track = function (this: any, ...args: unknown[]) {
    const result = track.apply(this, args);
    root.dup.to?.unref?.();
    return result;
  };
  return gun;
}
