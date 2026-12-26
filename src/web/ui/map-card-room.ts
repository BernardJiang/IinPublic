import type { Marker, PositionAnchor } from 'maplibre-gl';

type CardState = { selectionMarker?: Marker | undefined; options: { container: HTMLElement } };

export function clearSelection(state: CardState): void {
  state.selectionMarker?.remove();
  state.selectionMarker = undefined;
  state.options.container.classList.remove('map-card-open');
}

/** One card at a time; the legend gives way to it (main.css). */
export function showSelection(state: CardState, card: Marker): void {
  state.selectionMarker = card;
  state.options.container.classList.add('map-card-open');
}

/** A line's panel stands where the legend and the map credits are: the credits fold to their ⓘ, as on the first pan. */
export function markLinePanel(container: HTMLElement, open: boolean): void {
  container.classList.toggle('map-line-open', open);
  if (open) container.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')?.classList.remove('maplibregl-compact-show');
}

/** Half the width of a card, and room for a finger between it and its point. */
const CARD_HALF_WIDTH = 125;
const POINT_GAP = 16;

/** Which side of a point its card opens to, on a map of this size. */
export function cardAnchor(point: { x: number; y: number }, map: { width: number; height: number }): { anchor: PositionAnchor; shift: number } {
  const above = point.y > map.height / 2;
  const side = point.x < CARD_HALF_WIDTH ? '-left' : point.x > map.width - CARD_HALF_WIDTH ? '-right' : '';
  return { anchor: `${above ? 'bottom' : 'top'}${side}`, shift: above ? -POINT_GAP : POINT_GAP };
}
