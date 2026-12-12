import type { UiTranslationKey } from './ui-translations';

export type LocationSharePoint = { latitude: number; longitude: number; accuracy: number };

export function currentLocationForShare(): Promise<LocationSharePoint> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Geolocation unavailable')); return; }
    navigator.geolocation.getCurrentPosition(({ coords }) => resolve({
      latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy,
    }), reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 });
  });
}

/** Obtains one point and sends only after the named recipient and point have been reviewed. */
export async function shareConversationLocation(deps: {
  peerName: string;
  current(): boolean;
  getPosition(): Promise<LocationSharePoint>;
  format(key: UiTranslationKey, values: Record<string, string | number>): string;
  text(key: UiTranslationKey): string;
  confirm(message: string): boolean;
  send(message: string): void;
  notify(message: string): void;
}): Promise<void> {
  let point: LocationSharePoint;
  try {
    point = await deps.getPosition();
    if (!Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90
      || !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180
      || !Number.isFinite(point.accuracy) || point.accuracy < 0) throw new Error('Invalid location');
  } catch {
    if (deps.current()) deps.notify(deps.text('conversationLocationUnavailable'));
    return;
  }
  if (!deps.current()) return;
  const message = deps.format('conversationLocationMessage', {
    latitude: point.latitude.toFixed(6), longitude: point.longitude.toFixed(6),
    accuracy: Math.ceil(point.accuracy),
  });
  if (!deps.confirm(deps.format('conversationLocationConfirm', { name: deps.peerName, location: message }))) return;
  if (!deps.current()) { deps.notify(deps.text('conversationLocationChanged')); return; }
  deps.send(message);
}
