/* eslint-env node */
/**
 * A device whose clock is off: `Date` says E2E_CLOCK_OFF_MS more than it should. A phone node loads this
 * with `--require` (phone-path), a browser page and its worker get the same text (wrong-clock.ts).
 */
(() => {
  const off = Number(globalThis.__E2E_CLOCK_OFF_MS__ ?? (typeof process !== 'undefined' && process.env ? process.env.E2E_CLOCK_OFF_MS : 0)) || 0;
  if (!off || globalThis.__e2eClockIsOff) return;
  globalThis.__e2eClockIsOff = true;
  const Real = Date;
  const now = () => Real.now() + off;
  globalThis.Date = new Proxy(Real, {
    construct: (target, args, self) => (args.length ? Reflect.construct(target, args, self) : new Real(now())),
    apply: () => new Real(now()).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  });
})();
