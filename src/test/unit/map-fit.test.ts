import { publicLocationBounds, snapPublicLocation } from '../../shared/public-location';
import { zoomAround, zoomForMeAndPeople } from '../../web/ui/map-fit';

const phone = { width: 390, height: 640 };
const me = { latitude: 32.7157, longitude: -117.1611 };

/** Where a point lies on the screen, from the middle, at a zoom (Web Mercator, 512 px world). */
function onScreen(point: { latitude: number; longitude: number }, zoom: number): { x: number; y: number } {
  const y = (latitude: number) => Math.log(Math.tan(Math.PI / 4 + latitude * Math.PI / 360)) / (2 * Math.PI);
  const scale = 512 * 2 ** zoom;
  let aside = (point.longitude - me.longitude) / 360;
  aside -= Math.round(aside);
  return { x: aside * scale, y: (y(point.latitude) - y(me.latitude)) * scale };
}

describe('the map fits everyone around me', () => {
  const square = publicLocationBounds(snapPublicLocation(me, 1_000));
  const inSquare = { latitude: (square.north + square.south) / 2, longitude: (square.east + square.west) / 2 };

  it('shows my square at about two thirds of the screen while everyone is in it', () => {
    const zoom = zoomForMeAndPeople(inSquare, square, [inSquare, inSquare], phone, 12);
    const width = (square.east - square.west) / 360 * 512 * 2 ** zoom;
    expect(width / phone.width).toBeGreaterThan(0.55);
    expect(width / phone.width).toBeLessThan(0.7);
  });

  it.each([
    ['across town', { latitude: 32.92, longitude: -117.2 }],
    ['in the next city', { latitude: 34.05, longitude: -118.24 }],
    ['on another continent, the short way round', { latitude: 35.68, longitude: 139.69 }],
  ])('zooms out just far enough for someone %s', (_where, far) => {
    const zoom = zoomForMeAndPeople(me, square, [inSquare, far], phone, 12);
    const shown = onScreen(far, zoom);
    expect(Math.abs(shown.x)).toBeLessThanOrEqual(phone.width / 2 - 39);
    expect(Math.abs(shown.y)).toBeLessThanOrEqual(phone.height / 2 - 39);
    // The smallest area that holds them: a little closer and they would touch the edge.
    const closer = onScreen(far, zoom + 0.1);
    expect(Math.abs(closer.x) > phone.width / 2 - 41 || Math.abs(closer.y) > phone.height / 2 - 41).toBe(true);
  });

  it('knows no limit without points, and falls back to the given zoom', () => {
    expect(zoomAround(me, [me], phone, 40)).toBeUndefined();
    expect(zoomForMeAndPeople(me, undefined, [me], phone, 12)).toBe(12);
  });
});
