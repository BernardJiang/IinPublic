import { publicPointDistanceMeters } from '../../shared/nearby-v3-ranking';
import { MAP_COLORS } from './map-colors';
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
  approximateText?: string;
  dateLabel?: string;
  summaryText?: (summary: TrackDaySummary) => string;
};

export type TrackDaySummary = { durationMs: number; distanceMeters: number; gaps: number };

const SOURCE_ID = 'iinpublic-daily-track';
const LAYER_ID = 'iinpublic-daily-track-line';
const STOPS_LAYER_ID = 'iinpublic-daily-track-stops';
/** Everything the track draws: left out of the saved map picture (map-view-cover.ts). */
export const DAILY_TRACK_LAYERS = [LAYER_ID, STOPS_LAYER_ID];
const CACHE_MS = 30_000;
// A long pause, a stop or a lost GPS signal is not evidence of a straight-line journey.
const GAP_MS = 5 * 60_000;
// Nor is a jump: one wrong fix must not draw a line across the county. 100 m/s is a fast train.
const MAX_SPEED_MPS = 100;
const MAX_SUMMARY_ACCURACY_METERS = 50;
const layerByContainer = new WeakMap<HTMLElement, DailyTrackMapLayer>();

/** A new Node-owned sample landed while the map is open; bypass its short display cache. */
export function invalidateDailyTrack(container: HTMLElement, clear = true): void {
  layerByContainer.get(container)?.invalidate(clear);
}

function connectedLeg(from: MapDailyTrackPoint, to: MapDailyTrackPoint): { durationMs: number; distanceMeters: number } | undefined {
  const durationMs = to.when - from.when;
  if (!from.precise || !to.precise || durationMs <= 0 || durationMs > GAP_MS) return undefined;
  const distanceMeters = publicPointDistanceMeters(from, to);
  const outsideError = distanceMeters - (from.accuracy ?? 0) - (to.accuracy ?? 0);
  return outsideError <= MAX_SPEED_MPS * durationMs / 1_000 ? { durationMs, distanceMeters } : undefined;
}

/** Private display summary for the already bounded map read. */
export function summarizeTrackDay(points: readonly MapDailyTrackPoint[]): TrackDaySummary {
  const accurate = (point: MapDailyTrackPoint): boolean => point.precise && point.accuracy !== undefined
    && point.accuracy > 0 && point.accuracy <= MAX_SUMMARY_ACCURACY_METERS;
  const summary: TrackDaySummary = { durationMs: 0, distanceMeters: 0, gaps: 0 };
  let inGap = false;
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1]!;
    const to = points[index]!;
    const leg = accurate(from) && accurate(to) ? connectedLeg(from, to) : undefined;
    if (leg) {
      summary.durationMs += leg.durationMs;
      // Overlapping accuracy circles do not show movement.
      const uncertainty = from.accuracy! + to.accuracy!;
      if (leg.distanceMeters > uncertainty) summary.distanceMeters += leg.distanceMeters;
    } else if (!inGap) summary.gaps += 1;
    inGap = !leg;
  }
  return summary;
}

export function trackGeoJson(points: ReadonlyArray<MapDailyTrackPoint>): GeoJSON.FeatureCollection<GeoJSON.LineString | GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.LineString | GeoJSON.Point>[] = [];
  let segment: GeoJSON.Position[] = [];
  let previous: MapDailyTrackPoint | undefined;
  const flush = () => {
    if (segment.length) features.push({
      type: 'Feature', properties: {},
      geometry: segment.length === 1 ? { type: 'Point', coordinates: segment[0]! }
        : { type: 'LineString', coordinates: segment },
    });
    segment = [];
  };
  for (const point of points) {
    if (!point.precise || (previous && !connectedLeg(previous, point))) flush();
    const coordinates = [point.longitude, point.latitude];
    if (point.precise) segment.push(coordinates);
    else features.push({ type: 'Feature', properties: { approximate: true }, geometry: { type: 'Point', coordinates } });
    previous = point;
  }
  flush();
  return { type: 'FeatureCollection', features };
}

/** Private current-day line owned by one MapLibre view. */
export class DailyTrackMapLayer {
  private request = 0;
  private cache?: { at: number; from: number; points: MapDailyTrackPoint[]; complete: boolean };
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
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: {
        'line-color': MAP_COLORS.me,
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 14, 5],
        'line-opacity': 0.88,
      },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    this.map.addLayer({
      id: STOPS_LAYER_ID, type: 'circle', source: SOURCE_ID,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-color': MAP_COLORS.me,
        'circle-radius': ['case', ['has', 'approximate'], 9, 4],
        'circle-opacity': ['case', ['has', 'approximate'], 0.22, 0.88],
      },
    });
  }

  invalidate(clear = true): void {
    ++this.request;
    delete this.cache;
    if (!clear) return;
    const source = this.map.getSource(SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined;
    source?.setData(trackGeoJson([]));
    this.container.dataset.trackPointCount = '0';
    delete this.container.dataset.trackCoverage;
    this.coverageNotice('');
  }

  async sync(loader: MapDailyTrackSource | undefined, loaded: boolean): Promise<void> {
    if (loader !== this.loader || !loaded) this.invalidate();
    this.loader = loader;
    this.loaded = loaded;
    if (!loader) {
      delete this.selectedDay;
      this.container.querySelector('.chatroom-map-track-date')?.remove();
      return;
    }
    const source = this.map.getSource(SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined;
    if (!source || !loaded) return;
    const from = this.ensureDateControl(loader);
    if (this.cache && this.cache.from !== from) this.invalidate();
    const end = new Date(from);
    end.setDate(end.getDate() + 1);
    const request = ++this.request;
    let result = this.cache && Date.now() - this.cache.at < CACHE_MS ? this.cache : undefined;
    if (!result) {
      try {
        const next = await loader.load(from, end.getTime());
        if (request !== this.request) return;
        result = { at: Date.now(), from, points: next.points, complete: next.complete };
        this.cache = result;
      } catch {
        if (request === this.request) this.invalidate();
        return;
      }
    }
    if (request !== this.request || !loaded) return;
    source.setData(trackGeoJson(result.points));
    this.container.dataset.trackPointCount = String(result.points.length);
    this.container.dataset.trackCoverage = result.complete ? 'complete' : 'partial';
    const notices = [];
    const summary = summarizeTrackDay(result.points);
    if (summary.durationMs && loader.summaryText) notices.push(loader.summaryText(summary));
    if (!result.complete) notices.push(loader.partialText || 'Partial track');
    if (result.points.some((point) => !point.precise)) notices.push(loader.approximateText || 'Shaded dots are approximate');
    this.coverageNotice(notices.join(' · '));
  }

  private ensureDateControl(loader: MapDailyTrackSource): number {
    const localStart = (value = new Date()): number => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
    const dateValue = (value: number): string => {
      const date = new Date(value);
      const pad = (part: number) => String(part).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    const today = localStart();
    let input = this.container.querySelector<HTMLInputElement>('.chatroom-map-track-date');
    if (!input) {
      input = document.createElement('input');
      input.type = 'date';
      input.className = 'chatroom-map-track-date';
      input.addEventListener('change', () => {
        const parts = input!.value.split('-').map(Number);
        if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return;
        const selected = new Date(parts[0]!, parts[1]! - 1, parts[2]!).getTime();
        if (selected >= localStart()) delete this.selectedDay;
        else this.selectedDay = selected;
        this.invalidate();
        void this.sync(this.loader, this.loaded);
      });
      this.container.appendChild(input);
    }
    input.max = dateValue(today);
    input.value = dateValue(this.selectedDay ?? today);
    input.setAttribute('aria-label', loader.dateLabel || 'Track date');
    return this.selectedDay ?? today;
  }

  private coverageNotice(text: string): void {
    let notice = this.container.querySelector<HTMLElement>('.chatroom-map-track-coverage');
    if (!text) { notice?.remove(); return; }
    if (!notice) {
      notice = document.createElement('div');
      notice.className = 'chatroom-map-track-coverage';
      notice.setAttribute('role', 'status');
      this.container.appendChild(notice);
    }
    notice.textContent = text;
  }
}
