/**
 * D10 on the phone route: a file cut off while it arrives
 * (2026-12-22). The bytes live in each phone's node; Bob's asks Alice's over their DM link.
 */
import * as fs from 'node:fs';
import { expect, test, type APIRequestContext } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import {
  PHONE_NODE_CORE_TOKEN, closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, userId,
  type JourneyUser, type SpecPhoneNode,
} from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });
const FILE_BYTES = 12 * 1024 * 1024;

test.describe('A file cut off while it arrives', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => { await resetPhonePath(request); });
  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    dataDir = '';
  });

  test('Bob\'s node is killed while a file arrives; restarted with no window, it gets the whole file', async ({ browser, request }) => {
    test.setTimeout(420_000);
    dataDir = specDataDir('file-receiver', PHONE_PATH_SPEC_PORTS.fileReceiverPhone);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.fileReceiverPhone, PHONE_PATH_PORTS.hub, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB', { baseUrl: phone.url });
    await talkMatchChatJourney(actor(alice), actor(bob));
    const bobId = await userId(bob.page);
    const pair = await bob.page.evaluate(() => (window as any).__iinpublic_app.getApp().gunService.getStoredPair());
    const core = async (api: APIRequestContext, body: Record<string, unknown>) => {
      const response = await api.post(`${phone!.url}/api/core`, { headers: { Authorization: `Bearer ${PHONE_NODE_CORE_TOKEN}` }, data: { request: body } });
      expect(response.ok(), await response.text()).toBe(true);
      return (await response.json()) as { value?: any };
    };
    const pending = async () => Object.keys((await core(request, { name: 'collection.snapshot', collection: 'pendingFiles' })).value ?? {});
    const held = async (cid: string) => Buffer.from((await core(request, { name: 'content.get', cid, localOnly: true })).value?.bytes ?? '', 'base64').length;

    // Bob's app is closed; Alice sends a large file in their chat.
    await bob.page.close();
    await reopenConversationFromContacts(alice.page, bobId);
    await alice.page.locator('#conversation-attach-input').setInputFiles({ name: 'trip.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(FILE_BYTES, 'iinpublic') });
    let cid = '';
    await expect.poll(async () => { cid = (await pending())[0] ?? ''; return cid; }, { timeout: 90_000, intervals: [100], message: 'the share never reached Bob\'s node' }).not.toBe('');
    await phone.kill();

    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.fileReceiverPhone, PHONE_PATH_PORTS.hub, dataDir);
    expect(await pending(), 'the node forgot the file it was getting').toEqual([cid]);
    expect(await held(cid), 'the file had arrived before the kill: nothing was interrupted').toBe(0);
    await core(request, { name: 'peer.resume', pair });
    const startedAt = Date.now();
    await expect.poll(() => held(cid), { timeout: 180_000, intervals: [1_000], message: 'the restarted node did not get the file' }).toBe(FILE_BYTES);
    test.info().annotations.push({ type: 'timing', description: `file complete ${Math.round((Date.now() - startedAt) / 1000)} s after resuming` });
    await expect.poll(pending).toEqual([]);
  });
});
