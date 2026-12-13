import { chatroomsToGeoJson } from '../../shared/chatroom-map-geojson';
import { trackGeoJson } from '../../web/ui/daily-track-map-layer';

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
    ]).features).toEqual([expect.objectContaining({ geometry: { type: 'Point', coordinates: [-117.1611, 32.7157] } })]);
  });

  it('splits lines at long gaps and displays blurred locations as separate approximate dots', () => {
    const points = [1, 2, 400_000, 400_001, 400_002, 400_003].map((when, index) => ({
      eventId: String(index), when, latitude: index, longitude: 2, precise: index !== 4,
    }));
    const { features } = trackGeoJson(points);
    expect(features.map((f) => f.geometry.type)).toEqual(['LineString', 'LineString', 'Point', 'Point']);
    expect(features[2]?.properties).toEqual({ approximate: true });
  });
});
