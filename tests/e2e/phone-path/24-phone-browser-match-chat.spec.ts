/**
 * Phone ↔ browser Talk, match and DM in both directions (OPEN-121 follow-on, 2026-11-29). The
 * shared talk-match-chat journey runs twice between Alice on phone A (her core in the phone node)
 * and Web, a plain browser on the hub (its core in the web worker): first the phone writes the
 * Talk and the browser answers, then the other way round. Each time the answer matches, both get
 * the conversation, the direct link connects and a DM reaches the other screen.
 * phone-path/13 covers only the Talk's arrival (J-TALK-06); phone↔phone is phone-path/02 and
 * browser↔browser stage2/99-talk-match-chat-journey.
 */
import { expect, test } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath, userId, type JourneyUser } from './phone-path-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('Phone and browser: Talk, match and chat both ways', () => {
  let phone: JourneyUser | undefined;
  let web: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(phone, web);
    phone = web = undefined;
  });

  test('phone writes, browser answers → match → DM', async ({ browser }) => {
    test.setTimeout(300_000);
    phone = await openUser(browser, 'Alice', 'phoneA');
    web = await openUser(browser, 'Web', 'hub');
    const { timings } = await talkMatchChatJourney(actor(phone), actor(web));
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });

  test('browser writes, phone answers → match → DM', async ({ browser }) => {
    test.setTimeout(300_000);
    web = await openUser(browser, 'Web', 'hub');
    phone = await openUser(browser, 'Alice', 'phoneA');
    const { timings } = await talkMatchChatJourney(actor(web), actor(phone));
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });

  // BUG-2 (2026-12-24). A browser gives its own address as a `<uuid>.local` name, and on another
  // network nobody can look it up. The phone waited 10 s for that before it answered, as long as a
  // whole attempt, so it never answered in time. Other specs turn the hiding off (WEBRTC_CHROMIUM_ARGS).
  test('a browser that hides its address offers; the phone answers in time', async ({ browser }) => {
    test.setTimeout(300_000);
    phone = await openUser(browser, 'Alice', 'phoneA');
    web = await openUser(browser, 'Web', 'hub', { initScript: () => {
      const uuid = crypto.randomUUID.bind(crypto);
      // The lower id offers the link: the browser's starts with zeros.
      crypto.randomUUID = () => `00000000${uuid().slice(8)}` as ReturnType<typeof uuid>;
      const toJSON = RTCIceCandidate.prototype.toJSON;
      RTCIceCandidate.prototype.toJSON = function hidden(this: RTCIceCandidate) {
        const init = toJSON.call(this);
        return { ...init, candidate: init.candidate?.replace(/^((?:\S+ ){4})\S+(.* typ host)/, `$1${uuid()}.local$2`) };
      };
      const info = console.info.bind(console);
      const links: string[] = (window as any).__p2pLinks = [];
      console.info = (...args: unknown[]) => { if (String(args[0]).startsWith('[p2p]')) links.push(String(args[0])); info(...args); };
    } });
    expect(await userId(web.page) < await userId(phone.page), 'the browser must be the one who offers').toBe(true);
    const { timings } = await talkMatchChatJourney(actor(web), actor(phone));
    const links = await web.page.evaluate(() => (window as any).__p2pLinks as string[]);
    test.info().annotations.push({ type: 'timing', description: JSON.stringify({ ...timings, links }) });
    expect(links.filter((line) => line.includes('timed out')), 'the phone did not answer in time').toEqual([]);
    expect(links.some((line) => line.includes('connected (offering side)'))).toBe(true);
  });
});
