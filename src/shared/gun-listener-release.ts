/**
 * Gun 0.2020.1241 never lets go of a read's callback (OPEN-125). Measured with WeakRefs and a forced
 * collection, 20 of 20 callbacks stayed alive after each of:
 *
 * - `.on(cb)` then `.off()` on the same chain (single node or `.map()`): `on` stores its listener
 *   in the chain's own `_.any`, and `off` clears the PARENT's `any` (`at.back.any`), never its own;
 * - `.map().once(cb)`: `once` removes its listener only on a chain with a soul, and a map chain has
 *   none, so every one-shot list read added a listener to the parent's shared map chain for good.
 *
 * Each callback kept whatever it closed over: a read's result map and promise, a session, a closed
 * WebRTC connection. An idle phone node grew ~0.11 MB a minute in a five-phone mesh overnight.
 *
 * Installed once per Gun module: `off` also stops and drops the chain's own listeners, and a
 * `once` on a map chain drops its listener after `MAP_ONCE_LISTENER_MS` (callers wait seconds).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export const MAP_ONCE_LISTENER_MS = 30_000;
const INSTALLED = Symbol.for('iinpublic.gunListenerRelease');

export function installGunListenerRelease(Gun: any): void {
  const chain = Gun?.chain;
  if (!chain || chain[INSTALLED]) return;
  chain[INSTALLED] = true;

  const originalOff = chain.off;
  chain.off = function off(this: any, ...args: unknown[]) {
    dropListeners(this?._, null);
    return originalOff.apply(this, args);
  };

  const originalOnce = chain.once;
  chain.once = function once(this: any, ...args: unknown[]) {
    const at = this?._;
    const isMapChain = !!at?.back && at.back.each === this; // `.map()` keeps its chain as `each`
    if (!isMapChain || typeof args[0] !== 'function') return originalOnce.apply(this, args);
    const before = new Set(Object.keys(at.any || {}));
    const result = originalOnce.apply(this, args);
    const added = Object.keys(at.any || {}).filter((id) => !before.has(id));
    if (added.length) {
      const timer = setTimeout(() => dropListeners(at, added), MAP_ONCE_LISTENER_MS);
      (timer as { unref?: () => void }).unref?.();
    }
    return result;
  };
}

/** Stop and remove a chain's listeners (all of them, or the ids given). */
function dropListeners(at: any, ids: string[] | null): void {
  const any = at?.any;
  if (!any || typeof any !== 'object') return;
  for (const id of ids ?? Object.keys(any)) {
    const listener = any[id];
    if (listener) listener.stun = 1;
    delete any[id];
  }
}
