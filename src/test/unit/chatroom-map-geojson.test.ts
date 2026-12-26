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
      { eventId: 'two', when: 30_001, latitude: 32.716, longitude: -117.1608, precise: true },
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
    const points = [1, 30_000, 400_000, 430_000, 460_000, 490_000].map((when, index) => ({
      eventId: String(index), when, latitude: index / 1_000, longitude: 2, precise: index !== 4,
    }));
    const { features } = trackGeoJson(points);
    expect(features.map((f) => f.geometry.type)).toEqual(['LineString', 'LineString', 'Point', 'Point']);
    expect(features[2]?.properties).toEqual({ approximate: true });
  });

  // Two tablets after a test, 2026-12-26: straight lines over 45 km between places reported seconds apart.
  it('draws no line between two places nobody could have travelled between', () => {
    const at = (when: number, latitude: number, longitude: number, accuracy = 8) => ({ eventId: String(when), when, latitude, longitude, accuracy, precise: true });
    const town = [at(0, 32.7157, -117.1611), at(60_000, 32.7161, -117.1605)];
    const next = [at(65_000, 33.1192, -117.0864), at(125_000, 33.1196, -117.086)];
    expect(trackGeoJson([...town, ...next]).features.map((f) => f.geometry.type)).toEqual(['LineString', 'LineString']);
    // One wrong fix on the way is a dot of its own; a train at 300 km/h is still one line.
    expect(trackGeoJson([...town, next[0]!, at(70_000, 32.7165, -117.16)]).features.map((f) => f.geometry.type)).toEqual(['LineString', 'Point', 'Point']);
    expect(trackGeoJson([at(0, 32.7, -117.16), at(60_000, 32.745, -117.16)]).features.map((f) => f.geometry.type)).toEqual(['LineString']);
    // Two vague fixes seconds apart may lie far from each other without anything being wrong.
    expect(trackGeoJson([at(0, 32.7, -117.16, 600), at(5_000, 32.709, -117.16, 600)]).features.map((f) => f.geometry.type)).toEqual(['LineString']);
  });
});
