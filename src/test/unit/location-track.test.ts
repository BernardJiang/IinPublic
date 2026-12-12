/** @jest-environment node */

import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { rebuildIndexes } from '../../core/device-graph/events';
import {
  TRACK_STATIONARY_INTERVAL_MS,
  createLocationTrack,
  shouldRecordTrackPoint,
} from '../../core/device-graph/location-track';
import { memoryNodeStore } from '../../core/device-graph/node-store';
import { addToIndex } from '../../core/device-graph/index-buckets';
import { formatEventId } from '../../core/device-graph/event-id';
import { filterOutgoingGunMessage, soulLeavesDevice } from '../../core/sharing-policy';

const DAY = 86_400_000;
const base = Date.UTC(2026, 11, 11, 8);
const point = (latitude: number, longitude: number, when: number, accuracy = 5) => ({
  latitude, longitude, accuracy, source: 'gps' as const, when,
});

describe('adaptive daily whereabouts track', () => {
  const options = { randomBytes: (n: number) => new Uint8Array(n).fill(7), now: () => base };
  const signer = { pub: 'pub', sign: async () => 'sig' };
  const gps = { latitude: 32.71571, longitude: -117.16112, accuracy: 6, source: 'gps' as const };

  it('leaves no precise copy if signing the event fails', async () => {
    const store = memoryNodeStore();
    const graph = createDeviceGraph(store, options);
    graph.setChain({ pub: 'pub', sign: async () => { throw new Error('signing failed'); } });
    await expect(graph.locationTrack.record(gps)).rejects.toThrow('signing failed');
    expect(store.souls().some((soul) => soul.startsWith('local/gps/'))).toBe(false);
    expect(await store.get('local/mine/track-state')).toBeNull();
  });

  it.each(['erase', 'expiry', 'rebuild'])('scrubs the legacy duplicate during %s and never rehydrates erased GPS', async (mode) => {
    const store = memoryNodeStore();
    const graph = createDeviceGraph(store, options);
    graph.setChain(signer);
    const { eventId } = await graph.locationTrack.record(gps);
    expect(await store.get('local/mine/track-state')).toEqual({ event: eventId });
    await store.put('local/mine/track-state', { ...gps, when: base });
    const restart = createDeviceGraph(store, { ...options, now: () => base + 31 * DAY });
    if (mode === 'expiry') expect(await restart.location.sweep()).toBe(1);
    else if (mode === 'erase') expect(await restart.locationTrack.erasePrecise(base, base + DAY)).toBe(1);
    else await rebuildIndexes(store);
    const state = await store.get('local/mine/track-state');
    expect(state).toMatchObject({ latitude: null, longitude: null, accuracy: null });
    if (mode === 'rebuild') {
      expect(await restart.location.point(eventId!)).toEqual(gps);
      await restart.locationTrack.erasePrecise(base, base + DAY);
    }
    await rebuildIndexes(store);
    const reopened = createDeviceGraph(store, options);
    reopened.setChain(signer);
    expect(await reopened.location.point(eventId!)).toBeUndefined();
    const stored = await Promise.all(store.souls().map((key) => store.get(key)));
    expect(JSON.stringify(stored)).not.toContain(String(gps.latitude));
    expect(JSON.stringify(stored)).not.toContain(String(gps.longitude));
    expect((await reopened.locationTrack.range(base, base + DAY)).points[0]?.precise).toBe(false);
    expect((await reopened.locationTrack.record(gps, base + 1_000)).recorded).toBe(true);
  });

  it('uses the retained sidecar across restart and protects all track writes from replication', async () => {
    const store = memoryNodeStore();
    const graph = createDeviceGraph(store, options);
    graph.setChain(signer);
    await graph.locationTrack.record(gps);
    const next = createDeviceGraph(store, options);
    next.setChain(signer);
    expect(await next.locationTrack.record(gps, base + 60_000)).toEqual({ recorded: false, reason: 'adaptive' });
    for (const soul of store.souls()) {
      expect(soulLeavesDevice(soul)).toBe(false);
      expect(filterOutgoingGunMessage({ put: { [soul]: await store.get(soul) } })).toBeNull();
    }
  });

  it.each([15, 30, 45])('filters partial hours before limiting and erasing at minute %i', async (minute) => {
    const store = memoryNodeStore();
    const graph = createDeviceGraph(store, options);
    graph.setChain(signer);
    const boundary = base + minute * 60_000;
    for (const offset of [-120_000, -60_000, 0, 60_000]) {
      await graph.locationTrack.record({ ...gps, latitude: 32 + offset / 60_000 }, boundary + offset);
    }
    const day = await graph.locationTrack.range(boundary - DAY, boundary, 1);
    expect(day.complete).toBe(false);
    expect(day.points.map((p) => p.when)).toEqual([boundary - 60_000]);
    expect((await graph.locationTrack.range(boundary - DAY, boundary, 2)).complete).toBe(true);
    expect(await graph.locationTrack.erasePrecise(boundary - DAY, boundary)).toBe(2);
    const all = await graph.locationTrack.range(base, base + DAY);
    expect(all.points.map((p) => p.precise)).toEqual([false, false, true, true]);
  });

  it('caps a dense day at its newest 2,000 points and reports a missing event as partial', async () => {
    const store = memoryNodeStore();
    const graph = createDeviceGraph(store, options);
    const deviceId = 'b'.repeat(32);
    const cell = await graph.location.cell(gps);
    for (let i = 0; i < 2_002; i++) {
      const when = base + i * 5_000;
      const key = formatEventId({ when, deviceId, counter: i });
      const target = `local/ev/${key}`;
      if (i !== 0) await store.put(target, { when, track: true, where: { '#': `local/cell/${cell}` } });
      await addToIndex(store, 'local/ix/track', { key, target, when }, 'hour');
    }
    const get = jest.spyOn(store, 'get');
    const result = await graph.locationTrack.range(base, base + DAY, 9_999);
    expect(get.mock.calls.filter(([soul]) => soul.startsWith('local/ev/'))).toHaveLength(2_000);
    expect(result.points).toHaveLength(2_000);
    expect(result.points[0]?.when).toBe(base + 10_000);
    expect(result.complete).toBe(false);
    expect(await graph.locationTrack.range(base, base + 5_000)).toEqual({ points: [], complete: false });
  });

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
