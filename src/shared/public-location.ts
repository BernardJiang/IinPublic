import { nearbyBasePrecisionMeters, isNearbyPublicMode, type NearbyPrivacyMode } from './nearby-rooms';

/**
 * The one place a device's location becomes something other people can see: the map dot,
 * `users/<id>/location`, and a Talk's `authorLocation` all use this snapped point.
 *
 * Automatic publication replaces the exact fix with the centre of a grid square at least
 * PUBLIC_LOCATION_MIN_METERS wide (coarser when the user's privacy setting or GPS accuracy is
 * coarser), so everyone in one square publishes exactly the same point. A snapped point re-snaps
 * to itself, which lets a receiver reject any point that is not a grid centre.
 */
export const PUBLIC_LOCATION_MIN_METERS = 400;
/** Allowed public grid sizes. The selected size is also the viewer's exact Nearby area. */
export const PUBLIC_LOCATION_PRECISIONS = [400, 1_000, 3_000, 10_000, 50_000] as const;
export type PublicLocationPrecision = (typeof PUBLIC_LOCATION_PRECISIONS)[number];

export type PublicLocation = {
  latitude: number;
  longitude: number;
  precisionMeters: PublicLocationPrecision;
};

const METERS_PER_DEGREE = 111_320;
const MAX_LATITUDE = 85;
const DECIMALS = 1e6;

/**
 * Grid size to publish for this privacy setting, or null when nothing may be published
 * (Contacts only, Location off). Poor GPS accuracy moves up to a coarser grid, never finer.
 */
export function publicLocationPrecisionMeters(
  mode: NearbyPrivacyMode,
  accuracyMeters?: number,
): PublicLocationPrecision | null {
  if (!isNearbyPublicMode(mode)) return null;
  const accuracyFloor = Number.isFinite(accuracyMeters) && accuracyMeters! > 0 ? accuracyMeters! * 2 : 0;
  const wanted = Math.max(PUBLIC_LOCATION_MIN_METERS, nearbyBasePrecisionMeters(mode), accuracyFloor);
  return PUBLIC_LOCATION_PRECISIONS.find((size) => size >= wanted) ?? PUBLIC_LOCATION_PRECISIONS.at(-1)!;
}

const round = (value: number) => Math.round(value * DECIMALS) / DECIMALS;

/**
 * Snap to the centre of the grid square containing `point`. Rows are `precision` metres of
 * latitude; each row's longitude step uses the row's centre latitude, so squares stay roughly
 * `precision` wide on the ground and the result is deterministic.
 */
export function snapPublicLocation(
  point: { latitude: number; longitude: number },
  precisionMeters: PublicLocationPrecision,
): PublicLocation {
  if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
    throw new Error('public location needs finite coordinates');
  }
  const latitude = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, point.latitude));
  const longitude = ((((point.longitude + 180) % 360) + 360) % 360) - 180;
  const latStep = precisionMeters / METERS_PER_DEGREE;
  const row = Math.floor(latitude / latStep);
  const snappedLatitude = (row + 0.5) * latStep;
  const lonStep = Math.min(360, precisionMeters / (METERS_PER_DEGREE * Math.cos((snappedLatitude * Math.PI) / 180)));
  const column = Math.floor((longitude + 180) / lonStep);
  const snappedLongitude = -180 + (column + 0.5) * lonStep;
  return {
    latitude: round(snappedLatitude),
    longitude: round(Math.min(180, snappedLongitude)),
    precisionMeters,
  };
}

/** The point to publish for this device, or null when its setting publishes nothing. */
export function publicLocationFor(
  location: { latitude: number; longitude: number; accuracy?: number },
  mode: NearbyPrivacyMode,
): PublicLocation | null {
  const precision = publicLocationPrecisionMeters(mode, location.accuracy);
  return precision === null ? null : snapPublicLocation(location, precision);
}

/** Stay in the previous square until this far (as a share of the square) past its edge. */
export const PUBLIC_LOCATION_HYSTERESIS_RATIO = 0.15;

/**
 * Like `publicLocationFor`, but keeps the previously published square while the device is still
 * within 15% of a square beyond its edge. Without this, the instant a dot jumps to the next
 * square would reveal that its owner is right at that edge, and jitter there would repeat it.
 */
export function publicLocationWithHysteresis(
  location: { latitude: number; longitude: number; accuracy?: number },
  mode: NearbyPrivacyMode,
  previous: PublicLocation | null | undefined,
): PublicLocation | null {
  const next = publicLocationFor(location, mode);
  if (!next || !previous) return next;
  if (next.precisionMeters > previous.precisionMeters) {
    return keepsFinerSquare(location, mode, previous) ? previous : next;
  }
  if (previous.precisionMeters !== next.precisionMeters) return next;
  const latHalf = (previous.precisionMeters / METERS_PER_DEGREE) / 2;
  const lonHalf = Math.min(180, previous.precisionMeters / (METERS_PER_DEGREE * Math.cos((previous.latitude * Math.PI) / 180))) / 2;
  const slack = 1 + 2 * PUBLIC_LOCATION_HYSTERESIS_RATIO;
  const withinLatitude = Math.abs(location.latitude - previous.latitude) <= latHalf * slack;
  const longitudeGap = Math.abs(((((location.longitude - previous.longitude) + 540) % 360) - 180));
  return withinLatitude && longitudeGap <= lonHalf * slack ? previous : next;
}

/**
 * A fix that is only less accurate than the last one asks for a coarser square, whose centre can be
 * kilometres away (OPEN-81 walk 2026-12-13: a P30 flipped between its 1 km square and a 10 km one
 * centred 5 km west, so its map area jumped away from the people beside it). Keep the finer square
 * while the setting still allows it and the fuzzy fix does not contradict it: the square lies within
 * the fix's own uncertainty. A real move away, or a coarser setting, still switches.
 */
function keepsFinerSquare(
  location: { latitude: number; longitude: number; accuracy?: number },
  mode: NearbyPrivacyMode,
  previous: PublicLocation,
): boolean {
  const allowed = publicLocationPrecisionMeters(mode);
  if (allowed === null || previous.precisionMeters < allowed) return false;
  const accuracy = Number(location.accuracy);
  if (!Number.isFinite(accuracy) || accuracy <= 0) return false;
  const northMeters = (location.latitude - previous.latitude) * METERS_PER_DEGREE;
  const longitudeGap = ((((location.longitude - previous.longitude) + 540) % 360) - 180);
  const eastMeters = longitudeGap * METERS_PER_DEGREE * Math.cos((previous.latitude * Math.PI) / 180);
  const halfDiagonal = previous.precisionMeters / Math.SQRT2;
  return Math.hypot(northMeters, eastMeters) <= accuracy + halfDiagonal;
}

/** True when `value` is exactly a grid centre at an allowed precision (what a sender must send). */
export function isPublicLocation(value: unknown): value is PublicLocation {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PublicLocation>;
  if (!PUBLIC_LOCATION_PRECISIONS.includes(candidate.precisionMeters as PublicLocationPrecision)
    || !Number.isFinite(candidate.latitude)
    || !Number.isFinite(candidate.longitude)
    || Math.abs(candidate.latitude!) > MAX_LATITUDE
    || Math.abs(candidate.longitude!) > 180) return false;
  const again = snapPublicLocation(candidate as PublicLocation, candidate.precisionMeters as PublicLocationPrecision);
  return again.latitude === candidate.latitude && again.longitude === candidate.longitude;
}

/**
 * Someone else's location as this device keeps and shows it: never finer than the public grid
 * (owner 2026-12-14: the app holds my own precise location, never anyone else's). A point that is
 * a grid centre at an allowed precision (what an honest sender sends) is kept; any other point,
 * from a modified sender, is snapped to the finest public square. Not a point: undefined.
 */
export function receivedPublicPoint(value: unknown): { latitude: number; longitude: number } | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { latitude, longitude } = value as { latitude?: unknown; longitude?: unknown };
  if (typeof latitude !== 'number' || typeof longitude !== 'number' || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || Math.abs(latitude) > MAX_LATITUDE || Math.abs(longitude) > 180) return undefined;
  for (const precision of PUBLIC_LOCATION_PRECISIONS) {
    const centre = snapPublicLocation({ latitude, longitude }, precision);
    if (centre.latitude === latitude && centre.longitude === longitude) return { latitude, longitude };
  }
  const snapped = snapPublicLocation({ latitude, longitude }, PUBLIC_LOCATION_MIN_METERS);
  return { latitude: snapped.latitude, longitude: snapped.longitude };
}

/** Geographic bounds of a published cell; longitude stays unwrapped for map rendering. */
export function publicLocationBounds(point: PublicLocation): { west: number; south: number; east: number; north: number } {
  const latHalf = point.precisionMeters / METERS_PER_DEGREE / 2;
  const lonHalf = Math.min(180, point.precisionMeters / (METERS_PER_DEGREE * Math.cos(point.latitude * Math.PI / 180))) / 2;
  return { west: point.longitude - lonHalf, south: point.latitude - latHalf, east: point.longitude + lonHalf, north: point.latitude + latHalf };
}

/**
 * Is another published point inside the viewer's selected blurred cell?
 *
 * Nearby is deliberately viewer-relative: the viewer's precision defines the rectangle while the
 * candidate contributes only its own already-blurred public point. Different precision choices can
 * therefore produce asymmetric answers. Longitude wraps across the antimeridian.
 */
export function publicLocationContains(viewer: PublicLocation, candidate: PublicLocation): boolean {
  const latHalf = (viewer.precisionMeters / METERS_PER_DEGREE) / 2;
  if (Math.abs(candidate.latitude - viewer.latitude) > latHalf) return false;
  const lonHalf = Math.min(
    180,
    viewer.precisionMeters / (METERS_PER_DEGREE * Math.cos((viewer.latitude * Math.PI) / 180)),
  ) / 2;
  const longitudeGap = Math.abs(((((candidate.longitude - viewer.longitude) + 540) % 360) - 180));
  return longitudeGap <= lonHalf;
}

const REGION_PATTERN = /^cell_(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?)_(\d+)$/;

/** `users/<id>/location.region` form of a public point. */
export function publicLocationRegion(location: PublicLocation): string {
  return `cell_${location.latitude}_${location.longitude}_${location.precisionMeters}`;
}

export function parsePublicLocationRegion(region: string): PublicLocation | null {
  const match = REGION_PATTERN.exec(String(region || ''));
  if (!match) return null;
  const candidate = { latitude: Number(match[1]), longitude: Number(match[2]), precisionMeters: Number(match[3]) };
  return isPublicLocation(candidate) ? candidate : null;
}
