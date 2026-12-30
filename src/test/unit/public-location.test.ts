import {
  PUBLIC_LOCATION_MIN_METERS,
  isPublicLocation,
  parsePublicLocationRegion,
  publicLocationContains,
  publicLocationFor,
  publicLocationPrecisionMeters,
  publicLocationRegion,
  publicLocationWithHysteresis,
  snapPublicLocation,
  publicLocationBounds,
} from '../../shared/public-location';
import { DEFAULT_NEARBY_PUBLIC_MODE } from '../../shared/nearby-rooms';

const SD = { latitude: 32.715738, longitude: -117.161084 };
const metersBetween = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) =>
  Math.hypot((a.latitude - b.latitude) * 111_320, (a.longitude - b.longitude) * 111_320 * Math.cos((a.latitude * Math.PI) / 180));

describe('public location', () => {
  it('publishes the selected 400 m minimum, follows coarser settings, and publishes nothing for private ones', () => {
    expect(publicLocationPrecisionMeters('close-nearby')).toBe(PUBLIC_LOCATION_MIN_METERS);
    expect(publicLocationPrecisionMeters('neighborhood')).toBe(1_000);
    expect(publicLocationPrecisionMeters('district')).toBe(3_000);
    expect(publicLocationPrecisionMeters('citywide')).toBe(10_000);
    expect(publicLocationPrecisionMeters('regional')).toBe(50_000);
    expect(publicLocationPrecisionMeters('contacts-only')).toBeNull();
    expect(publicLocationPrecisionMeters('location-off')).toBeNull();
    // A vague fix moves up a grid, never down.
    expect(publicLocationPrecisionMeters('neighborhood', 900)).toBe(3_000);
    expect(publicLocationPrecisionMeters('district', 2_000)).toBe(10_000);
    expect(publicLocationFor({ ...SD, accuracy: 10 }, 'location-off')).toBeNull();
  });

  // Android and Google Play: an area under 3 km² is a precise location. Everyone starts with an approximate one.
  it('starts with a square that counts as an approximate location, wherever it is', () => {
    const precision = publicLocationPrecisionMeters(DEFAULT_NEARBY_PUBLIC_MODE)!;
    for (const latitude of [0, 32.7157, 51.5074, -33.8688, 69.6492]) {
      const { west, south, east, north } = publicLocationBounds(snapPublicLocation({ latitude, longitude: 10 }, precision));
      const height = (north - south) * 111.32;
      const width = (east - west) * 111.32 * Math.cos((latitude * Math.PI) / 180);
      expect(height * width).toBeGreaterThan(3);
    }
  });

  it('uses the viewer cell as an exact, potentially asymmetric containment boundary', () => {
    const regionalViewer = snapPublicLocation(SD, 50_000);
    const closeCandidate = snapPublicLocation({
      latitude: regionalViewer.latitude + 0.01,
      longitude: regionalViewer.longitude,
    }, 400);
    const outside = snapPublicLocation({
      latitude: regionalViewer.latitude + 0.6,
      longitude: regionalViewer.longitude,
    }, 400);
    expect(publicLocationContains(regionalViewer, closeCandidate)).toBe(true);
    expect(publicLocationContains(regionalViewer, outside)).toBe(false);
    expect(publicLocationContains(closeCandidate, regionalViewer)).toBe(false);
  });

  it('gives everyone in one square exactly the same point, never the exact fix', () => {
    const snapped = snapPublicLocation(SD, 1_000);
    const nearby = snapPublicLocation({ latitude: snapped.latitude + 0.003, longitude: snapped.longitude - 0.003 }, 1_000);
    expect(nearby).toEqual(snapped);
    expect(snapped).not.toEqual(expect.objectContaining(SD));
    expect(metersBetween(snapped, SD)).toBeLessThanOrEqual(Math.SQRT2 * 500 + 1);
    expect(metersBetween(snapPublicLocation(SD, 50_000), SD)).toBeLessThanOrEqual(Math.SQRT2 * 25_000 + 1);
  });

  it('accepts only grid centres, so a receiver can reject a raw coordinate', () => {
    const snapped = snapPublicLocation(SD, 1_000);
    expect(isPublicLocation(snapped)).toBe(true);
    expect(snapPublicLocation(snapped, 1_000)).toEqual(snapped);
    expect(isPublicLocation({ ...SD, precisionMeters: 1_000 })).toBe(false);
    expect(isPublicLocation({ ...snapped, precisionMeters: 400 })).toBe(false);
  });

  it('round-trips through the users/<id>/location region form', () => {
    const snapped = snapPublicLocation(SD, 10_000);
    expect(parsePublicLocationRegion(publicLocationRegion(snapped))).toEqual(snapped);
    expect(parsePublicLocationRegion(`cell_${SD.latitude}_${SD.longitude}_1000`)).toBeNull();
  });

  it('keeps the old square until the device is 15% of a square past its edge', () => {
    const previous = snapPublicLocation(SD, 1_000);
    const halfLatitude = 1_000 / 111_320 / 2;
    const justOver = { latitude: previous.latitude + halfLatitude * 1.2, longitude: previous.longitude };
    const wellOver = { latitude: previous.latitude + halfLatitude * 1.5, longitude: previous.longitude };
    expect(snapPublicLocation(justOver, 1_000)).not.toEqual(previous);
    expect(publicLocationWithHysteresis(justOver, 'neighborhood', previous)).toEqual(previous);
    expect(publicLocationWithHysteresis(wellOver, 'neighborhood', previous)).toEqual(snapPublicLocation(wellOver, 1_000));
    // A changed setting always takes effect at once.
    expect(publicLocationWithHysteresis(justOver, 'citywide', previous)?.precisionMeters).toBe(10_000);
    expect(publicLocationWithHysteresis(justOver, 'location-off', previous)).toBeNull();
  });

  // OPEN-81 walk 2026-12-13: the P30's fixes alternated between ~20 m and ~600 m accuracy; each poor
  // one moved it to a 10 km square centred 5 km west, so the people next to it fell outside its area.
  it('keeps the finer square while a less accurate fix still agrees with it', () => {
    const home = { latitude: 37.7694, longitude: -122.48 };
    const previous = snapPublicLocation(home, 1_000);
    const fuzzy = { latitude: home.latitude + 0.002, longitude: home.longitude - 0.003, accuracy: 600 };
    expect(publicLocationFor(fuzzy, 'neighborhood')?.precisionMeters).toBe(3_000);
    expect(publicLocationWithHysteresis(fuzzy, 'neighborhood', previous)).toEqual(previous);

    // A fuzzy fix that rules the square out (moved well beyond its uncertainty) switches.
    const away = { latitude: home.latitude + 0.05, longitude: home.longitude, accuracy: 600 };
    expect(metersBetween(away, previous)).toBeGreaterThan(5_000);
    expect(publicLocationWithHysteresis(away, 'neighborhood', previous)).toEqual(publicLocationFor(away, 'neighborhood'));
    // A coarser setting is never held back, and a fix without accuracy is taken as it is.
    expect(publicLocationWithHysteresis(fuzzy, 'citywide', previous)?.precisionMeters).toBe(10_000);
    expect(publicLocationWithHysteresis({ latitude: fuzzy.latitude, longitude: fuzzy.longitude }, 'neighborhood', previous)?.precisionMeters).toBe(1_000);
  });
});
