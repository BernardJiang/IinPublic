/**
 * A Talk sent before the link to the other person is up goes out when the link opens. On mobile data
 * it waited for the node's next 15 s retry instead: 17 s for the first Talk, 3 runs of 3 (BUG-2,
 * 2026-12-24; native-app/29). Both phones reach the hub through a forwarder that holds back the
 * signals which open a link, so the Talk is always first. The phones give a held signal up after
 * 2.5 s, as on a slow network, and must send it again: a lost offer cost the whole 10 s attempt.
 * Both stay out of Nearby: in there they would be linked before they enter the room.
 */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { forceJoinRoom } from '../native-app/helpers/native-app';
import { closeUsers, openUser, resetPhonePath, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Twice the 2.5 s the phones wait for the hub, well before the 10 s end of the attempt and the 15 s retry. */
const LINK_HELD_MS = 5_000;
/** From the release of the signals to the Talk on Bob's phone: about 3 s; a new attempt takes 8 s or more. */
const ARRIVES_WITHIN_MS = 7_000;

/** Forwards everything to the hub; signals wait until `release()`. `lost()`: those given up meanwhile. */
async function holdingForwarder(hubPort: number): Promise<{ port: number; release(): void; lost(): number; close(): void }> {
  let lost = 0;
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const server = http.createServer((req, res) => {
    const forward = () => {
      const upstream = http.request({ host: '127.0.0.1', port: hubPort, path: req.url, method: req.method, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      upstream.on('error', () => res.destroy());
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    };
    if (req.url?.startsWith('/api/p2p/signaling-relay/')) {
      void released.then(() => {
        if (!res.destroyed) forward();
        else if (req.method === 'POST') lost += 1;
      });
    }
    else forward();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, release, lost: () => lost, close: () => { server.closeAllConnections(); server.close(); } };
}

test.describe('A Talk sent before the link is up', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phones: SpecPhoneNode[] = [];
  let forwarder: Awaited<ReturnType<typeof holdingForwarder>> | undefined;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => {
    await closeUsers(alice, bob);
    await Promise.all(phones.map((phone) => phone.stop()));
    forwarder?.close();
    phones = [];
    alice = bob = forwarder = undefined;
  });

  test('reaches the other phone as soon as the link opens', async ({ browser }) => {
    test.setTimeout(180_000);
    forwarder = await holdingForwarder(PHONE_PATH_PORTS.hub);
    const hub = forwarder.port;
    phones = await Promise.all([PHONE_PATH_SPEC_PORTS.lateLinkPhone, PHONE_PATH_SPEC_PORTS.restartPhone].map((port) => startPhoneNode(port, hub)));
    [alice, bob] = await Promise.all([
      openUser(browser, 'Alice', 'phoneA', { baseUrl: phones[0]!.url, extraQuery: { nearby: 'off' } }),
      openUser(browser, 'Bob', 'phoneB', { baseUrl: phones[1]!.url, extraQuery: { nearby: 'off' } }),
    ]);
    const [a, b] = [alice, bob];
    const room = `late-link-${Date.now()}`;
    await Promise.all([forceJoinRoom(a.page, room), forceJoinRoom(b.page, room)]);
    const bobId = await userId(b.page);
    await expect.poll(() => a.page.evaluate(async ({ roomId, other }) => {
      const app = (window as any).__iinpublic_app.getApp();
      const receivers = await app.resolveBroadcastReceivers(roomId, app.uiManager.getCurrentChatroomMembers());
      return receivers.some((receiver: { userId: string }) => receiver.userId === other);
    }, { roomId: room, other: bobId }), { timeout: 60_000, message: 'Alice should see Bob in the room' }).toBe(true);

    const title = `Before the link ${Date.now()}`;
    await a.page.evaluate((text) => {
      (window as any).__iinpublic_app.getApp().uiManager.emit('createTalk', {
        title: text, type: 'flow', language: 'en', isAdult: false, tags: [], selfAnswers: [], isPublic: true, sendToChatroom: true,
        questions: [{ id: 'q_1', text, answers: [
          { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
        ] }],
      });
    }, title);
    const arrived = () => b.page.evaluate(async (wanted) => {
      const rows = (await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? [];
      return rows.some((row: any) => row?.title === wanted);
    }, title);
    await a.page.waitForTimeout(LINK_HELD_MS);
    expect(await arrived(), 'the signals are held back: there is no link yet').toBe(false);

    const openedAt = Date.now();
    forwarder.release();
    await expect.poll(arrived, { timeout: 60_000, intervals: [100], message: 'Bob should receive the Talk' }).toBe(true);
    const took = Date.now() - openedAt;
    console.log(`[timing] the Talk arrived ${took} ms after the link could open; ${forwarder.lost()} signals had been lost`);
    expect(forwarder.lost(), 'a signal should have been lost on the way, or this proves nothing about sending it again').toBeGreaterThan(0);
    expect(took).toBeLessThan(ARRIVES_WITHIN_MS);
  });
});
