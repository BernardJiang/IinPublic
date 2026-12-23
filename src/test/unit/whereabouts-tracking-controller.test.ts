/** @jest-environment jsdom */

import {
  createLocationReport,
  WhereaboutsTrackingController,
} from '../../web/app/whereabouts-tracking-controller';
import { getWhereaboutsTrackingEnabled, setWhereaboutsTrackingEnabled } from '../../web/ui/ui-settings-storage';
import type { CoreRequester } from '../../web/services/node-core-link';

const point = { latitude: 32.7157, longitude: -117.1611, accuracy: 8, timestamp: new Date() };

describe('whereabouts tracking controller', () => {
  const original = navigator.geolocation;
  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: original });
  });

  it('keeps a resident track point separate from the ordinary event location', () => {
    expect(createLocationReport({
      current: point, confirmed: true, selfDefined: false, sharing: false,
    })).toEqual({ point: null });
    expect(createLocationReport({
      current: point,
      trackFix: point,
      confirmed: true,
      selfDefined: false,
      sharing: false,
    })).toEqual({
      point: null,
      trackPoint: { latitude: point.latitude, longitude: point.longitude, accuracy: 8, source: 'gps' },
    });
    expect(createLocationReport({
      current: point,
      confirmed: true,
      travel: { ...point, latitude: 40 },
      trackFix: point,
      selfDefined: false,
      sharing: true,
    })).toEqual({
      point: { latitude: 40, longitude: point.longitude, accuracy: 8, source: 'traveler' },
    });
  });

  it('starts the watch only for the embedded Node host and exposes its bounded daily source', async () => {
    const watchPosition = jest.fn((_success: PositionCallback, _error: PositionErrorCallback) => 17);
    const clearWatch = jest.fn();
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { watchPosition, clearWatch },
    });
    const core = jest.fn(async (request: { name: string; trackEnabled?: boolean }) => {
      if (request.name === 'deviceGraph.locationTrack') return { points: [], complete: true };
      if (request.name === 'deviceGraph.eraseLocationTrackPrecise') return { erased: 2 };
      return request.trackEnabled ? { ok: true, track: { recorded: true } } : { ok: true };
    });
    const setMapSource = jest.fn();
    const refreshMap = jest.fn();
    const erased = jest.fn();
    const controller = new WhereaboutsTrackingController({
      core: () => core as unknown as CoreRequester,
      enabled: () => true,
      snapshot: (trackFix) => createLocationReport({ current: point, trackFix, confirmed: true, selfDefined: false, sharing: true }),
      setMapSource,
      refreshMap,
      isTraveler: () => false,
      partialText: () => 'latest only',
      approximateText: () => 'approximate area',
      dateLabel: () => 'track day',
      erased,
      eraseFailed: jest.fn(),
    });

    controller.useNodeHost(false);
    await controller.waitForWrite();
    expect(watchPosition).not.toHaveBeenCalled();
    expect(core).toHaveBeenLastCalledWith(expect.objectContaining({ trackEnabled: false }));
    expect(core.mock.calls.at(-1)?.[0]).not.toHaveProperty('trackPoint');

    controller.useNodeHost(true);
    await controller.waitForWrite();
    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(core).toHaveBeenLastCalledWith(expect.objectContaining({ trackEnabled: false }));
    const send = (index: number, timestamp = Date.now()) =>
      watchPosition.mock.calls[index]![0]({ coords: point, timestamp } as unknown as GeolocationPosition);
    const trackWrites = () => core.mock.calls.filter(([request]) => request.trackEnabled).length;
    send(0, Date.now() - 60_000);
    expect(trackWrites()).toBe(0);
    send(0);
    await controller.waitForWrite();
    expect(core).toHaveBeenLastCalledWith(expect.objectContaining({
      trackEnabled: true,
      trackPoint: expect.objectContaining({ source: 'gps' }),
    }));
    expect(refreshMap).toHaveBeenCalledTimes(1);
    send(0);
    expect(trackWrites()).toBe(2);
    const source = setMapSource.mock.calls.at(-1)?.[0];
    expect(source.partialText).toBe('latest only');
    expect(source.dateLabel).toBe('track day');
    await expect(source.load()).resolves.toEqual({ points: [], complete: true });
    await controller.erasePrecise();
    expect(erased).toHaveBeenCalledWith(2);
    const calls = core.mock.calls.length;
    await expect(source.load()).resolves.toEqual({ points: [], complete: true });
    expect(core.mock.calls).toHaveLength(calls);
    send(0);
    expect(trackWrites()).toBe(2);
    expect(watchPosition).toHaveBeenCalledTimes(2);
    send(1);
    expect(trackWrites()).toBe(3);
    watchPosition.mock.calls[1]![1]({ code: 1 } as GeolocationPositionError);
    expect(setMapSource).toHaveBeenLastCalledWith(null);
    send(1);
    expect(trackWrites()).toBe(3);
    controller.sync(true);
    controller.sync(false);
    send(2);
    expect(trackWrites()).toBe(3);
    expect(setMapSource).toHaveBeenLastCalledWith(null);
    controller.stop();
    expect(clearWatch).toHaveBeenCalledWith(17);
  });

  it('is on until switched off, and leaves the watching to a node that follows by itself', () => {
    localStorage.clear();
    expect(getWhereaboutsTrackingEnabled()).toBe(true);
    setWhereaboutsTrackingEnabled(false);
    expect(getWhereaboutsTrackingEnabled()).toBe(false);
    const watchPosition = jest.fn();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch: jest.fn() } });
    const setMapSource = jest.fn();
    const controller = new WhereaboutsTrackingController({
      core: () => (async () => ({ ok: true })) as unknown as CoreRequester, enabled: () => true, nodeFollows: () => true,
      snapshot: () => createLocationReport({ confirmed: true, selfDefined: false, sharing: true }),
      setMapSource, refreshMap: jest.fn(), isTraveler: () => false, partialText: () => '', approximateText: () => '',
      dateLabel: () => '', erased: jest.fn(), eraseFailed: jest.fn(),
    });
    controller.useNodeHost(true);
    expect(watchPosition).not.toHaveBeenCalled();
    expect(setMapSource).toHaveBeenLastCalledWith(expect.objectContaining({ load: expect.any(Function) }));
    controller.stop();
  });
});
