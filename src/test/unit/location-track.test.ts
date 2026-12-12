/** @jest-environment node */

import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { rebuildIndexes } from '../../core/device-graph/events';
import {
  TRACK_STATIONARY_INTERVAL_MS,
  createLocationTrack,
  shouldRecordTrackPoint,
} from '../../core/device-graph/location-track';
import { memoryNodeStore } from '../../core/device-graph/node-store';

const DAY = 86_400_000;
const base = Date.UTC(2026, 11, 11, 8);
const point = (latitude: number, longitude: number, when: number, accuracy = 5) => ({
  latitude, longitude, accuracy, source: 'gps' as const, when,
});

describe('adaptive daily whereabouts track', () => {
  it('keeps stops sparse and walking/running displacement detailed', () => {
    const home = point(32.7157, -117.1611, base);
    expect(shouldRecordTrackPoint(null, home)).toBe(true);
    expect(shouldRecordTrackPoint(home, point(32.71571, -117.1611, base + 60_000))).toBe(false);
    expect(shouldRecordTrackPoint(home, point(32.71571, -117.1611, base + TRACK_STATIONARY_INTERVAL_MS))).toBe(true);
    // About 33 m north: meaningful walking movement is kept after the minimum interval.
    expect(shouldRecordTrackPoint(home, point(32.716, -117.1611, base + 20_000))).toBe(true);
    // Coarse fixes need a larger displacement, preventing accuracy jitter becoming a route.
    expect(shouldRecordTrackPoint(
      point(32.7157, -117.1611, base, 80),
      point(32.716, -117.1611, base + 20_000, 80),
    )).toBe(false);
    expect(shouldRecordTrackPoint(
      point(32.7157, -117.1611, base, 80),
      point(32.716, -117.1611, base + 2 * 60_000, 80),
    )).toBe(true);
  });

  it('writes signed track events, serves a bounded time range, and rebuilds its index', async () => {
    const store = memoryNodeStore();
    let now = base;
    const graph = createDeviceGraph(store, {
      randomBytes: (length) => new Uint8Array(length).fill(7),
      now: () => now,
    });
    graph.setChain({ pub: 'pub', sign: async (message) => `signed:${message.length}` });

    const first = await graph.locationTrack.record({ latitude: 32.7157, longitude: -117.1611, accuracy: 6, source: 'gps' });
    now += 60_000;
    expect(await graph.locationTrack.record({ latitude: 32.71571, longitude: -117.1611, accuracy: 6, source: 'gps' }))
      .toEqual({ recorded: false, reason: 'adaptive' });
    now += 60_000;
    const moved = await graph.locationTrack.record({ latitude: 32.717, longitude: -117.1611, accuracy: 6, source: 'gps' });

    expect(first.recorded).toBe(true);
    expect(moved.recorded).toBe(true);
    const result = await graph.locationTrack.range(base, base + DAY);
    expect(result.complete).toBe(true);
    expect(result.points).toHaveLength(2);
    expect(result.points.map((row) => row.precise)).toEqual([true, true]);
    const bounded = await graph.locationTrack.range(base, base + DAY, 1);
    expect(bounded.points).toHaveLength(1);
    expect(bounded.complete).toBe(false);
    expect(await store.get(`local/ev/${first.eventId}`)).toMatchObject({ track: true, seq: 0, sig: expect.any(String) });

    const bucket = new Date(base).toISOString().slice(0, 13);
    await store.put('local/ix/track', { [bucket]: null });
    await store.put(`local/ix/track/${bucket}`, Object.fromEntries(result.points.map((row) => [row.eventId, null])));
    expect((await graph.locationTrack.range(base, base + DAY)).points).toEqual([]);
    await rebuildIndexes(store);
    expect((await graph.locationTrack.range(base, base + DAY)).points).toHaveLength(2);
  });

  it('falls back to the blurred event cell after exact GPS retention expires', async () => {
    const store = memoryNodeStore();
    let now = base;
    let counter = 0;
    const ids = {
      next: async () => `${now}-${'a'.repeat(32)}-${counter++}`,
      deviceId: async () => 'a'.repeat(32),
    };
    const options = { now: () => now, chain: { pub: 'pub', sign: async () => 'sig' } };
    const track = createLocationTrack(store, ids, options);
    await track.record({ latitude: 32.7157, longitude: -117.1611, accuracy: 5, source: 'gps' });
    now += 31 * DAY;
    const graph = createDeviceGraph(store, { randomBytes: (length) => new Uint8Array(length), now: () => now });
    expect(await graph.location.sweep()).toBe(1);
    const old = await track.range(base, base + DAY);
    expect(old.points).toHaveLength(1);
    expect(old.points[0]).toMatchObject({ precise: false, accuracy: 400 });
  });

  it('explicitly erases precise history while retaining the blurred signed route', async () => {
    const store = memoryNodeStore();
    let now = base;
    const graph = createDeviceGraph(store, {
      randomBytes: (length) => new Uint8Array(length).fill(9),
      now: () => now,
    });
    graph.setChain({ pub: 'pub', sign: async () => 'sig' });
    await graph.locationTrack.record({ latitude: 32.7157, longitude: -117.1611, source: 'gps' });
    now += 60_000;
    await graph.locationTrack.record({ latitude: 32.717, longitude: -117.1611, source: 'gps' });
    expect(await graph.locationTrack.erasePrecise(base, base + DAY)).toBe(2);
    const history = await graph.locationTrack.range(base, base + DAY);
    expect(history.points).toHaveLength(2);
    expect(history.points.every((row) => !row.precise)).toBe(true);
  });
});
