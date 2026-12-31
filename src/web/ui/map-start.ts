/**
 * The map is an extra, never a condition (owner, 2026-12-31: "if map is not available, chatroom list view should be
 * working all the time, it can switch to that view automatically"). People are drawn as soon as some of the map is
 * there; if none comes in time, the caller shows the list.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import { savedMap } from './maplibre-loader';

/** A silent map service must not hold up the people behind it. */
export const MAP_START_LIMIT_MS = 8_000;

/** Calls exactly one of the two, once, unless the map is removed before. */
export function whenMapStarted(map: Pick<MapLibreMap, 'on' | 'once'>, begin: () => void, fail: (error: Error) => void): void {
  const partsBefore = savedMap.tiles;
  let styled = false;
  let decided = false;
  const decide = (usable: boolean): void => {
    if (decided) return;
    decided = true;
    clearTimeout(limit);
    if (usable) begin(); else fail(new Error('The map is not available'));
  };
  const limit = setTimeout(() => decide(styled && savedMap.tiles > partsBefore), MAP_START_LIMIT_MS);
  map.once('style.load', () => { styled = true; });
  // One missing piece does not end a map; a missing style does.
  map.on('error', () => { if (!styled) decide(false); });
  // MapLibre also calls a map loaded when each of its pieces has failed.
  map.once('load', () => decide(savedMap.tiles > partsBefore || !savedMap.missing));
  map.once('remove', () => { decided = true; clearTimeout(limit); });
}

export async function withinStartLimit<T>(work: Promise<T>): Promise<T> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => {
      limit = setTimeout(() => reject(new Error('The map is not available')), MAP_START_LIMIT_MS);
    })]);
  } finally { clearTimeout(limit); }
}
