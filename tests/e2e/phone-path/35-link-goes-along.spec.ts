/**
 * Two linked phones that go to the same Place keep their link. The first one used to close it on
 * leaving, and it was built again there: 5-7 s on mobile data before a Talk could go out (BUG-2,
 * 2026-12-24). Here every signal that could build a link is held back from the moment they leave,
 * so only the old link can carry the Talk.
 */
import { expect, test, type Browser } from '@playwright/test';
import { forceJoinRoom } from '../native-app/helpers/native-app';
import {
  closeUsers, createPlace, enterRoomFromList, openUser, resetPhonePath, startPhoneNode, userId, waitForRoomRow,
  type JourneyUser, type SpecPhoneNode,
} from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';
import { signalForwarder, type SignalForwarder } from './signal-forwarder';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** How long after the first one the second person goes. */
const SECOND_FOLLOWS_MS = 3_000;
/** As on mobile data: the old room's list still changes while the hub is told about the move. */
const HUB_ANSWER_MS = 1_000;

const links = (user: JourneyUser) => user.page.evaluate(async () => {
  const d = await (window as any).__iinpublic_peer_test().meshDiagnostics();
  return { room: String(d.roomId ?? ''), ready: d.manifestReadyNeighborCount as number, talked: d.connectedNeighborCount as number };
});

async function broadcast(user: JourneyUser, title: string): Promise<void> {
  await user.page.evaluate((text) => {
    (window as any).__iinpublic_app.getApp().uiManager.emit('createTalk', {
      title: text, type: 'flow', language: 'en', isAdult: false, tags: [], selfAnswers: [], isPublic: true, sendToChatroom: true,
      questions: [{ id: 'q_1', text, answers: [
        { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
      ] }],
    });
  }, title);
}

const received = (user: JourneyUser, title: string) => user.page.evaluate(async (wanted) => {
  const rows = (await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? [];
  return rows.some((row: any) => row?.title === wanted);
}, title);

/** Moves the user, and says which rooms their links were in on the way ('' = in none). */
async function goTo(user: JourneyUser, roomId: string): Promise<string[]> {
  const way: string[] = [];
  let moving = true;
  const watch = (async () => {
    while (moving) {
      const { room } = await links(user);
      if (way.at(-1) !== room) way.push(room);
      await user.page.waitForTimeout(50);
    }
  })();
  await forceJoinRoom(user.page, roomId);
  moving = false;
  await watch;
  return way;
}

/** Whether `user` would send a Talk for this room to `other`. */
async function lists(user: JourneyUser, other: JourneyUser): Promise<boolean> {
  const otherId = await userId(other.page);
  return user.page.evaluate(async (id) => {
    const app = (window as any).__iinpublic_app.getApp();
    const receivers = await app.resolveBroadcastReceivers(app.currentChatroomId, app.uiManager.getCurrentChatroomMembers());
    return receivers.some((receiver: { userId: string }) => receiver.userId === id);
  }, otherId);
}

test.describe('Two linked phones that change rooms', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phones: SpecPhoneNode[] = [];
  let forwarder: SignalForwarder | undefined;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => {
    await closeUsers(alice, bob);
    await Promise.all(phones.map((phone) => phone.stop()));
    forwarder?.close();
    phones = [];
    alice = bob = forwarder = undefined;
  });

  /** Both on their own phone, linked by a Talk in the room they are in; from then on no new link can be made. */
  async function linkedPair(browser: Browser, meet: (a: JourneyUser, b: JourneyUser) => Promise<void>): Promise<[JourneyUser, JourneyUser]> {
    forwarder = await signalForwarder(PHONE_PATH_PORTS.hub);
    const hub = forwarder.port;
    phones = await Promise.all([PHONE_PATH_SPEC_PORTS.lateLinkPhone, PHONE_PATH_SPEC_PORTS.restartPhone].map((port) => startPhoneNode(port, hub)));
    [alice, bob] = await Promise.all([
      openUser(browser, 'Alice', 'phoneA', { baseUrl: phones[0]!.url }),
      openUser(browser, 'Bob', 'phoneB', { baseUrl: phones[1]!.url }),
    ]);
    const [a, b] = [alice, bob];
    await meet(a, b);
    await expect.poll(() => lists(a, b), { timeout: 90_000, message: 'Alice should see Bob' }).toBe(true);
    const first = `Before they go ${Date.now()}`;
    await broadcast(a, first);
    await expect.poll(() => received(b, first), { timeout: 60_000, message: 'Bob should receive the first Talk' }).toBe(true);
    forwarder.hold();
    forwarder.slowRooms(HUB_ANSWER_MS);
    return [a, b];
  }

  /** Alice's Talk for the next room, sent while she is alone there, must not reach Bob where he is. */
  async function aloneThere(a: JourneyUser, b: JourneyUser): Promise<string> {
    const alone = `Alone there ${Date.now()}`;
    await broadcast(a, alone);
    await a.page.waitForTimeout(SECOND_FOLLOWS_MS);
    expect(await received(b, alone), 'Bob is still in the old room: a Talk for the other one is not for him yet').toBe(false);
    expect((await links(a)).ready, 'Alice has no link in the new room').toBe(0);
    return alone;
  }

  async function talkBothWays(a: JourneyUser, b: JourneyUser): Promise<void> {
    for (const [from, to, name] of [[a, b, 'Bob'], [b, a, 'Alice']] as const) {
      const title = `To ${name} ${Date.now()}`;
      const sentAt = Date.now();
      await broadcast(from, title);
      await expect.poll(() => received(to, title), { timeout: 20_000, message: `${name} should receive the Talk over the old link` }).toBe(true);
      console.log(`[timing] the Talk to ${name} took ${Date.now() - sentAt} ms`);
    }
  }

  test('from Nearby to a Place: the same link goes on there, and nothing passes in between', async ({ browser }) => {
    test.setTimeout(240_000);
    const [a, b] = await linkedPair(browser, async () => undefined);
    const place = await createPlace(a.page, `Goes along ${Date.now()}`);
    const alone = await aloneThere(a, b);
    await waitForRoomRow(b.page, place);
    const followedAt = Date.now();
    await enterRoomFromList(b.page, place);
    // The Talk that waited for somebody is what the link is needed for.
    await expect.poll(() => received(b, alone), { timeout: 40_000, message: 'Bob should receive the waiting Talk over the old link' }).toBe(true);
    console.log(`[timing] the waiting Talk came ${Date.now() - followedAt} ms after Bob followed`);
    await talkBothWays(a, b);
  });

  test('from one room to the next, twice: the old room\'s late member list does not take the link back', async ({ browser }) => {
    test.setTimeout(240_000);
    const run = `goes-along-${Date.now()}`;
    const [a, b] = await linkedPair(browser, async (one, two) => {
      await Promise.all([one, two].map((user) => forceJoinRoom(user.page, run)));
    });
    let from = run;
    for (const next of [`${run}-2`, `${run}-3`]) {
      const way = await goTo(a, next);
      console.log(`[timing] her links were in ${way.map((room) => room || 'no room').join(' → ')}`);
      expect(way.lastIndexOf(from), 'once out of the old room, her links do not go back to it').toBeLessThanOrEqual(0);
      from = next;
      await aloneThere(a, b);
      const followedAt = Date.now();
      await forceJoinRoom(b.page, next);
      await expect.poll(async () => (await links(a)).ready + (await links(b)).ready, { timeout: 30_000, intervals: [100], message: 'the old link should go on in the next room' }).toBe(2);
      console.log(`[timing] the link was ready ${Date.now() - followedAt} ms after Bob followed`);
      await talkBothWays(a, b);
    }
  });
});
