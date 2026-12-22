/**
 * Keeps the map's work out of the way of the rest of the app (slow phones, 2026-12-21: on the
 * PRITOM M10 "create Talk" answered after 1.6 s on average because a map nobody could see was
 * still compiling shaders and drawing).
 */

/** The container has a box: not under `hidden` / `display: none`, not removed. */
export function hasLayoutBox(element: HTMLElement): boolean {
  return element.isConnected && element.getClientRects().length > 0;
}

/**
 * Draw no frame while the container has no box; draw again once it has one. MapLibre keeps
 * rendering a hidden map (its own `triggerRepaint` loop) until every tile, label and fade is done.
 * `onHidden` runs each time the container loses its box.
 * Every frame goes through `_render`; tiles are also requested there, so this stops new loads too.
 */
export function pauseMapWhileHidden(
  map: { triggerRepaint(): void }, container: HTMLElement, onHidden?: () => void,
): () => void {
  const target = map as unknown as { _render?: (time: number) => unknown };
  const render = target._render;
  if (typeof render !== 'function' || typeof ResizeObserver === 'undefined') return () => undefined;
  let skipped = false;
  target._render = function pausable(this: unknown, time: number) {
    if (hasLayoutBox(container)) return render.call(map, time);
    skipped = true;
    return map;
  };
  // Hidden → shown always changes the container's size from nothing to something.
  const observer = new ResizeObserver(() => {
    if (!hasLayoutBox(container)) { onHidden?.(); return; }
    if (!skipped) return;
    skipped = false;
    map.triggerRepaint();
  });
  observer.observe(container);
  return () => observer.disconnect();
}
