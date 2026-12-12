/** @jest-environment jsdom */

import { chatroomsToGeoJson } from '../../shared/chatroom-map-geojson';
import { DailyTrackMapLayer, trackGeoJson } from '../../web/ui/daily-track-map-layer';

describe('chatroom map GeoJSON', () => {
  it('converts located rooms to point features with longitude-first coordinates', () => {
    const collection = chatroomsToGeoJson(
      [
        {
          id: 'coffee',
          name: 'Coffee discussion',
          icon: '☕',
          memberCount: 4,
          visitCount: 12,
          uniqueVisitorCount: 7,
          location: { latitude: 32.7157, longitude: -117.1611 },
        },
      ],
      'coffee',
    );

    expect(collection).toEqual({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'coffee',
          geometry: { type: 'Point', coordinates: [-117.1611, 32.7157] },
          properties: {
            chatroomId: 'coffee',
            name: 'Coffee discussion',
            icon: '☕',
            memberCount: 4,
            visitCount: 12,
            uniqueVisitorCount: 7,
            current: true,
          },
        },
      ],
    });
  });

  it('omits rooms without public coordinates and rejects invalid coordinates', () => {
    const collection = chatroomsToGeoJson([
      {
        id: 'private-room',
        name: 'Private room',
        icon: '💬',
        memberCount: 0,
        visitCount: 0,
        uniqueVisitorCount: 0,
      },
      {
        id: 'invalid-room',
        name: 'Invalid room',
        icon: '💬',
        memberCount: 0,
        visitCount: 0,
        uniqueVisitorCount: 0,
        location: { latitude: 91, longitude: 0 },
      },
    ]);

    expect(collection.features).toEqual([]);
  });
});

describe('daily track GeoJSON', () => {
  it('draws an ordered longitude-first line once two points are available', () => {
    expect(trackGeoJson([
      { eventId: 'one', when: 1, latitude: 32.7157, longitude: -117.1611, precise: true },
      { eventId: 'two', when: 2, latitude: 32.716, longitude: -117.1608, precise: true },
    ])).toEqual({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [[-117.1611, 32.7157], [-117.1608, 32.716]],
        },
      }],
    });
  });

  it('does not invent a route for a single point', () => {
    expect(trackGeoJson([
      { eventId: 'one', when: 1, latitude: 32.7157, longitude: -117.1611, precise: true },
    ]).features).toEqual([]);
  });

  it('visibly labels a bounded partial result', async () => {
    const setData = jest.fn();
    const map = {
      addSource: jest.fn(),
      addLayer: jest.fn(),
      getSource: jest.fn(() => ({ setData })),
    } as unknown as import('maplibre-gl').Map;
    const container = document.createElement('div');
    const layer = new DailyTrackMapLayer(map, container);
    const load = jest.fn(async () => ({
      complete: false,
      points: [
        { eventId: 'one', when: 1, latitude: 1, longitude: 2, precise: true },
        { eventId: 'two', when: 2, latitude: 3, longitude: 4, precise: true },
      ],
    }));
    layer.install();
    await layer.sync({
      partialText: 'Latest points only',
      dateLabel: 'Track date',
      load,
    }, true);
    expect(setData).toHaveBeenCalled();
    expect(container.dataset.trackCoverage).toBe('partial');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Latest points only');
    const date = container.querySelector<HTMLInputElement>('.chatroom-map-track-date')!;
    expect(date.getAttribute('aria-label')).toBe('Track date');
    date.value = '2026-12-10';
    date.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(load).toHaveBeenLastCalledWith(
      new Date(2026, 11, 10).getTime(),
      new Date(2026, 11, 11).getTime(),
    );
  });
});
