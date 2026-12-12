/**
 * The Place journey (docs/testing/journey-coverage.md, J-PLACE-01..07 and J-MAP-01's tap), written once: phone-path/01
 * runs it with two phone nodes and a plain web user, staged/stage2/99 with three web users on one
 * hub. Each step is checked on the OTHER user's screen or in the hub's own data, never only on the
 * screen of the person who acted.
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  clickAppBarAction,
  createPlace,
  currentRoomId,
  enterRoomFromList,
  hubActiveRoomIds,
  hubListsPlace,
  hubRoomMembers,
  JOURNEY_COORDS,
  memberItem,
  returnHome,
  userId,
  waitForRoomRow,
} from '../phone-path/phone-path-helpers';

export type PlaceJourneyOptions = {
  request: APIRequestContext;
  /** The hub every user's device talks to (directly, or through its phone node). */
  hubUrl: string;
  creator: Page;
  finder: Page;
  /** Opened only after both have left: someone who never saw the Place while it had people. */
  openLateViewer: () => Promise<Page>;
};

async function expectMapMarker(page: Page, placeId: string): Promise<void> {
  await clickAppBarAction(page, '#chatroom-map-view-btn');
  await expect(page.locator('#chatroom-map')).toHaveClass(/maplibregl-map/, { timeout: 20_000 });
  await expect(page.locator(`.chatroom-map-marker[data-chatroom-id="${placeId}"]`)).toBeVisible({ timeout: 20_000 });
}

export async function placeJourney({ request, hubUrl, creator, finder, openLateViewer }: PlaceJourneyOptions): Promise<string> {
  // J-PLACE-01: creating a Place succeeds and the creator stands in it.
  const placeId = await createPlace(creator, `Journey Cafe ${Date.now()}`);
  await expectMapMarker(creator, placeId);

  // J-PLACE-02: the hub knows the Place (it did not stay on the creator's device)…
  await expect.poll(() => hubListsPlace(request, placeId, hubUrl), { timeout: 20_000, message: 'hub never listed the Place' }).toBe(true);
  const creatorId = await userId(creator);
  await expect.poll(() => hubRoomMembers(request, placeId, hubUrl), { timeout: 20_000, message: 'hub never saw the creator in the Place' })
    .toContain(creatorId);
  // …and lists it among rooms with people, which is what other users' room lists show.
  await expect.poll(() => hubActiveRoomIds(request, JOURNEY_COORDS, hubUrl), { timeout: 20_000, message: 'hub active-rooms list lacks the occupied Place' })
    .toContain(placeId);

  // J-PLACE-03: the other user finds it in their list and enters it.
  await enterRoomFromList(finder, placeId);
  const finderId = await userId(finder);

  // J-PLACE-04: the hub has both members, and each sees the other in the room's member list.
  await expect.poll(() => hubRoomMembers(request, placeId, hubUrl), { timeout: 30_000, message: 'hub does not have both members' })
    .toEqual(expect.arrayContaining([creatorId, finderId]));
  await expect(memberItem(creator, finderId)).toBeAttached({ timeout: 30_000 });
  await expect(memberItem(finder, creatorId)).toBeAttached({ timeout: 30_000 });

  // J-PLACE-05: both leave; the Place is empty but stays listed for the finder…
  await returnHome(finder);
  await returnHome(creator);
  await waitForRoomRow(finder, placeId);

  // …and for someone who opens the app only now (J-PLACE-06 on the phone route: a web user).
  const late = await openLateViewer();
  await waitForRoomRow(late, placeId);
  await expectMapMarker(late, placeId);

  // J-MAP-01: tapping the Place on the map opens it (a real click: the marker must be hittable,
  // not covered by the map's own layers). Checked in the hub's data and, below, on the finder's.
  const lateId = await userId(late);
  await late.locator(`.chatroom-map-marker[data-chatroom-id="${placeId}"]`).click({ timeout: 10_000 });
  await expect.poll(() => currentRoomId(late), { timeout: 30_000, message: 'tapping the map marker did not open the Place' }).toBe(placeId);
  await expect.poll(() => hubRoomMembers(request, placeId, hubUrl), { timeout: 30_000, message: 'hub never saw the map visitor in the Place' })
    .toContain(lateId);

  // J-PLACE-07: the Place can be entered again; the finder sees who came in from the map.
  await enterRoomFromList(finder, placeId);
  expect(await currentRoomId(finder)).toBe(placeId);
  await expect(memberItem(finder, lateId)).toBeAttached({ timeout: 30_000 });
  return placeId;
}
