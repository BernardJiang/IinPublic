/** @jest-environment jsdom */

import {
  createLocationReport,
  WhereaboutsTrackingController,
} from '../../web/app/whereabouts-tracking-controller';
import type { CoreRequester } from '../../web/services/node-core-link';

const point = { latitude: 32.7157, longitude: -117.1611, accuracy: 8, timestamp: new Date() };

describe('whereabouts tracking controller', () => {
  const original = navigator.geolocation;
  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: original });
  });

  it('keeps a resident track point separate from the ordinary event location', () => {
    expect(createLocationReport({
      current: point,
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
      selfDefined: false,
      sharing: true,
    })).toEqual({
      point: { latitude: 40, longitude: point.longitude, accuracy: 8, source: 'traveler' },
    });
  });

  it('starts the watch only for the embedded Node host and exposes its bounded daily source', async () => {
    const watchPosition = jest.fn(() => 17);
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
      snapshot: () => createLocationReport({ current: point, confirmed: true, selfDefined: false, sharing: true }),
      setMapSource,
      refreshMap,
      isTraveler: () => false,
      partialText: () => 'latest only',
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
    expect(core).toHaveBeenLastCalledWith(expect.objectContaining({
      trackEnabled: true,
      trackPoint: expect.objectContaining({ source: 'gps' }),
    }));
    expect(refreshMap).toHaveBeenCalledTimes(1);
    const source = setMapSource.mock.calls.at(-1)?.[0];
    expect(source.partialText).toBe('latest only');
    expect(source.dateLabel).toBe('track day');
    await expect(source.load()).resolves.toEqual({ points: [], complete: true });
    await controller.erasePrecise();
    expect(erased).toHaveBeenCalledWith(2);
    controller.stop();
    expect(clearWatch).toHaveBeenCalledWith(17);
  });
});
