import { CROWD_COLORS, MAP_COLORS } from './map-colors';
import { isNearbyRoomId } from '../../shared/nearby-rooms';
import type { FlatChatroomNode } from '../../shared/chatroom-hierarchy';
import { CONFIG } from '../../shared/config';
import { isPlaceRoomId } from '../../shared/place-rooms';
import {
  chatroomsToGeoJson,
  type ChatroomMapFeatureProperties,
} from '../../shared/chatroom-map-geojson';
import type { MapBounds, MapDensityCell, MapPresenceDot, MapSquareCount } from '../../shared/map-dots';
import { publicLocationBounds, type PublicLocation } from '../../shared/public-location';
import {
  getChatroomMapLocation,
  type ChatroomMapLocation,
} from '../../shared/chatroom-map-locations';
import { MapBroadcastEffects, type MapBroadcastEvent, type MapEffectAnchors } from './map-broadcast-effects';
import { cardAnchor, clearSelection, markLinePanel, showSelection } from './map-card-room';
import { MapTalkConnections, type MapTalkConnection } from './map-talk-connections';
import { layoutMapUsers, layoutVisitedAreas, selfMapPosition, type UserDotGroup } from './map-user-layout';
import { VISITED_ICON, visitedCityMarkers } from './map-visited-city';
import { zoomForMeAndPeople } from './map-fit';
import { PEOPLE_ICON, peopleListElement, type MapPeopleSource } from './map-people';
import { avatarMarksHtml } from './avatar-marks';
import { hideTransientMapHint, showTransientMapHint } from './transient-map-hint';
import { loadMapLibre } from './maplibre-loader';
import { hasLayoutBox, pauseMapWhileHidden } from './map-frame-control';
import { keepMapView, readSavedMapView, removeMapCover, untilQuiet, WORLD_CENTER, WORLD_ZOOM } from './map-view-cover';
import { DailyTrackMapLayer, type MapDailyTrackSource } from './daily-track-map-layer';
export { loadMapLibre };
export { groupUserDots } from './map-user-layout';

type MapLibre = typeof import('maplibre-gl');
type MapLibreMap = import('maplibre-gl').Map;
type MapLibreMarker = import('maplibre-gl').Marker;

export type ChatroomMapRoom = FlatChatroomNode & {
  memberCount: number;
  visitCount: number;
  uniqueVisitorCount: number;
  /** Public room-level coordinate; never a member/user coordinate. */
  location?: ChatroomMapLocation;
};

type ChatroomMapOptions = {
  container: HTMLElement;
  rooms: ReadonlyArray<ChatroomMapRoom>;
  currentChatroom: string;
  openChatroom: (chatroomId: string) => void;
  /** Tap empty map space to preview and deliberately travel to Nearby around that point. */
  selectNearbyPoint?: (location: ChatroomMapLocation) => void;
  nearbyPointTitle?: string;
  nearbyPointAction?: string;
  mapLoadFailedText: string;
  /** Label of the "center on me" button under the zoom buttons. */
  locateSelfText?: string;
  membersText: (count: number) => string;
  visitsText: (count: number) => string;
  /** People on the map: a star for me, green for my Nearby list, heat for the crowd. */
  userDots?: MapUserDots;
  /** Incremented only when the person deliberately enters Map view, not on live-data refreshes. */
  userLegendHintSession?: number;
  /** Where a tap on my star, a person or a crowd leads. */
  people?: MapPeopleSource;
  broadcastEvents?: readonly MapBroadcastEvent[]; dailyTrack?: MapDailyTrackSource;
};

export type { MapPeopleSource } from './map-people';

/** Published points and viewport loader, plus an optional device-only fix for my own marker. */
export type MapUserDotSource = {
  selfPoint?: PublicLocation;
  /** Local display only. Never supplied to the hub or another user. */
  selfGpsPoint?: ChatroomMapLocation;
  selfTraveler?: boolean;
  /** Where the people on my Nearby list are: the map fits itself to them (§3.7). */
  listPoints?: () => ReadonlyArray<{ latitude: number; longitude: number }>;
  /** Same for the cities in which someone once appeared; they count only while my list is empty. */
  visitedPoints?: () => ReadonlyArray<{ latitude: number; longitude: number }>;
  /**
   * Counted by my Nearby audience although not on my current page (OPEN-86 E3): green like the
   * people on it. Everyone else in view is yellow.
   */
  isCandidate?: (dot: MapPresenceDot) => boolean;
  load: (bounds: MapBounds) => Promise<LoadedPeople>;
};

type MapUserDotTextKey =
  | 'mapUserSelf' | 'mapUserRoomOne' | 'mapUserRoomMany' | 'mapUserOtherOne' | 'mapUserOtherMany'
  | 'chatroomTraveler' | 'answeredByTheirChatbot' | 'mapUserLegendSelf' | 'mapUserLegendRoom' | 'mapUserLegendOther' | 'mapVisitedCity'
  | 'mapBroadcastOutgoing' | 'mapBroadcastIncoming';

/** Combine the app's source with my id, my room roster (= green) and the UI text. */
export function createMapUserDots(
  source: MapUserDotSource,
  selfUserId: string,
  roomMembers: ReadonlyArray<{ userId: string; isTraveler?: boolean }>,
  t: (key: MapUserDotTextKey) => string,
): MapUserDots {
  const travelerIds = new Set(roomMembers.filter((member) => member.isTraveler).map((member) => member.userId));
  const count = (one: MapUserDotTextKey, many: MapUserDotTextKey) => (n: number) =>
    n === 1 ? t(one) : t(many).replace('{count}', String(n));
  return {
    selfUserId,
    ...(source.selfPoint ? { selfPoint: source.selfPoint } : {}),
    ...(source.selfGpsPoint ? { selfGpsPoint: source.selfGpsPoint } : {}),
    selfTraveler: source.selfTraveler === true,
    ...(source.listPoints ? { listPoints: source.listPoints } : {}),
    ...(source.visitedPoints ? { visitedPoints: source.visitedPoints } : {}),
    ...(source.isCandidate ? { isCandidate: source.isCandidate } : {}),
    roomMemberIds: new Set(roomMembers.map((member) => member.userId)),
    roomTravelerIds: travelerIds,
    load: source.load,
    selfText: t('mapUserSelf'),
    avatarMarks: (userId) => avatarMarksHtml(userId, t, { traveler: travelerIds.has(userId) }),
    roomText: count('mapUserRoomOne', 'mapUserRoomMany'),
    otherText: count('mapUserOtherOne', 'mapUserOtherMany'),
    broadcastText: { outgoing: t('mapBroadcastOutgoing'), incoming: t('mapBroadcastIncoming') },
    legendText: { self: t('mapUserLegendSelf'), room: t('mapUserLegendRoom'), other: t('mapUserLegendOther'), visited: t('mapVisitedCity') },
  };
}

export type MapUserDots = {
  selfUserId: string;
  /** My published snapped point defines the blurred box and what others see of me. */
  selfPoint?: PublicLocation;
  /** Local display only. Never supplied to the hub or another user. */
  selfGpsPoint?: ChatroomMapLocation;
  selfTraveler?: boolean;
  listPoints?: () => ReadonlyArray<{ latitude: number; longitude: number }>;
  visitedPoints?: () => ReadonlyArray<{ latitude: number; longitude: number }>;
  /** Current room roster: these users can exchange Talks with me. */
  roomMemberIds: ReadonlySet<string>;
  matchCounts?: ReadonlyMap<string, number>;
  talkIdsByPeer?: ReadonlyMap<string, readonly string[]>;
  roomTravelerIds?: ReadonlySet<string>;
  isCandidate?: (dot: MapPresenceDot) => boolean;
  load: (bounds: MapBounds) => Promise<LoadedPeople>;
  selfText: string;
  /** ✈ and 🤖 on the avatar of a person in the list of names. */
  avatarMarks: (userId: string) => string;
  roomText: (count: number) => string;
  otherText: (count: number) => string;
  legendText: { self: string; room: string; other: string; visited: string };
  broadcastText?: { outgoing: string; incoming: string };
};

type MapState = {
  map: MapLibreMap;
  markers: MapLibreMarker[];
  selectionMarker?: MapLibreMarker | undefined;
  /** Room id plus its Nearby area's scale at the last focus. */
  focusedChatroom: string;
  loaded: boolean;
  options: ChatroomMapOptions;
  ready: Promise<void>;
  userDotMarkers: MapLibreMarker[];
  userDotGroups?: UserDotGroup[];
  broadcastEffects?: MapBroadcastEffects;
  talkConnections?: MapTalkConnections; dailyTrackLayer: DailyTrackMapLayer;
  userDotTimer?: ReturnType<typeof setTimeout> | undefined;
  userDotRequest: number;
  /** Last dot query, reused for the same view for USER_DOT_REUSE_MS (the list re-renders often). */
  /** City marks drawn now: the legend explains them only then. */
  visitedCount?: number;
  userDotCache?: { key: string; at: number } & LoadedPeople;
  /** The room has no place of its own and my position was not known yet when it was focused. */
  awaitingSelfCenter: boolean;
  /** Until then a map that opened on my last view stays there while my list and position load. */
  keepSavedViewUntil: number;
  /** Nearby was focused before my list had anyone: fit to the list once it does. */
  awaitingListFit?: boolean;
  /** Where I was when the view was last fitted or centred on me ([lng, lat]). */
  framedSelf?: [number, number] | undefined;
  /** My list's points when the view was last fitted to it. */
  framedList?: string | undefined;
  /** The user panned or zoomed by hand since the last fit: the view no longer refits on its own. */
  movedByHand?: boolean;
  /** Dropped because the user left before it had loaded. */
  abandoned?: boolean;
  /** My public cell when the view was last fitted: entering another cell refits it. */
  framedCell?: string | undefined;
  /** Zoom that fits my current room; "center on me" returns to it. */
  roomZoom?: number | undefined;
  /**
   * What the room markers, the room source and the people layer were last built from. The room
   * list re-renders the map often and MapLibre fires `sourcedata`/`idle` on every tile; rebuilding
   * every DOM marker each time kept a phone's WebView busy with the map open (OPEN-73).
   */
  markerSignature?: string | undefined;
  sourceSignature?: string | undefined;
  userDotSignature?: string | undefined;
};

/** A room with no area of its own (Contacts only, custom rooms) shows my neighbourhood. */
const SELF_ZOOM = 12;

const SOURCE_ID = 'iinpublic-chatrooms';
const CLUSTER_LAYER_ID = 'iinpublic-chatroom-clusters';
const ROOM_LAYER_ID = 'iinpublic-chatroom-points';
const USER_DENSITY_SOURCE_ID = 'iinpublic-user-density';
const USER_REGION_SOURCE_ID = 'iinpublic-user-region';
const stateByContainer = new WeakMap<HTMLElement, MapState>();

function directRoomLocation(room: ChatroomMapRoom): ChatroomMapLocation | undefined {
  return room.location ?? getChatroomMapLocation(room.id);
}

function roomLocation(
  room: ChatroomMapRoom,
  rooms: ReadonlyArray<ChatroomMapRoom>,
): ChatroomMapLocation | undefined {
  if (room.id === 'global') return { latitude: 20, longitude: 0 };
  const direct = directRoomLocation(room);
  if (direct) return direct;

  const childrenByParent = new Map<string, ChatroomMapRoom[]>();
  rooms.forEach((candidate) => {
    if (!candidate.parentId) return;
    const children = childrenByParent.get(candidate.parentId) || [];
    children.push(candidate);
    childrenByParent.set(candidate.parentId, children);
  });

  const descendantLocations: ChatroomMapLocation[] = [];
  const collect = (parentId: string): void => {
    (childrenByParent.get(parentId) || []).forEach((child) => {
      const location = directRoomLocation(child);
      if (location) descendantLocations.push(location);
      else collect(child.id);
    });
  };
  collect(room.id);
  if (descendantLocations.length === 0) return undefined;

  return {
    latitude:
      descendantLocations.reduce((sum, point) => sum + point.latitude, 0) /
      descendantLocations.length,
    longitude:
      descendantLocations.reduce((sum, point) => sum + point.longitude, 0) /
      descendantLocations.length,
  };
}

const KEEP_SAVED_VIEW_MS = 8_000;

/** Focus zoom for a room pin by its tree level (Places sit at the finest level). */
function zoomForRoom(room: FlatChatroomNode | undefined): number {
  if (!room) return 2;
  return [2, 2.5, 4, 6, 9][Math.min(room.level, 4)] || 9;
}

function handleMapTap(maplibre: MapLibre, state: MapState, latitude: number, longitude: number): void {
  clearSelection(state);
  state.talkConnections?.select();
  if (state.options.selectNearbyPoint) selectNearbyPoint(maplibre, state, { latitude, longitude });
}

/** A card at a point, opening towards the middle of the map so that no edge cuts it off. */
function showCard(maplibre: MapLibre, state: MapState, element: HTMLElement, at: ChatroomMapLocation, offset: readonly [number, number] = [0, 0]): void {
  const { x, y } = state.map.project([at.longitude, at.latitude]);
  const { width, height } = state.map.getContainer().getBoundingClientRect();
  const { anchor, shift } = cardAnchor({ x: x + offset[0], y: y + offset[1] }, { width, height });
  showSelection(state, new maplibre.Marker({ element, anchor, offset: [offset[0], offset[1] + shift] })
    .setLngLat([at.longitude, at.latitude]).addTo(state.map));
}

/** The people behind one icon who share a point, so no zoom can separate them: their names. */
function showPeopleList(maplibre: MapLibre, state: MapState, group: UserDotGroup, people: MapPeopleSource): void {
  clearSelection(state);
  const list = peopleListElement(group.userIds.map((userId) => ({
    userId,
    stageName: personName(people, userId),
    matchCount: state.options.userDots?.matchCounts?.get(userId) ?? 0,
    marksHtml: state.options.userDots?.avatarMarks(userId) ?? '',
  })), (userId, name) => openPerson(state, people, userId, name));
  showCard(maplibre, state, list, group.displayPoint ?? group, group.offset);
}

function personName(people: MapPeopleSource, userId: string): string {
  return people.stageName(userId) ?? userId.slice(0, 8);
}

function openPerson(state: MapState, people: MapPeopleSource, userId: string, name: string): void {
  clearSelection(state);
  state.awaitingListFit = false;
  people.openPerson(userId, name);
}

/** What a tap on this icon does; undefined for a source without people to open. */
function tapOnPeople(maplibre: MapLibre, state: MapState, group: UserDotGroup): (() => void) | undefined {
  const people = state.options.people;
  if (!people) return undefined;
  if (group.kind === 'self') return () => { clearSelection(state); state.awaitingListFit = false; people.openMe(); };
  if (group.count === 1 && group.userIds.length === 1) {
    return () => openPerson(state, people, group.userIds[0]!, personName(people, group.userIds[0]!));
  }
  return () => {
    state.awaitingListFit = false;
    const area = group.opensAt;
    const camera = area ? state.map.cameraForBounds([[area.west, area.south], [area.east, area.north]], { padding: 60, maxZoom: 17 }) : undefined;
    // Closer only: people a few steps apart at the closest zoom are listed, like people at one point.
    if (camera?.center && (camera.zoom ?? 0) > state.map.getZoom() + 0.5) {
      clearSelection(state);
      state.movedByHand = true;
      state.map.easeTo({ center: camera.center, zoom: camera.zoom! });
    } else if (group.userIds.length) showPeopleList(maplibre, state, group, people);
  };
}

/** Preview a map point as a flat Nearby destination; no internal tile or room id is exposed. */
function selectNearbyPoint(
  maplibre: MapLibre,
  state: MapState,
  location: ChatroomMapLocation,
): void {
  clearSelection(state);
  const card = document.createElement('div');
  card.className = 'chatroom-map-tile-card';
  card.dataset.testid = 'map-nearby-point-card';
  card.setAttribute('data-testid', 'map-nearby-point-card');
  const name = document.createElement('strong');
  name.textContent = state.options.nearbyPointTitle ?? 'Nearby here';
  const enter = document.createElement('button');
  enter.type = 'button';
  enter.className = 'chatroom-map-tile-enter';
  enter.setAttribute('data-testid', 'map-nearby-point-enter');
  enter.textContent = state.options.nearbyPointAction ?? 'Join as traveler';
  enter.addEventListener('click', (event) => {
    event.stopPropagation();
    clearSelection(state);
    state.options.selectNearbyPoint?.(location);
  });
  card.addEventListener('click', (event) => event.stopPropagation());
  card.append(name, enter);
  showCard(maplibre, state, card, location);
}

function tooltipElement(options: ChatroomMapOptions, room: ChatroomMapRoom): HTMLElement {
  const tooltip = document.createElement('span');
  tooltip.className = 'chatroom-map-tooltip';
  tooltip.setAttribute('aria-hidden', 'true');
  const name = document.createElement('strong');
  name.textContent = `${room.icon} ${room.name}`;
  const metrics = document.createElement('span');
  metrics.textContent = `${options.membersText(room.memberCount)} · ${options.visitsText(room.visitCount)}`;
  tooltip.append(name, metrics);
  return tooltip;
}

/** Zoom (about city level) from which empty Places are drawn. */
export const EMPTY_PLACE_MIN_ZOOM = 9;

function isEmptyPlace(room: ChatroomMapRoom): boolean {
  return isPlaceRoomId(room.id) && room.memberCount === 0;
}

function roomMarkerElement(options: ChatroomMapOptions, room: ChatroomMapRoom): HTMLButtonElement {
  const marker = document.createElement('button');
  marker.type = 'button';
  marker.className = `chatroom-map-marker${room.id === options.currentChatroom ? ' current-room' : ''}`
    + (room.id !== options.currentChatroom && isEmptyPlace(room) ? ' empty-place' : '');
  marker.dataset.chatroomId = room.id;
  marker.title = room.name;
  marker.setAttribute(
    'aria-label',
    `${room.name}. ${options.membersText(room.memberCount)}. ${options.visitsText(room.visitCount)}`,
  );
  const count = document.createElement('span');
  count.className = 'chatroom-map-marker-count';
  count.setAttribute('aria-hidden', 'true');
  count.textContent = room.memberCount > 99 ? '99+' : String(room.memberCount);
  marker.append(count, tooltipElement(options, room));
  marker.addEventListener('click', (event) => {
    event.stopPropagation();
    options.openChatroom(room.id);
  });
  return marker;
}

function clusterMarkerElement(
  state: MapState,
  clusterId: number,
  count: number,
  label: string,
  coordinates: [number, number],
): HTMLButtonElement {
  const marker = document.createElement('button');
  marker.type = 'button';
  marker.className = 'chatroom-map-cluster';
  marker.dataset.clusterId = String(clusterId);
  marker.textContent = label;
  marker.setAttribute('aria-label', `${count} chatrooms. Zoom in to explore.`);
  marker.addEventListener('click', (event) => {
    event.stopPropagation();
    const source = state.map.getSource(SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined;
    if (!source) return;
    void source.getClusterExpansionZoom(clusterId).then((zoom) => {
      state.map.easeTo({ center: coordinates, zoom });
    });
  });
  return marker;
}

function clearMarkers(state: MapState): void {
  state.markers.forEach((marker) => marker.remove());
  state.markers = [];
  state.markerSignature = undefined;
}

/**
 * The current room never joins a cluster: a nearby region pin (e.g. "Asia · Pacific" beside a
 * Tokyo grid room) would otherwise swallow it. It is always drawn as its own marker below.
 */
function clusteredRooms(options: ChatroomMapOptions): ChatroomMapRoom[] {
  return options.rooms.filter((room) => room.id !== options.currentChatroom);
}

function addCurrentHierarchyMarker(maplibre: MapLibre, state: MapState): void {
  const currentRoom = state.options.rooms.find((room) => room.id === state.options.currentChatroom);
  if (!currentRoom) return;
  const focus = roomLocation(currentRoom, state.options.rooms);
  if (!focus) return;
  const marker = new maplibre.Marker({
    element: roomMarkerElement(state.options, currentRoom),
    // Keep the Place's enter button clear of the centered self star.
    offset: isPlaceRoomId(currentRoom.id) ? [0, -36] : [0, 0],
  })
    .setLngLat([focus.longitude, focus.latitude])
    .addTo(state.map);
  state.markers.push(marker);
}

/** My source's room/cluster points, one each, in a stable order. Not `queryRenderedFeatures`: its
 *  symbol pass ignores the layer filter and decodes every basemap label tile (0.8 s on a Honor FRD
 *  at start-up, 2026-11-09); my two circle layers cover the whole source anyway. */
function roomSourceFeatures(state: MapState): import('maplibre-gl').GeoJSONFeature[] {
  const byKey = new Map<string, import('maplibre-gl').GeoJSONFeature>();
  for (const feature of state.map.querySourceFeatures(SOURCE_ID)) {
    const props = feature.properties || {};
    const key = props.cluster ? `cluster:${props.cluster_id}` : `room:${props.chatroomId}`;
    if (!byKey.has(key)) byKey.set(key, feature);
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, feature]) => feature);
}

function rebuildHtmlMarkers(maplibre: MapLibre, state: MapState): number {
  if (!state.loaded) return 0;
  const renderedFeatures = roomSourceFeatures(state);
  const signature = JSON.stringify([
    state.options.currentChatroom,
    state.map.getZoom() < EMPTY_PLACE_MIN_ZOOM,
    state.options.rooms.map((room) => [room.id, room.name, room.memberCount, room.visitCount, room.uniqueVisitorCount, room.location]),
    renderedFeatures.map((feature) => [
      feature.geometry.type === 'Point' ? feature.geometry.coordinates : null,
      feature.properties?.cluster_id ?? feature.properties?.chatroomId,
      feature.properties?.point_count,
    ]),
  ]);
  if (signature === state.markerSignature) return renderedFeatures.length;
  clearMarkers(state);
  // clearMarkers invalidates the previous key. Save the new key only after clearing; otherwise
  // every idle/moveend/source event rebuilds all DOM markers again, starving WebView input.
  state.markerSignature = signature;
  const roomsById = new Map(state.options.rooms.map((room) => [room.id, room]));
  const seen = new Set<string>();
  state.options.container.dataset.mapRenderedFeatureCount = String(renderedFeatures.length);
  for (const feature of renderedFeatures) {
    if (feature.geometry.type !== 'Point') continue;
    const coordinates = feature.geometry.coordinates as [number, number];
    const properties = (feature.properties || {}) as Partial<ChatroomMapFeatureProperties> & {
      cluster?: boolean;
      cluster_id?: number;
      point_count?: number;
      point_count_abbreviated?: string | number;
    };

    if (properties.cluster) {
      const clusterId = Number(properties.cluster_id);
      const key = `cluster:${clusterId}`;
      if (!Number.isFinite(clusterId) || seen.has(key)) continue;
      seen.add(key);
      const count = Number(properties.point_count) || 0;
      const element = clusterMarkerElement(
        state,
        clusterId,
        count,
        String(properties.point_count_abbreviated ?? count),
        coordinates,
      );
      state.markers.push(new maplibre.Marker({ element }).setLngLat(coordinates).addTo(state.map));
      continue;
    }

    const chatroomId = String(properties.chatroomId || '');
    const key = `room:${chatroomId}`;
    const room = roomsById.get(chatroomId);
    if (!room || seen.has(key)) continue;
    // An empty Place is drawn only from city zoom in (docs/design/nearby-and-place-chatrooms.md §4.2).
    if (isEmptyPlace(room) && state.map.getZoom() < EMPTY_PLACE_MIN_ZOOM) continue;
    seen.add(key);
    const element = roomMarkerElement(state.options, room);
    state.markers.push(new maplibre.Marker({ element }).setLngLat(coordinates).addTo(state.map));
  }

  addCurrentHierarchyMarker(maplibre, state);
  return renderedFeatures.length;
}

function updateSource(state: MapState): void {
  if (!state.loaded) return;
  const source = state.map.getSource(SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined;
  const data = chatroomsToGeoJson(clusteredRooms(state.options), state.options.currentChatroom);
  const signature = JSON.stringify(data);
  // Unchanged rooms: setData would only re-cluster and fire another round of marker rebuilds.
  if (!source || signature === state.sourceSignature) return;
  state.sourceSignature = signature;
  source.setData(data);
}

/** What the view must hold: my list (at most `C` people); while it is empty, the cities people came to. */
function pointsToFit(state: MapState): ReadonlyArray<{ latitude: number; longitude: number }> {
  const dots = state.options.userDots;
  const list = dots?.listPoints?.() ?? [];
  return list.length ? list : dots?.visitedPoints?.() ?? [];
}

/**
 * Fit the view to me and the people on my list; false while there is no one to fit. I stand in the
 * middle and everyone else around me, in the smallest area that holds them all (owner 2026-12-25).
 */
function fitToList(state: MapState): boolean {
  const dots = state.options.userDots;
  const people = pointsToFit(state);
  if (people.length === 0) return false;
  const self = dots ? selfMapPosition(dots) : undefined;
  state.options.container.dataset.mapFitPoints = String(people.length + (self ? 1 : 0));
  state.framedList = listSignature(state);
  state.framedSelf = self ? [self.longitude, self.latitude] : state.framedSelf;
  state.framedCell = cellKey(state);
  delete state.options.container.dataset.mapWorldView;
  const { width, height } = state.map.getContainer().getBoundingClientRect();
  const middle = self ?? people[0]!;
  const zoom = zoomForMeAndPeople(middle, dots?.selfPoint ? publicLocationBounds(dots.selfPoint) : undefined, people, { width, height }, SELF_ZOOM);
  state.map.jumpTo({ center: [middle.longitude, middle.latitude], zoom });
  state.roomZoom = state.map.getZoom();
  return true;
}

function currentPlaceLocation(state: MapState): (ChatroomMapLocation & { memberCount: number }) | undefined {
  if (!isPlaceRoomId(state.options.currentChatroom)) return undefined;
  const room = state.options.rooms.find((item) => item.id === state.options.currentChatroom);
  const location = room ? directRoomLocation(room) : undefined;
  return location && room ? { ...location, memberCount: room.memberCount } : undefined;
}

function selfCenter(state: MapState): [number, number] | undefined {
  const dots = state.options.userDots;
  const self = dots ? selfMapPosition(dots, currentPlaceLocation(state)) : currentPlaceLocation(state);
  return self ? [self.longitude, self.latitude] : undefined;
}

function listSignature(state: MapState): string {
  return JSON.stringify(pointsToFit(state).map((point) => [point.latitude.toFixed(4), point.longitude.toFixed(4)]).sort());
}

/** The "center on me" button: back to the default view (in Nearby: me at the centre, my whole cell). */
function centerOnSelf(state: MapState): void {
  const center = selfCenter(state);
  if (!center) return;
  state.movedByHand = false;
  // The person chose where to look: the world view planned for when my list stays empty is off. It
  // took the map away again up to 8 s after this tap (found with e2e stage1/54, 2026-12-24).
  state.keepSavedViewUntil = 0;
  if (isNearbyRoomId(state.options.currentChatroom) && fitToList(state)) return;
  state.map.easeTo({ center, zoom: state.roomZoom ?? state.map.getZoom() });
}

/** A move this far takes me out of my public cell: GPS jitter stays well under it. */
const REFRAME_AFTER_MOVE_METERS = 1_000;

function cellKey(state: MapState): string | undefined {
  const cell = state.options.userDots?.selfPoint;
  return cell ? `${cell.latitude},${cell.longitude},${cell.precisionMeters}` : undefined;
}

function metersBetween(a: [number, number], b: [number, number]): number {
  const dLat = b[1] - a[1];
  const dLng = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return Math.hypot(dLat, dLng) * 111_320;
}

function focusCurrentRoom(state: MapState): void {
  const focusKey = state.options.currentChatroom;
  if (focusKey === state.focusedChatroom) {
    // I moved out of my cell (a new fix, a location refresh): the view follows once, to me and my
    // list again. Before, the star and box moved and the camera stayed where I had been, so both
    // were off screen (three phones moved by spec 39, 2026-12-12).
    // Once the user has moved the map by hand it stays where they put it (owner 2026-12-12); the
    // "center on me" button brings the default view back.
    // On the move (a car, a train): every new cell refits the view, so I stay at the centre with my
    // whole new box on the screen (owner 2026-12-12).
    const now = selfCenter(state);
    const newCell = state.framedCell !== undefined && cellKey(state) !== undefined && cellKey(state) !== state.framedCell;
    if (now && !state.movedByHand && state.framedSelf && (newCell || metersBetween(state.framedSelf, now) > REFRAME_AFTER_MOVE_METERS)) {
      state.framedSelf = now;
      if (isNearbyRoomId(focusKey) && fitToList(state)) { state.awaitingListFit = false; return; }
      state.map.jumpTo({ center: now, zoom: state.roomZoom ?? SELF_ZOOM });
      return;
    }
    // My list changed (someone arrived, left, or moved): refit, unless the user has moved the map.
    if (isNearbyRoomId(focusKey) && !state.movedByHand && state.framedList !== undefined && listSignature(state) !== state.framedList && fitToList(state)) {
      state.awaitingListFit = false;
      return;
    }
    if (state.awaitingListFit && fitToList(state)) {
      state.awaitingListFit = false;
      state.awaitingSelfCenter = false;
      return;
    }
    // My position landed after the first paint (first-launch permission, slow fix): go there once.
    const self = state.awaitingSelfCenter ? selfCenter(state) : undefined;
    if (self) {
      state.awaitingSelfCenter = false;
      state.framedSelf = self;
      state.map.jumpTo({ center: self, zoom: state.roomZoom ?? SELF_ZOOM });
    }
    return;
  }
  state.focusedChatroom = focusKey;
  state.movedByHand = false;
  const currentRoom = state.options.rooms.find((room) => room.id === state.options.currentChatroom);
  const focus = currentRoom ? roomLocation(currentRoom, state.options.rooms) : undefined;
  // A Place shows its pin; Nearby fits itself to me and my list (§3.7); Contacts only shows my
  // neighbourhood.
  const nearby = !focus && isNearbyRoomId(state.options.currentChatroom);
  state.awaitingListFit = nearby;
  state.awaitingSelfCenter = false;
  if (nearby && fitToList(state)) return void (state.awaitingListFit = false);
  const self = focus ? undefined : selfCenter(state);
  state.roomZoom = focus ? zoomForRoom(currentRoom) : SELF_ZOOM;
  state.awaitingSelfCenter = !focus && !self && !nearby;
  state.framedSelf = focus ? undefined : self;
  const keepUntil = state.keepSavedViewUntil;
  const keep = keepUntil - performance.now();
  if (keep > 0 && !focus && (nearby || !self)) {
    setTimeout(() => {
      if (state.movedByHand || state.keepSavedViewUntil !== keepUntil || !(state.awaitingListFit || state.awaitingSelfCenter) || stateByContainer.get(state.options.container) !== state) return;
      state.focusedChatroom = '';
      focusCurrentRoom(state);
    }, keep + 50);
    return;
  }
  // Nearby, no one else on my list: the world with my dot, until someone arrives (owner 2026-11-19).
  if (nearby) state.options.container.dataset.mapWorldView = 'true';
  state.map.jumpTo({
    center: focus ? [focus.longitude, focus.latitude] : self ?? WORLD_CENTER,
    zoom: nearby ? WORLD_ZOOM : focus || self ? state.roomZoom : zoomForRoom(currentRoom),
  });
}

/** "Center on me" button, styled as MapLibre's own geolocate control, under the zoom buttons. */
function locateSelfControl(state: MapState): import('maplibre-gl').IControl {
  const group = document.createElement('div');
  group.className = 'maplibregl-ctrl maplibregl-ctrl-group';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'maplibregl-ctrl-geolocate chatroom-map-locate-self';
  const label = state.options.locateSelfText || 'Center on me';
  button.title = label;
  button.setAttribute('aria-label', label);
  const icon = document.createElement('span');
  icon.className = 'maplibregl-ctrl-icon';
  icon.setAttribute('aria-hidden', 'true');
  button.appendChild(icon);
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    centerOnSelf(state);
  });
  group.appendChild(button);
  return {
    onAdd: () => group,
    onRemove: () => group.remove(),
  };
}

function createMap(maplibre: MapLibre, options: ChatroomMapOptions): MapState {
  const saved = readSavedMapView();
  const map = new maplibre.Map({
    container: options.container,
    style: CONFIG.CHATROOM_MAP_STYLE_URL,
    // Where the picture over it stands (map-view-cover.ts).
    center: saved?.center ?? WORLD_CENTER,
    zoom: saved?.zoom ?? WORLD_ZOOM,
    attributionControl: false,
  });
  (options.container as HTMLElement & { __iinpublicMap?: MapLibreMap }).__iinpublicMap = map;
  map.on('remove', pauseMapWhileHidden(map, options.container, () => {
    // Left before it had started: drop it rather than finish behind the next screen (about a
    // second on a slow phone). Its picture stays, and showing the map again starts a new one.
    if (state.loaded || state.abandoned) return;
    state.abandoned = true;
    stateByContainer.delete(options.container);
    delete (options.container as HTMLElement & { __iinpublicMap?: MapLibreMap }).__iinpublicMap;
    map.remove();
    resolveReady();
  }));
  keepMapView(map, options.container);
  map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(
    new maplibre.AttributionControl({
      compact: true,
      customAttribution:
        '<a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> · ' +
        '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }),
  );

  let resolveReady!: () => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const state: MapState = {
    map,
    markers: [],
    focusedChatroom: '',
    loaded: false,
    options,
    ready,
    userDotMarkers: [],
    userDotRequest: 0, dailyTrackLayer: new DailyTrackMapLayer(map, options.container),
    awaitingSelfCenter: false,
    keepSavedViewUntil: saved ? performance.now() + KEEP_SAVED_VIEW_MS : 0,
  };
  stateByContainer.set(options.container, state);
  map.addControl(locateSelfControl(state), 'top-right');

  const failBeforeLoad = (event: { error?: unknown }): void => {
    if (!state.loaded) rejectReady(event.error || new Error('MapLibre style failed to load'));
  };
  map.once('error', failBeforeLoad);
  map.on('click', (event) => {
    // Room/cluster markers and user dots stop propagation, so this only fires on open map.
    handleMapTap(maplibre, state, event.lngLat.lat, event.lngLat.lng);
  });
  map.once('load', () => {
    state.loaded = true;
    state.talkConnections = new MapTalkConnections(map.getCanvasContainer(), (open) => markLinePanel(options.container, open));
    map.on('render', () => syncTalkConnections(state));
    state.broadcastEffects = new MapBroadcastEffects(options.container, () => mapEffectAnchors(state), () => state.options.userDots?.broadcastText, map.getCanvasContainer());
    map.on('remove', () => { state.broadcastEffects?.destroy(); state.talkConnections?.destroy(); });
    map.off('error', failBeforeLoad);
    map.on('error', (event) => {
      state.options.container.dataset.mapError = String(event.error?.message || event.error || 'unknown');
    });
    let refreshRetry = 0;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshMarkers = (): void => {
      if (!map.getSource(SOURCE_ID)) return;
      if (refreshTimer) clearTimeout(refreshTimer);
      const renderedCount = rebuildHtmlMarkers(maplibre, state);
      // GeoJSON clustering runs in MapLibre's worker. On a cold lazy chunk, the source can
      // become queryable shortly after the first style/source events, so use a short bounded
      // readiness retry instead of leaving the map blank if those first events race.
      if (renderedCount === 0 && refreshRetry < 40) {
        refreshRetry++;
        refreshTimer = setTimeout(refreshMarkers, 50);
      } else {
        refreshRetry = 0;
        refreshTimer = undefined;
      }
    };
    // Register before addSource so the first fast in-memory GeoJSON load event cannot be missed.
    // Only my room source: basemap tiles fire `sourcedata` constantly while they load.
    map.on('sourcedata', (event: { sourceId?: string }) => { if (event.sourceId === SOURCE_ID) refreshMarkers(); });
    map.on('idle', refreshMarkers);
    map.on('moveend', refreshMarkers);
    map.on('moveend', () => {
      // At once with the people already known: icons merge and separate with the scale. Then ask the hub.
      const { userDots } = state.options;
      if (userDots && state.userDotCache) drawUserDots(maplibre, state, userDots, state.userDotCache);
      scheduleUserDots(maplibre, state);
    });
    map.on('moveend', () => { state.options.container.dataset.mapZoom = map.getZoom().toFixed(2); });
    // A pan, pinch or zoom button by the user (fits and jumps carry no originalEvent).
    map.on('movestart', (event: { originalEvent?: unknown }) => { if (event.originalEvent) state.movedByHand = true; });
    map.on('resize', () => scheduleUserDots(maplibre, state));
    map.addSource(USER_REGION_SOURCE_ID, { type: 'geojson', data: regionGeoJson([]) });
    map.addLayer({
      id: 'iinpublic-user-region-fill', type: 'fill', source: USER_REGION_SOURCE_ID,
      paint: { 'fill-color': MAP_COLORS.me, 'fill-opacity': 0.05 },
    });
    map.addLayer({
      id: 'iinpublic-user-region-outline', type: 'line', source: USER_REGION_SOURCE_ID,
      paint: { 'line-color': MAP_COLORS.me, 'line-width': 2, 'line-dasharray': [3, 2] },
    }); state.dailyTrackLayer.install();
    // Where the crowd is: the hub's anonymous headcount per cell, drawn as heat.
    map.addSource(USER_DENSITY_SOURCE_ID, { type: 'geojson', data: densityGeoJson([]) as never });
    map.addLayer({
      id: 'iinpublic-user-density-heat',
      type: 'heatmap',
      source: USER_DENSITY_SOURCE_ID,
      paint: {
        // A coarse square's people are spread over its cells (hub), so a cell can hold a fraction.
        'heatmap-weight': ['interpolate', ['linear'], ['get', 'count'], 0, 0, 1, 0.5, 10, 0.9, 100, 1],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 1.5, 10, 2.5, 14, 3],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 26, 8, 36, 14, 46],
        'heatmap-opacity': 0.75,
        'heatmap-color': [
          'interpolate', ['linear'], ['heatmap-density'],
          ...CROWD_COLORS,
        ],
      },
    });
    const initialData = chatroomsToGeoJson(clusteredRooms(state.options), state.options.currentChatroom);
    state.options.container.dataset.mapGeojsonFeatureCount = String(initialData.features.length);
    map.addSource(SOURCE_ID, {
      type: 'geojson',
      data: initialData,
      cluster: true,
      clusterMaxZoom: 12,
      clusterRadius: 60,
    });
    state.options.container.dataset.mapClustering = 'true';
    map.addLayer({
      id: CLUSTER_LAYER_ID,
      type: 'circle',
      source: SOURCE_ID,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': MAP_COLORS.place,
        'circle-radius': ['step', ['get', 'point_count'], 21, 20, 25, 100, 30],
        'circle-stroke-color': MAP_COLORS.paper,
        'circle-stroke-width': 3,
      },
    });
    map.addLayer({
      id: ROOM_LAYER_ID,
      type: 'circle',
      source: SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': ['case', ['get', 'current'], MAP_COLORS.me, MAP_COLORS.place],
        'circle-radius': 17,
        'circle-stroke-color': MAP_COLORS.paper,
        'circle-stroke-width': 3,
      },
    });
    refreshMarkers();
    focusCurrentRoom(state);
    // The picture goes once the real map is drawn where it now stands, or as soon as it is touched.
    const uncover = (): void => removeMapCover(options.container);
    map.once('idle', uncover);
    map.once('mousedown', uncover);
    map.once('touchstart', uncover);
    setTimeout(uncover, 5_000);
    resolveReady();
  });

  return state;
}

function mapEffectAnchors(state: MapState): MapEffectAnchors {
  const result: MapEffectAnchors = { peers: new Map(), nearby: [] };
  for (const group of state.userDotGroups ?? []) {
    const position = group.displayPoint ?? group;
    const pixel = state.map.project([position.longitude, position.latitude]);
    const point = { x: pixel.x + (group.offset?.[0] ?? 0), y: pixel.y + (group.offset?.[1] ?? 0) };
    if (group.kind === 'self') result.self = point;
    else {
      for (const userId of group.userIds) result.peers.set(userId, point);
      if (group.kind === 'room') result.nearby.push(point);
    }
  }
  return result;
}

function syncBroadcastEffects(state: MapState): void {
  state.broadcastEffects?.sync((state.options.broadcastEvents ?? []).filter((event) => event.roomId === state.options.currentChatroom));
}

function syncTalkConnections(state: MapState): void {
  const people = state.options.people;
  const source = state.options.userDots;
  if (!people || !source || state.map.getZoom() < 14 || !isMapOnScreen(state.options.container)) {
    state.talkConnections?.clear(); return;
  }
  const anchors = mapEffectAnchors(state);
  if (!anchors.self) { state.talkConnections?.clear(); return; }
  const { clientWidth: width, clientHeight: height } = state.options.container;
  const links: MapTalkConnection[] = [];
  for (const group of state.userDotGroups ?? []) {
    if (group.kind === 'self' || group.count !== 1 || group.userIds.length !== 1) continue;
    const peerId = group.userIds[0]!;
    const count = source.talkIdsByPeer?.get(peerId)?.length ?? 0;
    const to = anchors.peers.get(peerId);
    if (!count || !to || to.x < 0 || to.y < 0 || to.x > width || to.y > height) continue;
    if (Math.hypot(to.x - anchors.self.x, to.y - anchors.self.y) < 64) continue;
    links.push({ peerId, count, name: personName(people, peerId), from: anchors.self, to });
  }
  // Bound dense views; count-first order keeps the strongest exchange histories discoverable.
  links.sort((a, b) => b.count - a.count || a.peerId.localeCompare(b.peerId));
  const obstacles = [...anchors.peers.values(), anchors.self];
  const place = currentPlaceLocation(state);
  if (place) {
    const pin = state.map.project([place.longitude, place.latitude]);
    obstacles.push({ x: pin.x, y: pin.y - 36 });
  }
  state.talkConnections?.sync(links.slice(0, 12), { count: people.text.talks, with: people.text.talksWith, open: people.text.openTalks }, (id, name) => {
    clearSelection(state); state.awaitingListFit = false; people.openTalks(id, name);
  }, obstacles);
}

function regionGeoJson(boundary: [number, number][]): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  return {
    type: 'FeatureCollection',
    features: boundary.length ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [boundary] } }] : [],
  };
}

function densityGeoJson(cells: ReadonlyArray<MapDensityCell>) {
  return {
    type: 'FeatureCollection' as const,
    features: cells.map((cell) => ({
      type: 'Feature' as const,
      properties: { count: cell.count },
      geometry: { type: 'Point' as const, coordinates: [cell.longitude, cell.latitude] },
    })),
  };
}

function clearUserDots(state: MapState): void {
  state.userDotRequest++;
  state.broadcastEffects?.clear();
  state.talkConnections?.clear();
  state.userDotGroups = [];
  (state.map.getSource(USER_REGION_SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined)?.setData(regionGeoJson([]));
  if (state.userDotTimer) clearTimeout(state.userDotTimer);
  state.userDotTimer = undefined;
  state.userDotMarkers.forEach((marker) => marker.remove());
  state.userDotMarkers = [];
  state.userDotSignature = undefined;
  (state.map.getSource(USER_DENSITY_SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined)
    ?.setData(densityGeoJson([]) as never);
  const legend = state.options.container.querySelector<HTMLElement>('.chatroom-map-user-legend');
  if (legend) {
    hideTransientMapHint(legend);
    legend.remove();
  }
}

/** Debounced: a pan or zoom settles before the visible area is queried. */
function scheduleUserDots(maplibre: MapLibre, state: MapState, delayMs = 400): void {
  if (!state.options.userDots) {
    clearUserDots(state);
    return;
  }
  if (state.userDotTimer) clearTimeout(state.userDotTimer);
  state.userDotTimer = setTimeout(() => {
    state.userDotTimer = undefined;
    void refreshUserDots(maplibre, state);
  }, delayMs);
}

/** Overview mode must keep the world-map context visible: far yellow dots show the broader
 * nearby audience before the map tightens around the local cluster. At the true world scale the
 * map still needs to show these out-of-range peers, otherwise a wide-view demo collapses to just
 * green in-range members. */
const STRANGER_DOT_MIN_ZOOM = 0.5;

function userDotElement(source: MapUserDots, group: UserDotGroup, onTap?: () => void, people?: MapPeopleSource): HTMLElement {
  const element = document.createElement('div');
  element.className = `chatroom-map-user-dot chatroom-map-user-dot-${group.kind}`;
  element.dataset.testid = `map-user-dot-${group.kind}`;
  element.setAttribute('data-testid', `map-user-dot-${group.kind}`);
  element.dataset.count = String(group.count);
  // The more people, the larger the icon.
  if (group.count > 1) element.dataset.crowd = group.count >= 100 ? 'l' : group.count >= 10 ? 'm' : 's';
  let label = group.kind === 'self'
    ? source.selfText
    : group.kind === 'room' ? source.roomText(group.count) : source.otherText(group.count);
  if (group.userIds.length === 1) element.dataset.userId = group.userIds[0]!;
  if (group.matchCount) {
    label = people ? `${personName(people, group.userIds[0]!)} · ${people.text.matches(group.matchCount)}` : `♥ ${group.matchCount}`;
    element.dataset.matchCount = String(group.matchCount);
    element.classList.add('chatroom-map-user-dot-matched');
  }
  element.title = label;
  element.setAttribute('aria-label', label);
  element.setAttribute('role', onTap ? 'button' : 'img');
  if (onTap) {
    element.tabIndex = 0;
    element.addEventListener('pointerdown', (event) => event.stopPropagation());
    element.addEventListener('dblclick', (event) => {
      event.preventDefault(); event.stopPropagation();
    });
    element.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        onTap();
      }
    });
    element.addEventListener('click', (event) => {
      event.stopPropagation();
      onTap();
    });
  }
  element.textContent = group.kind === 'self' ? '★' : group.matchCount ? `♥ ${group.matchCount}` : group.count > 1 ? String(group.count) : '';
  if (group.kind !== 'self' && group.count > 1) element.insertAdjacentHTML('afterbegin', PEOPLE_ICON);
  // ✈ on the corner: everyone at this dot is a Traveler.
  if (group.travelers > 0 && group.travelers === group.count) {
    element.dataset.traveler = 'true';
    const badge = document.createElement('span');
    badge.className = 'chatroom-map-user-dot-traveler';
    badge.textContent = '✈';
    element.appendChild(badge);
  }
  return element;
}

function ensureUserDotLegend(state: MapState, source: MapUserDots): void {
  let legend = state.options.container.querySelector<HTMLElement>('.chatroom-map-user-legend');
  const visited = (state.visitedCount ?? 0) > 0;
  const wording = [...Object.values(source.legendText), visited].join('|');
  if (legend && legend.dataset.wording !== wording) { legend.remove(); legend = null; }
  if (!legend) {
    legend = document.createElement('div');
    legend.className = 'chatroom-map-user-legend';
    legend.setAttribute('data-testid', 'map-user-legend');
    legend.dataset.wording = wording;
    for (const [kind, text] of [['self', source.legendText.self], ['room', source.legendText.room], ['other', source.legendText.other], ['visited', source.legendText.visited]] as const) {
      if (kind === 'visited' && !visited) continue;
      const row = document.createElement('span');
      const swatch = document.createElement('span');
      swatch.className = kind === 'visited'
        ? 'chatroom-map-visited-city chatroom-map-user-legend-swatch'
        : `chatroom-map-user-dot chatroom-map-user-dot-${kind} chatroom-map-user-legend-swatch`;
      swatch.textContent = kind === 'self' ? '★' : kind === 'visited' ? VISITED_ICON : '';
      row.append(swatch, document.createTextNode(text));
      legend.appendChild(row);
    }
    state.options.container.appendChild(legend);
  }
  const session = state.options.userLegendHintSession;
  if (session === undefined) {
    legend.hidden = false;
    return;
  }
  if (legend.dataset.hintSession !== String(session)) {
    legend.dataset.hintSession = String(session);
    showTransientMapHint(legend);
  }
}

/**
 * The room list re-renders the map on every headcount callback; on a phone each dot query is a
 * request through the embedded node (about one every 1.5 s while idle, measured 2026-10-18).
 */
const USER_DOT_REUSE_MS = 20_000;

async function refreshUserDots(maplibre: MapLibre, state: MapState): Promise<void> {
  const source = state.options.userDots;
  if (!source) return;
  const request = ++state.userDotRequest;
  const view = state.map.getBounds();
  let people: LoadedPeople = { dots: [], density: [] };
  const bounds = {
    west: Math.max(-180, view.getWest()),
    south: Math.max(-90, view.getSouth()),
    east: Math.min(180, view.getEast()),
    north: Math.min(90, view.getNorth()),
  };
  const key = JSON.stringify([state.options.currentChatroom, source.selfPoint, Object.values(bounds).map((value) => value.toFixed(4))]);
  const cached = state.userDotCache;
  if (cached && cached.key === key && Date.now() - cached.at < USER_DOT_REUSE_MS) {
    // Same view, recent answer: redraw with the current roster without asking the hub again.
    people = cached;
  } else {
    try {
      people = await source.load(bounds);
      state.userDotCache = { ...people, key, at: Date.now() };
    } catch {
      // The hub does not answer: nobody is drawn until the next try.
    }
  }
  if (request !== state.userDotRequest || stateByContainer.get(state.options.container) !== state) return;
  drawUserDots(maplibre, state, source, people);
  // No one online, and the cities people came to have just arrived: show where they are.
  if (state.awaitingListFit && !state.movedByHand) focusCurrentRoom(state);
}

type LoadedPeople = {
  dots: MapPresenceDot[]; density: MapDensityCell[]; squares?: MapSquareCount[];
  /** Cities in which someone once appeared (squares, no people). */
  visited?: PublicLocation[];
};

function drawUserDots(maplibre: MapLibre, state: MapState, source: MapUserDots, { dots, density, squares, visited }: LoadedPeople): void {
  const showStrangers = state.map.getZoom() >= STRANGER_DOT_MIN_ZOOM;
  const { groups: laidOut, boundary } = layoutMapUsers(source, dots, {
    zoom: state.map.getZoom(),
    project: (point) => state.map.project(point),
    unproject: (point) => state.map.unproject(point),
  }, currentPlaceLocation(state), squares);
  const groups = laidOut.filter((group) => showStrangers || group.kind !== 'other' || group.displayPoint);
  const cities = layoutVisitedAreas(visited ?? [], groups, { project: (point) => state.map.project(point) });
  state.userDotGroups = groups;
  state.visitedCount = cities.length;
  syncTalkConnections(state);
  const signature = JSON.stringify([groups, density, boundary, cities]);
  if (signature === state.userDotSignature && state.userDotMarkers.length === groups.length + cities.length) {
    ensureUserDotLegend(state, source);
    syncBroadcastEffects(state);
    return;
  }
  state.userDotSignature = signature;
  state.userDotMarkers.forEach((marker) => marker.remove());
  // The marks first: a person's icon lies over them.
  state.userDotMarkers = [
    ...visitedCityMarkers(maplibre, state.map, cities, source.legendText.visited),
    ...groups.map((group) =>
      new maplibre.Marker({ element: userDotElement(source, group, tapOnPeople(maplibre, state, group), state.options.people), offset: group.offset ?? [0, 0] })
        .setLngLat([group.displayPoint?.longitude ?? group.longitude, group.displayPoint?.latitude ?? group.latitude])
        .addTo(state.map)),
  ];
  (state.map.getSource(USER_DENSITY_SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined)
    ?.setData(densityGeoJson(density) as never);
  (state.map.getSource(USER_REGION_SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined)?.setData(regionGeoJson(boundary));
  ensureUserDotLegend(state, source);
  syncBroadcastEffects(state);
  state.options.container.dataset.userDotCount = String(dots.length);
  state.options.container.dataset.userDensityCells = String(density.length);
}

function isMapOnScreen(container: HTMLElement): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
  return hasLayoutBox(container);
}

export async function renderChatroomMap(options: ChatroomMapOptions): Promise<void> {
  const isInitialRender = !stateByContainer.has(options.container);
  options.container.classList.remove('load-failed');
  if (isInitialRender) {
    options.container.classList.add('loading');
    options.container.setAttribute('aria-busy', 'true');
  }
  try {
    // Starting the map blocks a slow phone for about a second: a picture stands in until the taps pause.
    if (isInitialRender) await untilQuiet(options.container);
    if (!options.container.isConnected) return;
    // Left meanwhile: nothing to start. Showing the map again renders it again.
    if (!stateByContainer.has(options.container) && !hasLayoutBox(options.container)) return;
    const maplibre = await loadMapLibre();
    if (!options.container.isConnected) return;
    let state = stateByContainer.get(options.container);
    if (!state) {
      for (const child of [...options.container.childNodes]) {
        if (!(child instanceof HTMLElement && child.classList.contains('chatroom-map-cover'))) child.remove();
      }
      state = createMap(maplibre, options);
    } else {
      if (state.options.currentChatroom !== options.currentChatroom) {
        clearSelection(state);
        state.broadcastEffects?.clear();
        state.talkConnections?.clear();
        state.userDotGroups = [];
      }
      state.options = options;
      // Not on screen (another tab, the list view, the page hidden): nothing to draw now. The next
      // render once it is shown uses these options.
      if (!isMapOnScreen(options.container)) { state.broadcastEffects?.clear(); return; }
    }
    await state.ready;
    if (state.abandoned) return;
    updateSource(state);
    focusCurrentRoom(state);
    syncBroadcastEffects(state); void state.dailyTrackLayer.sync(state.options.dailyTrack, state.loaded);
    scheduleUserDots(maplibre, state, 0);
    requestAnimationFrame(() => state.map.resize());
  } catch {
    const state = stateByContainer.get(options.container);
    if (state) {
      clearMarkers(state);
      clearUserDots(state);
      state.map.remove();
    }
    stateByContainer.delete(options.container);
    options.container.textContent = options.mapLoadFailedText;
    options.container.classList.add('load-failed');
  } finally {
    if (isInitialRender) {
      options.container.classList.remove('loading');
      options.container.removeAttribute('aria-busy');
    }
  }
}
