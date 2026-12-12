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
  const track = !input.travel && !input.selfDefined && input.confirmed
    ? input.trackFix ?? input.current : undefined;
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
  private requestKey = '';
  private write: Promise<void> = Promise.resolve();

  constructor(private readonly deps: {
    core: () => CoreRequester | null;
    enabled: () => boolean;
    snapshot: (fix?: GPSCoordinate) => ReturnType<typeof createLocationReport>;
    setMapSource: (source: MapDailyTrackSource | null) => void;
    refreshMap: () => void;
    isTraveler: () => boolean;
    partialText: () => string;
    dateLabel: () => string;
    erased: (count: number) => void;
    eraseFailed: () => void;
  }) {}

  waitForWrite(): Promise<void> { return this.write; }

  report(fix?: GPSCoordinate): void {
    const core = this.deps.core();
    if (!core) return;
    const snapshot = this.deps.snapshot(fix);
    const trackEnabled = this.nodeOwned && this.deps.enabled() && !!snapshot.trackPoint;
    const request = {
      name: 'deviceGraph.setLocation' as const,
      point: snapshot.point,
      trackEnabled,
      ...(trackEnabled ? { trackPoint: snapshot.trackPoint } : {}),
    };
    const key = JSON.stringify(request);
    if (key === this.requestKey) return;
    this.requestKey = key;
    this.write = core(request)
      .then((result) => { if (result?.track?.recorded) this.deps.refreshMap(); })
      .catch(() => { if (this.requestKey === key) this.requestKey = ''; });
  }

  useNodeHost(nodeOwned: boolean): void {
    this.nodeOwned = nodeOwned;
    this.sync();
  }

  sync(enabled = this.deps.enabled()): void {
    this.stopWatch();
    enabled = enabled && this.nodeOwned;
    this.requestKey = '';
    this.report();
    this.deps.setMapSource(this.nodeOwned && this.deps.core() ? this.todaySource() : null);
    if (!enabled || this.deps.isTraveler() || typeof navigator === 'undefined'
      || !navigator.geolocation?.watchPosition) return;
    this.watchId = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => this.report({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        timestamp: new Date(timestamp),
      }),
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
  }

  stop(): void { this.stopWatch(); }

  async erasePrecise(): Promise<void> {
    const core = this.deps.core();
    if (!core) { this.deps.eraseFailed(); return; }
    const now = Date.now();
    try {
      const result = await core({
        name: 'deviceGraph.eraseLocationTrackPrecise', from: now - 31 * 86_400_000, to: now + 1,
      });
      this.deps.refreshMap();
      this.deps.erased(result.erased);
    } catch {
      this.deps.eraseFailed();
    }
  }

  private stopWatch(): void {
    if (this.watchId === undefined || typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.clearWatch(this.watchId);
    this.watchId = undefined;
  }

  private todaySource(): MapDailyTrackSource {
    return { partialText: this.deps.partialText(), dateLabel: this.deps.dateLabel(), load: async (from, to) => {
      const start = from ?? new Date().setHours(0, 0, 0, 0);
      const end = to ?? start + 86_400_000;
      return this.deps.core()?.({
        name: 'deviceGraph.locationTrack', from: start, to: end, limit: 2_000,
      }) ?? { points: [], complete: true };
    } };
  }
}
