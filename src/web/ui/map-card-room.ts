import type { Marker } from 'maplibre-gl';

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
