import { publicLocationBounds, publicLocationContains, snapPublicLocation } from '../../shared/public-location';
import { layoutMapUsers, layoutVisitedAreas, selfMapPosition, type UserLayoutSource } from '../../web/ui/map-user-layout';

import { createMapUserDots } from '../../web/ui/chatroom-map-view';

const center = snapPublicLocation({ latitude: 32.7157, longitude: -117.1611 }, 1_000);
/** Golden Gate Park: the 10 km square around it is centred about 4 km away. */
const PARK = { latitude: 37.7694, longitude: -122.48 };
const source: UserLayoutSource = { selfUserId: 'me', selfPoint: center, roomMemberIds: new Set(['friend']) };
const dot = (userId: string, traveler = false) => ({ ...center, userId, traveler });
const viewport = (scale = 25_000, zoom = 15) => ({
  zoom,
  project: ([lng, lat]: [number, number]) => ({ x: lng * scale, y: -lat * scale }),
  unproject: ([x, y]: [number, number]) => ({ lng: x / scale, lat: -y / scale }),
});

describe('map shared-location layout', () => {
  // OPEN-81 walk 2026-12-13: two GPS-less phones on the same desk published 10 km squares centred
  // 5 km away and were drawn off-screen, outside the viewer's 1 km box.
  it('puts people whose coarser square holds mine on my box, not at that square’s far centre', () => {
    const home = snapPublicLocation(PARK, 1_000);
    const rough = { ...snapPublicLocation(PARK, 10_000), userId: 'tablet', traveler: false };
    const elsewhere = { ...snapPublicLocation({ latitude: 38.1, longitude: PARK.longitude }, 10_000), userId: 'far', traveler: false };
    expect(publicLocationContains(home, rough)).toBe(false);
    const { groups } = layoutMapUsers({ selfUserId: 'me', selfPoint: home, roomMemberIds: new Set() }, [rough, elsewhere], viewport());
    const bounds = publicLocationBounds(home);
    const tablet = groups.find((group) => group.userIds.includes('tablet'))!;
    expect(tablet.displayPoint).toBeDefined();
    expect(tablet.displayPoint!.latitude).toBeGreaterThanOrEqual(bounds.south);
    expect(tablet.displayPoint!.latitude).toBeLessThanOrEqual(bounds.north);
    expect(tablet).toMatchObject({ latitude: rough.latitude, longitude: rough.longitude });
    const far = groups.find((group) => group.userIds.includes('far'))!;
    expect(far.displayPoint).toBeUndefined();
  });

  // OPEN-81 walk 2026-12-13: the C10's ±2 km fix sat 600 m east of the 10 km square hysteresis kept.
  it('keeps my marker inside my box when my fix sits just past a held square’s edge', () => {
    const box = snapPublicLocation(PARK, 10_000);
    const bounds = publicLocationBounds(box);
    const gps = { latitude: PARK.latitude, longitude: bounds.east + 0.006 };
    const shown = selfMapPosition({ selfPoint: box, selfGpsPoint: gps })!;
    expect(shown.latitude).toBe(gps.latitude);
    expect(shown.longitude).toBeLessThan(bounds.east);
    expect(shown.longitude).toBeGreaterThan(bounds.west);
    const self = layoutMapUsers({ selfUserId: 'me', selfPoint: box, selfGpsPoint: gps, roomMemberIds: new Set() }, [], viewport())
      .groups.find((group) => group.kind === 'self')!;
    expect(self.displayPoint).toEqual(shown);
    // Inside the box, my exact fix is shown unchanged.
    const inside = { latitude: PARK.latitude, longitude: box.longitude + 0.03 };
    expect(selfMapPosition({ selfPoint: box, selfGpsPoint: inside })).toEqual(inside);
  });

  it('counts everyone else in my square on my box in yellow, past the hub’s dot cap', () => {
    // 10,000 in an arena, 3 of them on my list; the hub sent 1,000 dots but counted all 10,000.
    const listed = new Set(['n0', 'n1', 'n2']);
    const dots = Array.from({ length: 1_000 }, (_, i) => dot(i < 3 ? `n${i}` : `s${i}`));
    const { groups } = layoutMapUsers({ ...source, roomMemberIds: listed }, dots, viewport(), undefined,
      [{ ...center, count: 10_000 }]);
    const sum = (kind: string) => groups.filter((group) => group.kind === kind).reduce((total, group) => total + group.count, 0);
    expect(sum('room')).toBe(3);
    expect(sum('other')).toBe(10_000 - 1 - 3);
    expect(groups.filter((group) => group.kind !== 'self').every((group) => group.displayPoint)).toBe(true);
  });

  it('puts only the people in my square on my box; someone farther away stands at their own point', () => {
    const away = { ...snapPublicLocation({ latitude: 32.8, longitude: -117.1611 }, 1_000), traveler: false };
    const current = { ...source, roomMemberIds: new Set(['friend', 'neighbour']) };
    const { groups } = layoutMapUsers(current, [dot('neighbour'), { ...away, userId: 'friend' }, { ...away, userId: 'stranger' }], viewport());
    const bounds = publicLocationBounds(center);
    const neighbour = groups.find((group) => group.userIds.includes('neighbour'))!;
    expect(neighbour.displayPoint!.latitude).toBeGreaterThanOrEqual(bounds.south);
    expect(neighbour.displayPoint!.latitude).toBeLessThanOrEqual(bounds.north);
    for (const [userId, kind] of [['friend', 'room'], ['stranger', 'other']] as const) {
      const group = groups.find((candidate) => candidate.userIds.includes(userId))!;
      expect(group).toMatchObject({ kind, latitude: away.latitude, longitude: away.longitude });
      expect(group.displayPoint).toBeUndefined();
    }
  });

  it('draws people whose icons would overlap as one icon with their number, and separates them up close', () => {
    const at = (userId: string, latitude: number) => ({ ...dot(userId), latitude, longitude: -117.5 });
    const people = [at('a', 32.9), at('b', 32.901), at('c', 32.95)];
    const current = { ...source, roomMemberIds: new Set(['a', 'b', 'c']) };
    const shown = (scale: number) => layoutMapUsers(current, people, viewport(scale)).groups.filter((group) => group.kind === 'room');
    const total = (groups: Array<{ count: number }>) => groups.reduce((sum, group) => sum + group.count, 0);
    expect(shown(100_000).map((group) => group.count)).toEqual([1, 1, 1]);
    const near = shown(10_000);
    expect(near.map((group) => group.count).sort()).toEqual([1, 2]);
    expect(near.find((group) => group.count === 2)!.opensAt).toEqual({ west: -117.5, east: -117.5, south: 32.9, north: 32.901 });
    const [one, ...none] = shown(300);
    expect(none).toEqual([]);
    expect(one!.userIds.sort()).toEqual(['a', 'b', 'c']);
    for (const scale of [100_000, 10_000, 300]) expect(total(shown(scale))).toBe(3);
  });

  it('counts someone who would lie under my star with the people around me, until the map is closer', () => {
    const nextTown = { ...dot('friend'), latitude: center.latitude + 0.1 };
    const [group] = layoutMapUsers(source, [nextTown], viewport(100)).groups.filter((candidate) => candidate.kind === 'room');
    expect(group).toMatchObject({ count: 1, offset: [-36, 0] });
    expect(group!.opensAt!.north).toBeCloseTo(nextTown.latitude);
    expect(layoutMapUsers(source, [nextTown], viewport()).groups.find((candidate) => candidate.kind === 'room')!.offset).toBeUndefined();
  });

  it('leaves out a city mark where a person or another mark already stands', () => {
    const { groups } = layoutMapUsers(source, [dot('friend')], viewport());
    const at = (north: number) => ({ latitude: center.latitude + north, longitude: center.longitude });
    const far = at(5);
    expect(layoutVisitedAreas([at(0), far, at(5.0001)], groups, viewport())).toEqual([far]);
  });

  it('draws the actual public bounds, keeps me centered, and separates both colours on the edges', () => {
    const dots = [dot('me'), dot('friend'), dot('stranger'), dot('friend')];
    const before = JSON.stringify(dots);
    const { groups, boundary } = layoutMapUsers(source, dots, viewport());
    const bounds = publicLocationBounds(center);
    expect(boundary).toEqual([
      [bounds.west, bounds.north], [bounds.east, bounds.north], [bounds.east, bounds.south],
      [bounds.west, bounds.south], [bounds.west, bounds.north],
    ]);
    const self = groups.find((group) => group.kind === 'self')!;
    expect(self).toMatchObject({ latitude: center.latitude, longitude: center.longitude, count: 1, userIds: ['me'] });
    expect(self.displayPoint).toBeUndefined();
    const others = groups.filter((group) => group.kind !== 'self');
    expect(others).toHaveLength(2);
    expect(others[0]!.displayPoint).not.toEqual(others[1]!.displayPoint);
    for (const group of others) {
      const point = group.displayPoint!;
      expect(point.latitude === bounds.south || point.latitude === bounds.north
        || point.longitude === bounds.west || point.longitude === bounds.east).toBe(true);
      expect(group).toMatchObject({ latitude: center.latitude, longitude: center.longitude });
    }
    expect(JSON.stringify(dots)).toBe(before);
  });

  it('shows my exact local GPS fix while preserving the public box and everyone else’s points', () => {
    const gps = { latitude: center.latitude + 0.001, longitude: center.longitude - 0.002 };
    const current = { ...source, selfGpsPoint: gps, selfTraveler: false };
    const before = layoutMapUsers(source, [dot('friend')], viewport());
    const result = layoutMapUsers(current, [dot('friend')], viewport());
    expect(result.boundary).toEqual(before.boundary);
    expect(result.groups.find((group) => group.kind === 'self')).toMatchObject({
      latitude: center.latitude, longitude: center.longitude, displayPoint: gps,
    });
    expect(result.groups.find((group) => group.kind === 'room')).toEqual(before.groups.find((group) => group.kind === 'room'));
    expect(selfMapPosition(current)).toEqual(gps);
    const nextGps = { ...gps, latitude: gps.latitude + 0.0001 };
    expect(layoutMapUsers({ ...current, selfGpsPoint: nextGps }, [], viewport()).groups[0]!.displayPoint).toEqual(nextGps);
  });

  it('shows me at my own fix where the app hands one over, also as a marked Traveler, else at the center', () => {
    const gps = { latitude: center.latitude + 0.001, longitude: center.longitude - 0.002 };
    const place = { latitude: 48.85, longitude: 2.35 };
    const resident = { ...source, selfGpsPoint: gps, selfTraveler: false };
    expect(layoutMapUsers(resident, [], viewport(), place).groups.find((group) => group.kind === 'self')!.displayPoint).toEqual(gps);
    expect(selfMapPosition(resident, place)).toEqual(gps);
    // A tablet without GPS: marked, and still where it is.
    const tablet = layoutMapUsers({ ...resident, selfTraveler: true }, [], viewport()).groups[0]!;
    expect(tablet).toMatchObject({ displayPoint: gps, travelers: 1 });
    const traveler = { ...source, selfTraveler: true };
    const self = layoutMapUsers(traveler, [], viewport(), place).groups.find((group) => group.kind === 'self')!;
    expect(self.displayPoint).toBeUndefined();
    expect(self).toMatchObject(place);
    expect(selfMapPosition(traveler, place)).toEqual(place);
    expect(selfMapPosition(traveler)).toEqual(center);
    expect(layoutMapUsers(traveler, [], viewport()).groups[0]!.displayPoint).toBeUndefined();
  });

  it('passes the local fix to my own map only, leaving public location unchanged', () => {
    const gps = { latitude: center.latitude + 0.001, longitude: center.longitude - 0.002 };
    const input = { selfPoint: center, selfGpsPoint: gps, load: async () => ({ dots: [], density: [] }) };
    const resident = createMapUserDots(input, 'me', [], (key) => key);
    expect(resident.selfPoint).toBe(center);
    expect(resident.selfGpsPoint).toBe(gps);
    expect(createMapUserDots({ selfPoint: center, selfTraveler: true, load: input.load }, 'me', [], (key) => key).selfGpsPoint).toBeUndefined();
  });

  it('keeps edge markers away from my actual fix without displacing me', () => {
    const bounds = publicLocationBounds(center);
    const gps = { latitude: bounds.north, longitude: center.longitude };
    const view = viewport();
    const result = layoutMapUsers({ ...source, selfGpsPoint: gps }, Array.from({ length: 30 }, (_, i) => dot(`other-${i}`)), view);
    const selfPixel = view.project([gps.longitude, gps.latitude]);
    for (const group of result.groups.filter((group) => group.kind !== 'self')) {
      const pixel = view.project([group.displayPoint!.longitude, group.displayPoint!.latitude]);
      expect(Math.hypot(pixel.x - selfPixel.x, pixel.y - selfPixel.y)).toBeGreaterThanOrEqual(48);
    }
    expect(result.groups.find((group) => group.kind === 'self')!.displayPoint).toEqual(gps);
    expect(result.groups.filter((group) => group.kind !== 'self').reduce((sum, group) => sum + group.count, 0)).toBe(30);
  });

  it('prioritizes a matched peer as an individual marker instead of hiding her in overflow', () => {
    const dots = Array.from({ length: 50 }, (_, i) => dot(`user-${String(i).padStart(2, '0')}`));
    const current = { ...source, roomMemberIds: new Set(dots.map((person) => person.userId)), matchCounts: new Map([['user-49', 3]]) };
    const result = layoutMapUsers(current, dots, viewport());
    expect(result.groups.find((group) => group.userIds.includes('user-49'))).toMatchObject({ count: 1, matchCount: 3, userIds: ['user-49'] });
    expect(result.groups.filter((group) => group.kind !== 'self').reduce((sum, group) => sum + group.count, 0)).toBe(50);
  });

  it('bounds marker count while accounting for every person exactly once, stably across refresh order', () => {
    const dots = Array.from({ length: 100 }, (_, i) => dot(`person-${String(i).padStart(3, '0')}`, i % 2 === 0));
    const current = { ...source, roomMemberIds: new Set(dots.slice(0, 50).map((person) => person.userId)) };
    const layout = layoutMapUsers(current, dots, viewport());
    const others = layout.groups.filter((group) => group.kind !== 'self');
    expect(others.length).toBeLessThanOrEqual(12);
    expect(others.reduce((sum, group) => sum + group.count, 0)).toBe(100);
    expect(new Set(others.flatMap((group) => group.userIds)).size).toBe(100);
    expect(others.reduce((sum, group) => sum + group.travelers, 0)).toBe(50);
    expect(others.some((group) => group.kind === 'room' && group.count > 1)).toBe(true);
    expect(others.some((group) => group.kind === 'other' && group.count > 1)).toBe(true);
    expect(layoutMapUsers(current, [...dots].reverse(), viewport())).toEqual(layout);
  });

  it('keeps summaries beside me when zoomed out, and expands them again on zoom', () => {
    const dots = [dot('friend'), dot('stranger'), dot('stranger2')];
    const collapsed = layoutMapUsers(source, dots, viewport(100));
    expect(collapsed.groups.filter((group) => group.kind !== 'self').map((group) => group.offset)).toEqual([[-36, 0], [36, 0]]);
    expect(collapsed.groups.find((group) => group.kind === 'other')!.count).toBe(2);
    expect(layoutMapUsers(source, dots, viewport()).groups.filter((group) => group.offset)).toEqual([]);
  });

  it('uses Place membership without GPS, retains travelers, and keeps nonmembers at their public points', () => {
    const place = { latitude: 48.85, longitude: 2.35 };
    const current = { selfUserId: 'me', roomMemberIds: new Set(['me', 'friend', 'visitor']), roomTravelerIds: new Set(['visitor']) };
    const { groups, boundary } = layoutMapUsers(current, [dot('outsider'), dot('friend')], viewport(), place);
    expect(boundary).toHaveLength(5);
    expect(groups.find((group) => group.kind === 'self')).toMatchObject({ ...place, userIds: ['me'] });
    expect(groups.find((group) => group.userIds.includes('friend'))).toMatchObject({ ...place, count: 1 });
    expect(groups.find((group) => group.userIds.includes('visitor'))!.travelers).toBe(1);
    const outsider = groups.find((group) => group.userIds.includes('outsider'))!;
    expect(outsider).toMatchObject({ latitude: center.latitude, longitude: center.longitude });
    expect(outsider.displayPoint).toBeUndefined();
    expect(layoutMapUsers(current, [], viewport(25_000, 13), place).boundary).toEqual([]);
  });

  it('includes Place members beyond the loaded page in the overflow count', () => {
    const place = { latitude: 48.85, longitude: 2.35, memberCount: 1_001 };
    const current = { selfUserId: 'me', roomMemberIds: new Set(['friend', 'visitor']) };
    const { groups } = layoutMapUsers(current, [], viewport(), place);
    const others = groups.filter((group) => group.kind !== 'self');
    expect(others.reduce((sum, group) => sum + group.count, 0)).toBe(1_000);
    expect(others.flatMap((group) => group.userIds).sort()).toEqual(['friend', 'visitor']);
    expect(others.some((group) => group.count === 998 && group.userIds.length === 0)).toBe(true);
    const pending = layoutMapUsers({ ...current, roomMemberIds: new Set<string>() }, [], viewport(), place);
    expect(pending.groups.find((group) => group.kind === 'room')!.count).toBe(1_000);
  });

  it('does not move people outside my cell or invent a location with GPS off', () => {
    const distant = { ...dot('distant'), latitude: center.latitude + 1 };
    const { groups } = layoutMapUsers(source, [distant], viewport());
    expect(groups.find((group) => group.userIds.includes('distant'))!.displayPoint).toBeUndefined();
    const noLocation = { selfUserId: 'me', roomMemberIds: new Set<string>() };
    expect(layoutMapUsers(noLocation, [], viewport())).toEqual({ groups: [], boundary: [] });
  });

  it.each([400, 1_000, 10_000, 50_000] as const)('uses the selected %i m grid, including high latitude and antimeridian wrapping', (precision) => {
    const point = snapPublicLocation({ latitude: 80, longitude: 179.999 }, precision);
    const bounds = publicLocationBounds(point);
    expect((bounds.north - bounds.south) * 111_320).toBeCloseTo(precision);
    expect((bounds.east - bounds.west) * 111_320 * Math.cos(point.latitude * Math.PI / 180)).toBeCloseTo(precision);
    const wrapped = { ...point, longitude: point.longitude > 179 ? point.longitude - 360 : point.longitude };
    expect(publicLocationContains(point, wrapped)).toBe(true);
    const { boundary } = layoutMapUsers({ ...source, selfPoint: point }, [], viewport());
    expect(boundary.every((vertex) => Math.abs(vertex[0] - point.longitude) < 2)).toBe(true);
  });
});
