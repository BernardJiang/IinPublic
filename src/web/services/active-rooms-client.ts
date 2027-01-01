import type { ActiveRoomSort, ActiveRoomsView } from '../../shared/active-rooms';
import { settingsStorage } from './core-storage';

/** Reads the hub's room list (shared/active-rooms.ts). */
export async function fetchActiveRooms(
  apiBase: string,
  query: { origin?: { latitude: number; longitude: number }; currentRoomId?: string; sort: ActiveRoomSort; limit: number; maxDistanceMeters?: number },
  fetchFn: typeof fetch = fetch.bind(globalThis),
): Promise<ActiveRoomsView> {
  const params = new URLSearchParams({ sort: query.sort, limit: String(query.limit) });
  if (query.origin) {
    params.set('lat', String(query.origin.latitude));
    params.set('lng', String(query.origin.longitude));
  }
  if (query.currentRoomId) params.set('current', query.currentRoomId);
  if (query.maxDistanceMeters !== undefined) params.set('maxMeters', String(query.maxDistanceMeters));
  const response = await fetchFn(`${apiBase}/api/active-rooms?${params}`);
  if (!response.ok) throw new Error(`room list failed: ${response.status}`);
  const body = await response.json() as Partial<ActiveRoomsView>;
  return {
    totalOnline: Number(body.totalOnline) || 0,
    totalRooms: Number(body.totalRooms) || 0,
    rooms: Array.isArray(body.rooms) ? body.rooms : [],
    hasMore: body.hasMore === true,
  };
}

const SORT_KEY = 'iinpublic_room_list_sort';
export type RoomListSort = ActiveRoomSort | 'recent-visit';

export function getRoomListSort(): RoomListSort {
  try {
    const saved = settingsStorage.getItem(SORT_KEY);
    if (saved === 'busiest' || saved === 'most-room' || saved === 'nearest' || saved === 'recent-visit') return saved;
  } catch { /* storage blocked */ }
  return 'nearest';
}

export function setRoomListSort(sort: RoomListSort): void {
  try {
    settingsStorage.setItem(SORT_KEY, sort);
  } catch { /* storage blocked: this session only */ }
}

let visits: { viewerId: string; times: Readonly<Record<string, number>> } | undefined;

export function setPlaceVisitTimes(viewerId: string, times: Record<string, number>): void {
  visits = { viewerId, times };
}

export function placeVisitTimes(viewerId: string | undefined): Readonly<Record<string, number>> | undefined {
  return visits && visits.viewerId === viewerId ? visits.times : undefined;
}

export type NearbyPeopleSort = 'nearest' | 'shared-tags' | 'recent-encounter';
const NEARBY_SORT_KEY = 'iinpublic_nearby_people_sort';

export function getNearbyPeopleSort(): NearbyPeopleSort {
  const value = settingsStorage.getItem(NEARBY_SORT_KEY);
  return value === 'shared-tags' || value === 'recent-encounter' ? value : 'nearest';
}

export function setNearbyPeopleSort(sort: NearbyPeopleSort): void {
  settingsStorage.setItem(NEARBY_SORT_KEY, sort);
}
