import type { GPSCoordinate } from '../../shared/types';
import type { CoreRequester } from '../services/node-core-link';
import type { MapDailyTrackSource } from '../ui/daily-track-map-layer';

type ReportPoint = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  source: 'gps' | 'traveler';
};

export function createLocationReport(input: {
  current?: GPSCoordinate | undefined;
  confirmed: boolean;
  travel?: GPSCoordinate | undefined;
  selfDefined: boolean;
  sharing: boolean;
  trackFix?: GPSCoordinate | undefined;
}): { point: ReportPoint | null; trackPoint?: ReportPoint & { source: 'gps' } } {
  const fix = input.travel ?? (input.confirmed ? input.current : undefined);
  const point = fix && input.sharing ? {
    latitude: fix.latitude,
    longitude: fix.longitude,
    ...(Number.isFinite(fix.accuracy) ? { accuracy: fix.accuracy } : {}),
    source: (input.travel || input.selfDefined ? 'traveler' : 'gps') as 'gps' | 'traveler',
  } : null;
  // An ordinary location report may contain a cached home position. Only a fresh watch
  // callback is evidence of being there now.
  const track = !input.travel && !input.selfDefined ? input.trackFix : undefined;
  return {
    point,
    ...(track ? { trackPoint: {
      latitude: track.latitude,
      longitude: track.longitude,
      ...(Number.isFinite(track.accuracy) ? { accuracy: track.accuracy } : {}),
      source: 'gps' as const,
    } } : {}),
  };
}

/**
 * Owns the GUI's GPS watch and page→Node bridge. The embedded Node core stays authoritative for
 * consent validation, adaptive sampling, signed events, retention, and bounded range reads.
 */
export class WhereaboutsTrackingController {
  private nodeOwned = false;
  private watchId: number | undefined;
  private watchGeneration = 0;
  private recording = false;
  private requestKey = '';
  private write: Promise<void> = Promise.resolve();

  constructor(private readonly deps: {
    core: () => CoreRequester | null;
    enabled: () => boolean;
    snapshot: (fix?: GPSCoordinate) => ReturnType<typeof createLocationReport>;
    setMapSource: (source: MapDailyTrackSource | null) => void;
    refreshMap: () => void;
    isTraveler: () => boolean;
    /** Android: the node follows the phone's location itself, window or not; no watch here. */
    nodeFollows?: () => boolean;
    partialText: () => string;
    approximateText: () => string;
    summaryText?: NonNullable<MapDailyTrackSource['summaryText']>;
    dateLabel: () => string;
    erased: (count: number) => void;
    eraseFailed: () => void;
  }) {}

  waitForWrite(): Promise<void> { return this.write; }

  report(fix?: GPSCoordinate): void {
    const core = this.deps.core();
    if (!core) return;
    const snapshot = this.deps.snapshot(fix);
    const trackEnabled = this.recording && this.deps.enabled() && !this.deps.isTraveler() && !!fix && !!snapshot.trackPoint;
    const request = {
      name: 'deviceGraph.setLocation' as const,
      point: snapshot.point,
      trackEnabled,
      ...(trackEnabled ? { trackPoint: snapshot.trackPoint } : {}),
    };
    const key = trackEnabled ? '' : JSON.stringify(request);
    // Node decides when another identical stationary fix is due. Do not cache exact track fixes.
    if (!trackEnabled && key === this.requestKey) return;
    this.requestKey = key;
    const generation = this.watchGeneration;
    this.write = core(request)
      .then((result) => { if (generation === this.watchGeneration && result?.track?.recorded) this.deps.refreshMap(); })
      .catch(() => { if (this.requestKey === key) this.requestKey = ''; });
  }

  useNodeHost(nodeOwned: boolean): void {
    this.nodeOwned = nodeOwned;
    this.sync();
  }

  sync(enabled = this.deps.enabled()): void {
    this.stopWatch();
    this.recording = enabled && this.nodeOwned && this.deps.enabled() && !this.deps.isTraveler();
    this.report();
    this.deps.setMapSource(this.recording && this.deps.core() ? this.todaySource() : null);
    if (!this.recording || this.deps.nodeFollows?.() || typeof navigator === 'undefined'
      || !navigator.geolocation?.watchPosition) return;
    const generation = this.watchGeneration;
    const started = Date.now();
    this.watchId = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        const age = Date.now() - timestamp;
        if (generation !== this.watchGeneration || !Number.isFinite(timestamp)
          || timestamp < started || age < 0 || age > 30_000) return;
        this.report({
          latitude: coords.latitude, longitude: coords.longitude,
          accuracy: coords.accuracy, timestamp: new Date(timestamp),
        });
      },
      (error) => {
        if (generation === this.watchGeneration && error.code === 1) this.sync(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
  }

  stop(): void {
    this.stopWatch();
    this.deps.setMapSource(null);
  }

  async erasePrecise(): Promise<void> {
    const core = this.deps.core();
    if (!this.nodeOwned || !core) { this.deps.eraseFailed(); return; }
    const resume = this.recording;
    this.stopWatch();
    const generation = this.watchGeneration;
    this.deps.setMapSource(null);
    try {
      await this.write;
      const now = Date.now();
      const result = await core({
        name: 'deviceGraph.eraseLocationTrackPrecise', from: now - 31 * 86_400_000, to: now + 1,
      });
      this.deps.erased(result.erased);
    } catch {
      this.deps.eraseFailed();
    } finally {
      if (generation === this.watchGeneration && resume) this.sync();
    }
  }

  private stopWatch(): void {
    this.recording = false;
    this.watchGeneration++;
    this.requestKey = '';
    if (this.watchId === undefined || typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.clearWatch(this.watchId);
    this.watchId = undefined;
  }

  private todaySource(): MapDailyTrackSource {
    const generation = this.watchGeneration;
    return {
      partialText: this.deps.partialText(),
      approximateText: this.deps.approximateText(),
      ...(this.deps.summaryText ? { summaryText: this.deps.summaryText } : {}),
      dateLabel: this.deps.dateLabel(),
      load: async (from, to) => {
        const empty = { points: [], complete: true };
        if (generation !== this.watchGeneration) return empty;
        const start = from ?? new Date().setHours(0, 0, 0, 0);
        const next = new Date(start);
        const end = to ?? next.setDate(next.getDate() + 1);
        const result = await this.deps.core()?.({
          name: 'deviceGraph.locationTrack', from: start, to: end, limit: 2_000,
        });
        return generation === this.watchGeneration && result ? result : empty;
      },
    };
  }
}
