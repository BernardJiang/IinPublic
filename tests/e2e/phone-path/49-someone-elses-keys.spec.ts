/**
 * Phone path 49 — nobody can publish other keys for somebody else, nor speak for them. Bob is on a phone. A stranger who knows his user ID
 * gives the hub a pair of its own for it, over the API and over the shared graph. Then Alice, who has never met Bob,
 * meets him, they match and chat, and she writes to him while his phone is off. The hub must still name Bob's keys, the
 * waiting message must not open with the stranger's, and Bob must read it.
 */
import { MAILBOX_LOOK_HEADER, signMailboxLook } from '../../../src/shared/mailbox-look';
import { hubMailbox, strangerLooks } from '../helpers/hub-mailbox';
import SEA from 'gun/sea';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signOwnWord } from '../../../src/shared/own-word';
import { userIdForKeys } from '../../../src/shared/user-key-id';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import type { TestActor } from '../helpers/test-actor';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { SETTINGS_SECTION, openSettingsSection } from '../helpers/settings-nav';
import { closeUsers, memberItem, openCurrentRoom, openUser, resetPhonePath, specDataDir, stageName, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS, phonePathURL } from './phone-path-ports';

type Keys = { pub: string; epub: string };
type Pair = Keys & { priv: string; epriv: string };

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

const publicKeys = (page: Page): Promise<Keys> => page.evaluate(() => {
  const pair = (window as any).__iinpublic_app.getApp().gunService.getStoredPair();
  return { pub: pair.pub, epub: pair.epub };
});

const keysOnHub = async (request: APIRequestContext, id: string): Promise<Keys> => {
  const response = await request.get(`${phonePathURL('hub')}/api/users/${encodeURIComponent(id)}`);
  const record = response.ok() ? await response.json() : {};
  return { pub: record.pub ?? '', epub: record.epub ?? '' };
};

/** One message to the hub's shared graph from a program of its own; resolves with the hub's answer to it. */
async function askHubGraph(message: Record<string, unknown>): Promise<any> {
  const id = Math.random().toString(36).slice(2, 11);
  const socket = new WebSocket(`${phonePathURL('hub').replace('http', 'ws')}/gun`);
  try {
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no connection to the hub graph')); });
    return await new Promise((resolve) => {
      let timer = setTimeout(() => resolve(null), 3_000);
      const put: Record<string, any> = {};
      socket.onmessage = (event) => {
        const parsed = JSON.parse(String(event.data));
        // Several answers can come in one frame, each as text; Gun sends a record in parts of nine fields.
        for (const part of Array.isArray(parsed) ? parsed : [parsed]) {
          const answer = typeof part === 'string' ? JSON.parse(part) : part;
          if (answer?.['@'] !== id) continue;
          for (const [soul, node] of Object.entries(answer.put ?? {})) put[soul] = { ...put[soul], ...(node as object) };
          clearTimeout(timer);
          timer = setTimeout(() => resolve({ ...answer, put }), 300);
        }
      };
      socket.send(JSON.stringify({ '#': id, ...message }));
    });
  } finally {
    socket.close();
  }
}

const recordInGraph = async (id: string): Promise<Record<string, unknown>> =>
  (await askHubGraph({ get: { '#': `users/${id}` } }))?.put?.[`users/${id}`] ?? {};

/** The stranger writes `nodes` into the shared graph, with a mark of its own: once that is there, the rest was there too. */
async function strangerWrites(nodes: Record<string, Record<string, unknown>>): Promise<void> {
  const mark = `stranger-marks/${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const put = Object.fromEntries(Object.entries({ ...nodes, [mark]: { here: true } }).map(([soul, fields]) => [
    soul, { _: { '#': soul, '>': Object.fromEntries(Object.keys(fields).map((key) => [key, Date.now()])) }, ...fields },
  ]));
  await askHubGraph({ put });
  await expect.poll(async () => (await askHubGraph({ get: { '#': mark } }))?.put?.[mark]?.here, { timeout: 20_000, message: 'the stranger\'s write never reached the hub' })
    .toBe(true);
}

test.describe('Somebody else\'s keys', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;

  test.beforeEach(async ({ request }) => { await resetPhonePath(request); });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
  });

  test('a stranger publishes other keys for Bob; Alice\'s message still reaches him and opens only with his', async ({ browser, request }) => {
    test.setTimeout(300_000);
    const dataDir = specDataDir('own-keys', PHONE_PATH_SPEC_PORTS.ownKeysPhone);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.ownKeysPhone, PHONE_PATH_PORTS.hub, dataDir);
    bob = await openUser(browser, 'Bob', 'phoneB', { baseUrl: phone.url });
    const bobId = await userId(bob.page);
    const bobKeys = await publicKeys(bob.page);
    expect(userIdForKeys(bobKeys), 'a new user\'s ID is made from their keys').toBe(bobId);
    await expect.poll(() => keysOnHub(request, bobId), { timeout: 30_000, message: 'Bob never reached the hub' }).toEqual(bobKeys);

    const stranger = await (SEA as any).pair() as Pair;
    const refused = await request.post(`${phonePathURL('hub')}/api/users`, { data: { id: bobId, stageName: 'Bob', pub: stranger.pub, epub: stranger.epub } });
    expect(refused.status(), 'the API took other keys for Bob').toBe(401);
    await strangerWrites({ [`users/${bobId}`]: { pub: stranger.pub, epub: stranger.epub } });
    await strangerWrites({ [`users/${bobId}`]: { epub: stranger.epub } });
    // The graph may lack his keys (the API's record has them), but it never names others.
    const inGraph = await recordInGraph(bobId);
    expect({ pub: inGraph.pub ?? bobKeys.pub, epub: inGraph.epub ?? bobKeys.epub }, 'the shared graph took other keys for Bob').toEqual(bobKeys);
    expect(await keysOnHub(request, bobId)).toEqual(bobKeys);

    alice = await openUser(browser, 'Alice', 'hub');
    await talkMatchChatJourney(actor(alice), actor(bob));
    const aliceKeys = await publicKeys(alice.page);

    // Bob's phone goes off, the stranger tries once more, and Alice writes.
    const context = bob.context;
    await bob.page.close();
    await phone.stop();
    await strangerWrites({ [`users/${bobId}`]: { pub: stranger.pub, epub: stranger.epub } });
    const mailbox = () => hubMailbox(phonePathURL('hub'), bobId);
    const before = new Set((await mailbox()).map((envelope) => envelope.id));
    const text = `only for Bob ${Date.now()}`;
    await reopenConversationFromContacts(alice.page, bobId);
    await alice.page.locator('#conversation-message-input').fill(text);
    await alice.page.locator('#send-conversation-message').click();
    let waiting: { id: string; ciphertext: string } | undefined;
    await expect.poll(async () => {
      waiting = (await mailbox()).find((envelope) => !before.has(envelope.id) && envelope.id.startsWith('mbx_dm_'));
      return Boolean(waiting);
    }, { timeout: 90_000, message: 'the message never waited for Bob' }).toBe(true);
    // Nobody but Bob learns that something waits, let alone what: not without a signature, nor with the stranger's.
    expect(await strangerLooks(phonePathURL('hub'), bobId)).toBe(401);
    const signed = { [MAILBOX_LOOK_HEADER]: await signMailboxLook(bobId, stranger) };
    expect((await request.get(`${phonePathURL('hub')}/api/mailbox/${encodeURIComponent(bobId)}`, { headers: signed })).status()).toBe(401);
    const { senderEpub, ct } = JSON.parse(waiting!.ciphertext) as { senderEpub: string; ct: string };
    expect(senderEpub).toBe(aliceKeys.epub);
    const opened = await (SEA as any).decrypt(ct, await (SEA as any).secret(senderEpub, stranger));
    expect(opened, 'the stranger can open the message').toBeFalsy();

    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.ownKeysPhone, PHONE_PATH_PORTS.hub, dataDir);
    bob = await openUser(browser, 'Bob', 'phoneB', { baseUrl: phone.url, context });
    expect(await userId(bob.page)).toBe(bobId);
    await reopenConversationFromContacts(bob.page, await userId(alice.page));
    await waitForMessageVisible(bob.page, text, 120_000);
  });

  test('a stranger cannot change Bob\'s name or picture, nor block for him; his own new name reaches Alice', async ({ browser, request }) => {
    test.setTimeout(180_000);
    const hub = phonePathURL('hub');
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.ownKeysPhone, PHONE_PATH_PORTS.hub, specDataDir('own-words', PHONE_PATH_SPEC_PORTS.ownKeysPhone));
    [bob, alice] = await Promise.all([openUser(browser, 'Bob', 'phoneB', { baseUrl: phone.url }), openUser(browser, 'Alice', 'hub')]);
    const [bobId, aliceId] = [await userId(bob.page), await userId(alice.page)];
    const bobsName = await stageName(bob.page);
    const bobAtHub = async (): Promise<Record<string, any>> => (await request.get(`${hub}/api/users/${encodeURIComponent(bobId)}`)).json();
    await expect.poll(async () => (await bobAtHub()).stageName, { timeout: 30_000, message: 'Bob never reached the hub' }).toBe(bobsName);
    const picture = (await bobAtHub()).headshot;
    const bobsWord = (await recordInGraph(bobId)).signed as string;
    expect(bobsWord, 'the hub shares the record as Bob signed it').toBeTruthy();

    const stranger = await (SEA as any).pair() as Pair;
    const strangerSays = { id: bobId, stageName: 'Stranger', headshot: '😈', languages: ['en'], profile: [], interests: [] };
    const signed = await signOwnWord('record', bobId, strangerSays, stranger);
    const block = await signOwnWord('block', bobId, { about: aliceId, blocked: true }, stranger);
    const say = async (path: string, data: object): Promise<number> => (await request.post(`${hub}/api/users${path}`, { data })).status();
    const attempts = async (): Promise<void> => {
      expect(await say('', strangerSays)).toBe(401);
      expect(await say('', { id: bobId, signed })).toBe(409);
      expect(await say(`/${bobId}/blocks`, { targetId: aliceId })).toBe(401);
      expect(await say(`/${bobId}/blocks`, { targetId: aliceId, signed: block })).toBe(409);
      await strangerWrites({
        [`users/${bobId}`]: { stageName: 'Stranger', headshot: '😈', signed },
        [`user-public-profile/${bobId}`]: { headshot: '😈' },
      });
    };
    await attempts();
    expect(await bobAtHub()).toMatchObject({ stageName: bobsName, ...(picture ? { headshot: picture } : {}) });
    expect(await recordInGraph(bobId)).toMatchObject({ stageName: bobsName, signed: bobsWord });
    expect((await (await request.get(`${hub}/api/users/${bobId}/block-status/${aliceId}`)).json()).eitherBlocked).toBe(false);

    await openCurrentRoom(alice.page);
    await expect(memberItem(alice.page, bobId)).toContainText(bobsName, { timeout: 60_000 });

    await bob.page.locator('.nav-btn[data-view="settings"]').click();
    await openSettingsSection(bob.page, SETTINGS_SECTION.profile);
    await bob.page.locator('#settings-stage-name-input').fill('Robert');
    await bob.page.locator('#settings-stage-name-input').blur();
    await expect.poll(async () => (await bobAtHub()).stageName, { timeout: 30_000, message: 'Bob\'s new name never reached the hub' }).toBe('Robert');
    // What Bob said before is true to his keys, but it is over.
    expect(await say('', { id: bobId, signed: bobsWord })).toBe(409);
    await strangerWrites({ [`users/${bobId}`]: { signed: bobsWord } });
    await attempts();
    expect((await bobAtHub()).stageName).toBe('Robert');
    await expect(memberItem(alice.page, bobId)).toContainText('Robert', { timeout: 60_000 });
  });
});
