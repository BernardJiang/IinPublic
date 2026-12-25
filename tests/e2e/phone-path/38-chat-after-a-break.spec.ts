/**
 * A chat goes on after its connection broke (BUG-11, 2026-12-25). Bob's phone hears of a new connection
 * only by asking the hub, and a chat sends no knock: it was back after 4-6 s, and a message sent meanwhile
 * waited 3 s in the browser before it even left. Both directions, because the two ids decide who dials.
 */
import { expect, test, type Page } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { matchIntoConversation } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Chat = { conv: string; me: string; other: string };

/** The browser's end is gone. Bob's phone learns of it at once, or as after a lost network 5 s later. */
const breakLink = (page: Page, chat: Chat, noticedAfterMs: number): Promise<void> => page.evaluate(async ({ conv, me, other, wait }) => {
  const session = await (window as any).__iinpublic_app.getApp().conversationService.transport.sessionFor(conv, me, other);
  const { pc, dc } = session;
  for (const on of ['onicecandidate', 'onconnectionstatechange', 'oniceconnectionstatechange', 'ondatachannel']) pc[on] = null;
  for (const on of ['onopen', 'onmessage', 'onclose', 'onerror']) if (dc) dc[on] = null;
  session.pc = null; session.dc = null; session.closeTransport(); session.connectPromise = null; session.setState('idle');
  if (wait) setTimeout(() => pc.close(), wait); else pc.close();
}, { ...chat, wait: noticedAfterMs });

/** Sends, and says how long the chat's own connection took to be back. */
const sendAndLink = (page: Page, chat: Chat, text: string): Promise<number> => page.evaluate(async ({ conv, me, other, message }) => {
  const app = (window as any).__iinpublic_app.getApp();
  const started = Date.now();
  await app.conversationService.sendMessage(conv, me, message, { otherUserId: other });
  const session = await app.conversationService.transport.sessionFor(conv, me, other);
  while (Date.now() - started < 25_000) {
    if (session.getState() === 'connected') return Date.now() - started;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return 25_000;
}, { ...chat, message: text });

test.describe('A chat after its connection broke', () => {
  let web: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => { await closeUsers(web, bob); web = bob = undefined; });

  for (const [dials, prefix] of [['the browser', '00000000'], ['the phone', 'ffffffff']] as const) {
    test(`is connected again soon, and the message arrives once (${dials} dials)`, async ({ browser }) => {
      test.setTimeout(240_000);
      bob = await openUser(browser, 'Bob', 'phoneA');
      // The lower id dials.
      web = await openUser(browser, 'Web', 'hub', { initScript: prefix === '00000000'
        ? () => { const uuid = crypto.randomUUID.bind(crypto); crypto.randomUUID = () => `00000000${uuid().slice(8)}` as any; }
        : () => { const uuid = crypto.randomUUID.bind(crypto); crypto.randomUUID = () => `ffffffff${uuid().slice(8)}` as any; } });
      const [w, b] = [web, bob];
      const { conversationId, aliceId, bobId } = await matchIntoConversation(actor(w), actor(b));
      expect(aliceId < bobId, 'the test chose who dials').toBe(prefix === '00000000');
      const chat: Chat = { conv: conversationId, me: aliceId, other: bobId };

      let posted: (() => void) | undefined;
      w.page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/mailbox/')) posted?.(); });

      const links = { noticed: [] as number[], silent: [] as number[] };
      const leftAfter: number[] = [];
      const texts: string[] = [];
      for (const kind of ['silent', 'noticed', 'silent', 'noticed', 'silent', 'noticed'] as const) {
        // The connection is in use again. Each pause is another one: Bob's page looks for mail every 3 s,
        // and equal pauses would meet it at the same point every time.
        await pause(3_500 + texts.length * 700);
        await breakLink(w.page, chat, kind === 'silent' ? 5_000 : 0);
        await pause(100);
        const text = `after break ${texts.length + 1} (${kind})`;
        texts.push(text);
        const at = Date.now();
        posted = () => { leftAfter.push(Date.now() - at); posted = undefined; };
        const link = sendAndLink(w.page, chat, text);
        await expect(b.page.locator('#conversation-messages')).toContainText(text, { timeout: 20_000 });
        const shown = Date.now() - at;
        links[kind].push(await link);
        console.log(`[chat-break] ${dials} dials, ${kind}: connected after ${links[kind].at(-1)} ms, on Bob's screen after ${shown} ms`);
      }
      console.log(`[chat-break] ${dials} dials: the message left the browser after ${leftAfter.join(', ')} ms`);

      expect(median(links.noticed), 'connected again when the phone noticed the break').toBeLessThan(3_000);
      expect(median(links.silent), 'connected again when the phone did not notice').toBeLessThan(5_000);
      // Before the journal entry is complete, which takes a browser about 3 s.
      expect(leftAfter.length, 'messages went by the mailbox').toBeGreaterThan(0);
      expect(median(leftAfter), 'the message left the browser').toBeLessThan(1_500);
      // It may come by both ways; Bob sees it once.
      const shownText = await b.page.locator('#conversation-messages').innerText();
      for (const text of texts) expect(shownText.split(text).length - 1, text).toBe(1);
    });
  }
});
