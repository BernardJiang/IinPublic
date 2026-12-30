/**
 * Only the owner of a mailbox learns what waits in it: the app's own mailbox client, a phone's node and real SEA keys
 * against the real routes.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import SEA from 'gun/sea';
import { EmbeddedHubRelayClient } from '../../node-app/embedded-hub-relay-client';
import { registerMailboxRoutes, type RegisterMailboxRoutesDeps } from '../../server/routes/mailbox-routes';
import { BackgroundTalkAgent } from '../../server/services/background-talk-agent';
import { hubMailboxLookGate, nodeMailboxLookGate } from '../../server/services/mailbox-look-gate';
import { MailboxSenderLimits } from '../../server/services/mailbox-sender-limits';
import { MailboxStore } from '../../server/services/mailbox-store';
import { UserKeyRegistry } from '../../server/services/user-key-registry';
import { MAILBOX_LOOK_HEADER, MailboxLookSigner, signMailboxLook, type LookingPair } from '../../shared/mailbox-look';
import { userIdForKeys } from '../../shared/user-key-id';
import { WebMailboxClient } from '../../web/services/web-mailbox-client';

jest.mock('../../web/sea-gun', () => ({ getSEA: () => jest.requireActual('gun/sea') }));

const OLD_ALICE = '11111111-2222-4333-8444-555555555555';
const TOKEN = 't'.repeat(40);

describe('who may look into a mailbox', () => {
  let alice: LookingPair, mallory: LookingPair;
  let newAlice = '';
  const servers: Server[] = [];
  let keys: UserKeyRegistry;
  let store: MailboxStore;
  let hub = '';

  const serve = async (deps: RegisterMailboxRoutesDeps): Promise<string> => {
    const app = express();
    app.use(express.json());
    registerMailboxRoutes(app, { nodeEnv: 'test', ...deps });
    const server = await new Promise<Server>((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const status = async (path: string, init?: RequestInit, base = hub) => (await fetch(`${base}/api/mailbox/${path}`, init)).status;
  const app = (base: string, pair: LookingPair, now?: () => number) => new WebMailboxClient(base, new MailboxLookSigner(() => pair, now));
  const ids = async (client: WebMailboxClient, userId: string) => (await client.fetchEnvelopes(userId)).map((e) => e.id);

  beforeAll(async () => {
    [alice, mallory] = await Promise.all([SEA.pair(), SEA.pair()]) as unknown as [LookingPair, LookingPair];
    newAlice = userIdForKeys(alice);
  });

  beforeEach(async () => {
    keys = new UserKeyRegistry({ dir: null });
    store = new MailboxStore();
    hub = await serve({ mailboxStore: store, mayLook: hubMailboxLookGate(keys) });
    for (const recipientId of [newAlice, OLD_ALICE]) store.store({ id: 'mbx_dm_from_bob', recipientId, ciphertext: 'c' });
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); })));
  });

  it('with an ID made from its keys: only a look signed with those', async () => {
    expect(await status(newAlice)).toBe(401);
    expect(await status(`${newAlice}/wait?timeoutMs=50`)).toBe(401);
    expect(await ids(app(hub, mallory), newAlice)).toEqual([]);
    // Alice's own signature, but for another mailbox.
    expect(await status(newAlice, { headers: { [MAILBOX_LOOK_HEADER]: await signMailboxLook(OLD_ALICE, alice) } })).toBe(401);
    expect(await ids(app(hub, alice), newAlice)).toEqual(['mbx_dm_from_bob']);
  });

  it('with an older ID: an app that does not sign goes on, until the user\'s app has signed once', async () => {
    keys.accepts(OLD_ALICE, alice);
    expect(await status(OLD_ALICE)).toBe(200);
    // A stranger's signature is worth nothing and changes nothing for the old app.
    await ids(app(hub, mallory), OLD_ALICE);
    expect(await status(OLD_ALICE)).toBe(200);

    expect(await ids(app(hub, alice), OLD_ALICE)).toEqual(['mbx_dm_from_bob']);
    expect(await status(OLD_ALICE)).toBe(401);
    expect(await status(`${OLD_ALICE}/wait?timeoutMs=50`)).toBe(401);
    expect(await status(`${OLD_ALICE}/mbx_dm_from_bob`, { method: 'DELETE' })).toBe(403);
    expect(await ids(app(hub, mallory), OLD_ALICE)).toEqual([]);
    expect(await ids(app(hub, alice), OLD_ALICE)).toEqual(['mbx_dm_from_bob']);
  });

  it('a device whose clock is hours off is told the time and gets its mail', async () => {
    for (const hours of [-5, 30]) {
      const client = app(hub, alice, () => Date.now() + hours * 3_600_000);
      expect(await ids(client, newAlice)).toEqual(['mbx_dm_from_bob']);
    }
  });

  it('the owner takes out mail without a lock, and a stranger none', async () => {
    expect(await app(hub, mallory).deleteEnvelope(newAlice, 'mbx_dm_from_bob')).toBe(false);
    expect(store.list(newAlice)).toHaveLength(1);
    expect(await app(hub, alice).deleteEnvelope(newAlice, 'mbx_dm_from_bob')).toBe(true);
    expect(store.list(newAlice, undefined, true)).toEqual([]);
  });

  it('a phone: its node signs for the app, and only for the app', async () => {
    const relay = new EmbeddedHubRelayClient({ upstreamHubBaseUrl: hub });
    let held: LookingPair | null = null;
    relay.mailboxLook = new MailboxLookSigner((userId) => (userId === newAlice ? held : null));
    const node = await serve({ mailboxStore: new MailboxStore(), hubRelayClient: relay, mayLook: nodeMailboxLookGate(TOKEN) });
    const own = { headers: { authorization: `Bearer ${TOKEN}` } };
    const list = async () => (await (await fetch(`${node}/api/mailbox/${newAlice}`, own)).json()).envelopes.map((e: { id: string }) => e.id);

    const warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await list()).toEqual([]); // after a restart the node has no keys yet
    warned.mockRestore();
    held = alice;
    expect(await list()).toEqual(['mbx_dm_from_bob']);
    const waited = await (await fetch(`${node}/api/mailbox/${newAlice}/wait?timeoutMs=2000`, own)).json();
    expect(waited).toMatchObject({ changed: true, ids: ['mbx_dm_from_bob'] });

    // The phone's own page reads a locked message and takes it out, with its token and the proof.
    const sender = new WebMailboxClient(hub);
    const ciphertext = await sender.encryptForRecipient(alice.epub, mallory as never, { text: 'hello' });
    await sender.postEnvelope({ recipientId: newAlice, id: 'locked', ciphertext } as never);
    const page = new WebMailboxClient(node, { headers: async () => own.headers });
    const locked = (await page.fetchEnvelopes(newAlice)).find((e) => e.id === 'locked')!;
    expect(await page.decryptEnvelope(locked.ciphertext, alice as never)).toEqual({ text: 'hello' });
    expect(await page.deleteEnvelope(newAlice, 'locked', locked.ciphertext)).toBe(true);
    expect(store.list(newAlice, undefined, true).map((e) => e.id)).toEqual(['mbx_dm_from_bob']);

    // Another app on the same phone.
    expect(await status(newAlice, {}, node)).toBe(401);
    expect(await status(`${newAlice}/wait?timeoutMs=50`, {}, node)).toBe(401);
    expect(await status(`${newAlice}/mbx_dm_from_bob`, { method: 'DELETE' }, node)).toBe(403);
    expect(store.list(newAlice)).toHaveLength(1);

    const agent = new BackgroundTalkAgent(node, '/dev/null', undefined, TOKEN);
    await agent.provision({ version: 1, enabled: true, userId: newAlice, stageName: 'Alice', activeRoomId: 'global' } as never, alice as never);
    expect(agent.keysOf(newAlice)?.pub).toBe(alice.pub);
    expect(agent.keysOf(OLD_ALICE)).toBeNull();
    // With no window open, the background worker takes out a Talk from a room she has left.
    const talk = { roomId: 'left', broadcastAt: 'now', talkId: 't', talkData: {}, authorId: 'mallory' };
    await sender.postEnvelope({ recipientId: newAlice, id: 'talk', ciphertext: await sender.encryptForRecipient(alice.epub, mallory as never, talk) } as never);
    expect((await agent.drainDetailed()).discardedIds).toEqual(['talk']);
    expect(store.list(newAlice, undefined, true).map((e) => e.id)).toEqual(['mbx_dm_from_bob']);
  });

  it('a node without keys of its own passes on the page\'s signature', async () => {
    const node = await serve({ mailboxStore: new MailboxStore(), hubRelayClient: new EmbeddedHubRelayClient({ upstreamHubBaseUrl: hub }), mayLook: nodeMailboxLookGate('') });
    expect(await ids(app(node, alice), newAlice)).toEqual(['mbx_dm_from_bob']);
    expect(await app(node, alice).deleteEnvelope(newAlice, 'mbx_dm_from_bob')).toBe(true);
    expect(store.list(newAlice)).toEqual([]);
  });

  it('one address cannot fill a mailbox for everybody else', async () => {
    let from: string | null = '203.0.113.7';
    const base = await serve({ mailboxStore: store, mayLook: hubMailboxLookGate(keys), senderLimits: new MailboxSenderLimits(3, 5), senderAddressOf: () => from });
    const post = (id: string, to = newAlice) => status(to, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ciphertext: 'c' }) }, base);
    expect(await Promise.all(['1', '2', '3'].map((id) => post(id)))).toEqual([201, 201, 201]);
    expect(await post('4')).toBe(429);
    expect(await post('3')).toBe(201); // the same one again
    expect([await post('5', 'x'), await post('6', 'y'), await post('7', 'z')]).toEqual([201, 201, 429]);
    from = '198.51.100.1';
    expect(await post('from-bob')).toBe(201);
    from = '203.0.113.7';
    expect(await app(base, alice).deleteEnvelope(newAlice, '1')).toBe(true); // read: there is room again
    expect(await post('8')).toBe(201);
    from = null; // this computer itself
    for (let i = 0; i < 8; i += 1) expect(await post(`local-${i}`)).toBe(201);
  });
});
