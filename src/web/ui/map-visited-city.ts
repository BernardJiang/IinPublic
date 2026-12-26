import { showTransientMapHint } from './transient-map-hint';

export const VISITED_ICON = '👣';

/**
 * Marks on the cities in which someone once appeared. They stand for nobody in particular: a tap only
 * brings the legend, which says what they are.
 */
export function visitedCityMarkers(
  maplibre: typeof import('maplibre-gl'),
  map: import('maplibre-gl').Map,
  cities: ReadonlyArray<{ latitude: number; longitude: number }>,
  text: string,
): import('maplibre-gl').Marker[] {
  return cities.map((city) => {
    const element = document.createElement('div');
    element.className = 'chatroom-map-visited-city';
    element.setAttribute('data-testid', 'map-visited-city');
    element.textContent = VISITED_ICON;
    element.title = text;
    element.setAttribute('aria-label', text);
    element.setAttribute('role', 'img');
    element.addEventListener('click', (event) => {
      event.stopPropagation();
      const legend = map.getContainer().querySelector<HTMLElement>('.chatroom-map-user-legend');
      if (legend) showTransientMapHint(legend);
    });
    return new maplibre.Marker({ element }).setLngLat([city.longitude, city.latitude]).addTo(map);
  });
}
