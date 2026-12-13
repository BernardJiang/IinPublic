/**
 * Following my GPS while the app is open (owner 2026-12-12): on the move (a car, a train) my
 * position, my public cell, my Nearby card and the map keep up, instead of staying where the app
 * was opened. Quiet places use the same reads.
 */

/** While the app is visible, a Resident on a real GPS device re-reads it this often. */
export const LOCATION_FOLLOW_MS = 30_000;

/** A new fix nearer than this to the last one is GPS jitter: nothing is redrawn or sent. */
export const LOCATION_FOLLOW_MIN_MOVE_METERS = 50;

/**
 * Re-read GPS only for a visible Resident on a real GPS device whose point was not placed by
 * hand (a test or dev build that set a fixed point keeps it). Everyone else costs no battery.
 */
export function shouldFollowGps(input: { resident: boolean; hasRealGps: boolean; visible: boolean; pinned: boolean }): boolean {
  return input.resident && input.hasRealGps && input.visible && !input.pinned;
}

/** Has the device moved far enough from `previous` for the app to take the new fix? */
export function movedEnough(
  previous: { latitude: number; longitude: number } | undefined,
  next: { latitude: number; longitude: number },
  minMeters: number = LOCATION_FOLLOW_MIN_MOVE_METERS,
): boolean {
  if (!previous) return true;
  const dLat = next.latitude - previous.latitude;
  const dLng = (next.longitude - previous.longitude) * Math.cos(((next.latitude + previous.latitude) / 2) * Math.PI / 180);
  return Math.hypot(dLat, dLng) * 111_320 >= minMeters;
}
