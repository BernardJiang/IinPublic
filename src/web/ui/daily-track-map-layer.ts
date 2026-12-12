export type MapDailyTrackPoint = {
  eventId: string;
  when: number;
  latitude: number;
  longitude: number;
  accuracy?: number;
  precise: boolean;
};

export type MapDailyTrackSource = {
  load: (from?: number, to?: number) => Promise<{ points: MapDailyTrackPoint[]; complete: boolean }>;
  partialText?: string;
  dateLabel?: string;
};

const SOURCE_ID = 'iinpublic-daily-track';
const LAYER_ID = 'iinpublic-daily-track-line';
const CACHE_MS = 30_000;
const layerByContainer = new WeakMap<HTMLElement, DailyTrackMapLayer>();

/** A new Node-owned sample landed while the map is open; bypass its short display cache. */
export function invalidateDailyTrack(container: HTMLElement): void {
  layerByContainer.get(container)?.invalidate();
}

export function trackGeoJson(points: ReadonlyArray<MapDailyTrackPoint>): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: 'FeatureCollection',
    features: points.length < 2 ? [] : [{
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: points.map((point) => [point.longitude, point.latitude]) },
    }],
  };
}

/** Private current-day line owned by one MapLibre view. */
export class DailyTrackMapLayer {
  private request = 0;
  private cache?: { at: number; points: MapDailyTrackPoint[]; complete: boolean };
  private selectedDay?: number;
  private loader: MapDailyTrackSource | undefined;
  private loaded = false;

  constructor(
    private readonly map: import('maplibre-gl').Map,
    private readonly container: HTMLElement,
  ) { layerByContainer.set(container, this); }

  install(): void {
    this.map.addSource(SOURCE_ID, { type: 'geojson', data: trackGeoJson([]) });
    this.map.addLayer({
      id: LAYER_ID,
      type: 'line',
      source: SOURCE_ID,
      paint: {
        'line-color': '#7c3aed',
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 14, 5],
        'line-opacity': 0.88,
      },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
  }

  invalidate(): void { delete this.cache; }

  async sync(loader: MapDailyTrackSource | undefined, loaded: boolean): Promise<void> {
    this.loader = loader;
    this.loaded = loaded;
    const source = this.map.getSource(SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined;
    if (!source) return;
    if (!loader) {
      source.setData(trackGeoJson([]));
      this.container.dataset.trackPointCount = '0';
      this.coverageNotice(true);
      this.container.querySelector('.chatroom-map-track-date')?.remove();
      return;
    }
    const from = this.ensureDateControl(loader);
    const end = new Date(from);
    end.setDate(end.getDate() + 1);
    const request = ++this.request;
    let result = this.cache && Date.now() - this.cache.at < CACHE_MS ? this.cache : undefined;
    if (!result) {
      try {
        const next = await loader.load(from, end.getTime());
        result = { at: Date.now(), points: next.points, complete: next.complete };
        this.cache = result;
      } catch {
        return;
      }
    }
    if (request !== this.request || !loaded) return;
    source.setData(trackGeoJson(result.points));
    this.container.dataset.trackPointCount = String(result.points.length);
    this.container.dataset.trackCoverage = result.complete ? 'complete' : 'partial';
    this.coverageNotice(result.complete, loader.partialText);
  }

  private ensureDateControl(loader: MapDailyTrackSource): number {
    const localStart = (value = new Date()): number => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
    const dateValue = (value: number): string => {
      const date = new Date(value);
      const pad = (part: number) => String(part).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    this.selectedDay ??= localStart();
    let input = this.container.querySelector<HTMLInputElement>('.chatroom-map-track-date');
    if (!input) {
      input = document.createElement('input');
      input.type = 'date';
      input.className = 'chatroom-map-track-date';
      input.max = dateValue(Date.now());
      input.addEventListener('change', () => {
        const parts = input!.value.split('-').map(Number);
        if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return;
        this.selectedDay = new Date(parts[0]!, parts[1]! - 1, parts[2]!).getTime();
        this.invalidate();
        void this.sync(this.loader, this.loaded);
      });
      this.container.appendChild(input);
    }
    input.value = dateValue(this.selectedDay);
    input.setAttribute('aria-label', loader.dateLabel || 'Track date');
    return this.selectedDay;
  }

  private coverageNotice(complete: boolean, text?: string): void {
    let notice = this.container.querySelector<HTMLElement>('.chatroom-map-track-coverage');
    if (complete) { notice?.remove(); return; }
    if (!notice) {
      notice = document.createElement('div');
      notice.className = 'chatroom-map-track-coverage';
      notice.setAttribute('role', 'status');
      this.container.appendChild(notice);
    }
    notice.textContent = text || 'Showing the latest part of the selected day’s track';
  }
}
