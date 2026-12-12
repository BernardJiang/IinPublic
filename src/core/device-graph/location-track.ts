/**
 * Adaptive, device-local whereabouts tracks.
 *
 * The GUI/native shell may report every fix it receives, but the Node-owned device core decides
 * what becomes history. A signed event keeps the time and blurred cell; its exact point uses the
 * existing deletable `gps/<eventId>` sidecar and therefore expires with the 30-day GPS policy.
 * `ix/track` is a private, rebuildable, hour-bucketed projection for bounded map reads.
 */
import type { EventChainSigner } from './chain';
import { putEvent } from './events';
import { addToIndex, bucketOf, readIndex, removeFromIndex } from './index-buckets';
import { createLocationGraph, stampEventWhere, type GpsPoint } from './location-graph';
import { linkSoul, type GraphNode, type NodeStore } from './node-store';
import { GRAPH_SCHEMA_VERSION, graphSouls } from './talk-structure';
import type { EventIds } from './talk-events';

const EARTH_RADIUS_METERS = 6_371_000;
export const TRACK_STATIONARY_RADIUS_METERS = 25;
export const TRACK_STATIONARY_INTERVAL_MS = 2 * 60 * 60_000;
export const TRACK_MOVING_MIN_INTERVAL_MS = 5_000;
export const TRACK_MOVING_MAX_INTERVAL_MS = 2 * 60_000;
export const TRACK_MAX_POINTS_PER_QUERY = 2_000;

export type LocationTrackPoint = GpsPoint & {
  eventId: string;
  when: number;
  /** False after the exact 30-day sidecar has expired and only the event's blurred cell remains. */
  precise: boolean;
};

type AcceptedPoint = GpsPoint & { when: number };

export function locationTrackDistanceMeters(
  a: Pick<GpsPoint, 'latitude' | 'longitude'>,
  b: Pick<GpsPoint, 'latitude' | 'longitude'>,
): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const lat1 = a.latitude * rad;
  const lat2 = b.latitude * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Stay sparse at a stop, but retain enough walking/running geometry to draw a useful line.
 * Accuracy raises the movement threshold so coarse fixes do not turn GPS jitter into a journey.
 */
export function shouldRecordTrackPoint(previous: AcceptedPoint | null, next: AcceptedPoint): boolean {
  if (!previous) return true;
  const elapsed = next.when - previous.when;
  if (elapsed <= 0 || elapsed < TRACK_MOVING_MIN_INTERVAL_MS) return false;
  const distance = locationTrackDistanceMeters(previous, next);
  const accuracy = Math.min(100, Math.max(5, previous.accuracy ?? 5, next.accuracy ?? 5));
  const movementThreshold = Math.max(TRACK_STATIONARY_RADIUS_METERS, accuracy);
  if (distance < TRACK_STATIONARY_RADIUS_METERS) return elapsed >= TRACK_STATIONARY_INTERVAL_MS;
  // A meaningful displacement is kept immediately; the max interval also preserves a coarse or
  // slow-moving route whose individual fixes remain inside the accuracy-derived threshold.
  return distance >= movementThreshold || elapsed >= TRACK_MOVING_MAX_INTERVAL_MS;
}

export function isLocationTrackEvent(event: GraphNode): boolean {
  return event.track === true && !!linkSoul(event.where);
}

export function createLocationTrack(
  store: NodeStore,
  ids: EventIds,
  options: { prefix?: string; now?: () => number; chain?: EventChainSigner } = {},
) {
  const prefix = options.prefix ?? 'local/';
  const souls = graphSouls(prefix);
  const now = options.now ?? Date.now;
  const listSoul = souls.index('track');
  const stateSoul = souls.mine('track-state');
  const location = createLocationGraph(store, options);

  const readAccepted = async (): Promise<AcceptedPoint | null> => {
    const state = await store.get(stateSoul);
    if (!state || typeof state.latitude !== 'number' || typeof state.longitude !== 'number'
      || typeof state.when !== 'number') return null;
    return {
      latitude: state.latitude,
      longitude: state.longitude,
      when: state.when,
      source: state.source === 'traveler' ? 'traveler' : 'gps',
      ...(typeof state.accuracy === 'number' ? { accuracy: state.accuracy } : {}),
    };
  };

  return {
    /** Record a sampled fix. Without an installed identity signer, wait instead of writing an
     * unsigned hole into the device chain. */
    async record(point: GpsPoint, at = now()): Promise<{ recorded: boolean; eventId?: string; reason?: 'identity' | 'adaptive' }> {
      if (!point || !Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90
        || !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180
        || (point.accuracy !== undefined && (!Number.isFinite(point.accuracy) || point.accuracy < 0))
        || point.source !== 'gps') throw new Error('invalid location track point');
      if (!options.chain) return { recorded: false, reason: 'identity' };
      const next: AcceptedPoint = { ...point, when: at };
      if (!shouldRecordTrackPoint(await readAccepted(), next)) return { recorded: false, reason: 'adaptive' };
      const eventId = await ids.next(at);
      const event: GraphNode = {
        v: GRAPH_SCHEMA_VERSION,
        when: at,
        device: await ids.deviceId(),
        track: true,
      };
      const exact = await stampEventWhere(location, prefix, point, event, eventId);
      await Promise.all([
        putEvent(store, souls, eventId, event, options.chain),
        exact,
        addToIndex(store, listSoul, { key: eventId, target: souls.event(eventId), when: at }, 'hour'),
      ]);
      // Advance the adaptive-sampling anchor only after the event and its projections commit. If
      // the process dies during those writes, the next fix may retry instead of silently leaving a
      // missing section of the route because the sampler remembered a point that never existed.
      await store.put(stateSoul, {
        event: eventId,
        latitude: point.latitude,
        longitude: point.longitude,
        when: at,
        source: point.source,
        ...(typeof point.accuracy === 'number' ? { accuracy: point.accuracy } : { accuracy: null }),
      });
      return { recorded: true, eventId };
    },

    /** Exact range query for the GUI. Reads only day buckets intersecting the requested range. */
    async range(from: number, to: number, limit = TRACK_MAX_POINTS_PER_QUERY): Promise<{ points: LocationTrackPoint[]; complete: boolean }> {
      const capped = Math.max(1, Math.min(TRACK_MAX_POINTS_PER_QUERY, Math.floor(limit)));
      const entries = await readIndex(store, listSoul, {
        from: bucketOf(from, 'hour'),
        to: bucketOf(Math.max(from, to - 1), 'hour'),
        limitEntries: capped + 1,
      });
      const selected = entries.slice(0, capped + 1);
      const rows = await Promise.all(selected.map(async (entry): Promise<LocationTrackPoint | null> => {
        const event = await store.get(entry.target);
        const when = Number(event?.when);
        if (!event || !isLocationTrackEvent(event) || !Number.isFinite(when) || when < from || when >= to) return null;
        const exact = await store.get(`${prefix}gps/${entry.key}`);
        if (typeof exact?.latitude === 'number' && typeof exact.longitude === 'number') {
          return {
            eventId: entry.key,
            when,
            latitude: exact.latitude,
            longitude: exact.longitude,
            source: exact.source === 'traveler' ? 'traveler' : 'gps',
            ...(typeof exact.accuracy === 'number' ? { accuracy: exact.accuracy } : {}),
            precise: true,
          };
        }
        const cellSoul = linkSoul(event.where);
        const cell = cellSoul ? await store.get(cellSoul) : null;
        if (typeof cell?.latitude !== 'number' || typeof cell.longitude !== 'number') return null;
        return {
          eventId: entry.key,
          when,
          latitude: cell.latitude,
          longitude: cell.longitude,
          source: 'gps',
          ...(typeof cell.precisionMeters === 'number' ? { accuracy: cell.precisionMeters } : {}),
          precise: false,
        };
      }));
      const points = rows.filter((row): row is LocationTrackPoint => row !== null)
        .sort((a, b) => a.when - b.when || a.eventId.localeCompare(b.eventId))
        .slice(0, capped);
      return { points, complete: entries.length <= capped };
    },

    /** Delete exact track sidecars in a bounded time range; signed events keep their blurred cell. */
    async erasePrecise(from: number, to: number): Promise<number> {
      const entries = await readIndex(store, listSoul, {
        from: bucketOf(from, 'hour'),
        to: bucketOf(Math.max(from, to - 1), 'hour'),
      });
      let erased = 0;
      for (let offset = 0; offset < entries.length; offset += 100) {
        const chunk = entries.slice(offset, offset + 100);
        const rows = await Promise.all(chunk.map(async (entry) => ({ entry, exact: await store.get(`${prefix}gps/${entry.key}`) })));
        await Promise.all(rows.map(async ({ entry, exact }) => {
          const when = Number(exact?.when);
          if (!Number.isFinite(when) || when < from || when >= to
            || typeof exact?.latitude !== 'number' || typeof exact.longitude !== 'number') return;
          await Promise.all([
            store.put(`${prefix}gps/${entry.key}`, { latitude: null, longitude: null, accuracy: null, source: null, when: null }),
            removeFromIndex(store, `${prefix}ix/gps`, { key: entry.key, when }, 'day'),
          ]);
          erased++;
        }));
      }
      return erased;
    },
  };
}
