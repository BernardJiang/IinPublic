/**
 * Where my public point comes from when the app needs one now: a Place's pin, or a fresh device
 * fix for a Broadcast. Pure helpers for app.ts.
 */
import type { NearbyPrivacyMode } from '../../shared/nearby-rooms';
import { publicLocationWithHysteresis, snapPublicLocation, type PublicLocation } from '../../shared/public-location';
import type { GPSCoordinate } from '../../shared/types';
import { readDeviceLocation } from '../services/encounter-location';

/** How long a Broadcast waits for a fresh location fix before using the confirmed one. */
const BROADCAST_FIX_WAIT_MS = 3_000;

/** A Place's public pin (1 km square), or null when it has none. */
export function placePinPoint(pin: { latitude?: unknown; longitude?: unknown } | null | undefined): PublicLocation | null {
  const latitude = Number(pin?.latitude);
  const longitude = Number(pin?.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? snapPublicLocation({ latitude, longitude }, 1_000) : null;
}

/**
 * A fresh fix's public square for a Broadcast. It does not wait long: the fix the app already
 * confirmed stands in (a browser's location prompt nobody answered held every Broadcast,
 * native-app/06). The same square the map and Nearby show (a fuzzy fix keeps it), not a raw re-snap.
 */
export async function freshBroadcastPoint(
  confirmed: GPSCoordinate | undefined,
  mode: NearbyPrivacyMode,
  previous: PublicLocation | null | undefined,
): Promise<PublicLocation | null> {
  try {
    const fix = await Promise.race([
      readDeviceLocation(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('no fresh fix in time')), BROADCAST_FIX_WAIT_MS)),
    ]).catch((error) => { if (confirmed) return confirmed; throw error; });
    return publicLocationWithHysteresis(fix, mode, previous);
  } catch {
    return null;
  }
}
