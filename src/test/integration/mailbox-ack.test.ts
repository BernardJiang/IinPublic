/**
 * Waiting mail can be taken out of a mailbox by the two people of that message only: the app's own mailbox client and
 * real SEA keys against the real routes.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import SEA from 'gun/sea';
import { registerMailboxRoutes } from '../../server/routes/mailbox-routes';
import { BackgroundTalkAgent } from '../../server/services/background-talk-agent';
import { MailboxStore } from '../../server/services/mailbox-store';
import { mailboxAckLockOf, opensMailboxAck } from '../../shared/mailbox-ack';
import { WebMailboxClient } from '../../web/services/web-mailbox-client';

jest.mock('../../web/sea-gun', () => ({ getSEA: () => jest.requireActual('gun/sea') }));

type Pair = { pub: string; priv: string; epub: string; epriv: string };
const ALICE = 'alice-id';

describe('waiting mail and who may delete it', () => {
  let server: Server;
  let base = '';
  let alice: Pair, bob: Pair, mallory: Pair;

  beforeAll(async () => {
    [alice, bob, mallory] = await Promise.all([SEA.pair(), SEA.pair(), SEA.pair()]) as unknown as Pair[] as [Pair, Pair, Pair];
  });

  beforeEach(async () => {
    const app = express();
    app.use(express.json());
    registerMailboxRoutes(app, { mailboxStore: new MailboxStore(), nodeEnv: 'test' });
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => new Promise((resolve) => { server.close(resolve); }));

  const send = async (id: string, text: string) => {
    const client = new WebMailboxClient(base);
    const ciphertext = await client.encryptForRecipient(alice.epub, bob as never, { text });
    await client.postEnvelope({ recipientId: ALICE, id, ciphertext } as never);
  };

  it('a stranger cannot delete it, with or without keys of their own; Alice can, once she has read it', async () => {
    await send('m1', 'hello');
    const [stored] = await new WebMailboxClient(base).fetchEnvelopes(ALICE);
    expect(mailboxAckLockOf(stored!.ciphertext)).toMatch(/^[0-9a-f]{64}$/);

    const stranger = new WebMailboxClient(base);
    await stranger.decryptEnvelope(stored!.ciphertext, mallory as never).catch(() => undefined);
    await stranger.deleteEnvelope(ALICE, 'm1', stored!.ciphertext);
    await fetch(`${base}/api/mailbox/${ALICE}/m1`, { method: 'DELETE' });

    const reader = new WebMailboxClient(base);
    const [waiting] = await reader.fetchEnvelopes(ALICE);
    expect(await reader.decryptEnvelope(waiting!.ciphertext, alice as never)).toEqual({ text: 'hello' });
    expect(await reader.deleteEnvelope(ALICE, 'm1', waiting!.ciphertext)).toBe(true);
    expect(await reader.fetchEnvelopes(ALICE)).toEqual([]);
  });

  it('the proof for one message opens no other between the same two people', async () => {
    await send('m1', 'one');
    await send('m2', 'two');
    const reader = new WebMailboxClient(base);
    const mail = await reader.fetchEnvelopes(ALICE);
    const [one, two] = ['m1', 'm2'].map((id) => mail.find((e) => e.id === id)!);
    await reader.decryptEnvelope(one!.ciphertext, alice as never);
    await reader.deleteEnvelope(ALICE, 'm2', one!.ciphertext);
    await reader.deleteEnvelope(ALICE, 'm2', two!.ciphertext); // never opened: nothing to prove
    expect((await reader.fetchEnvelopes(ALICE)).map((e) => e.id).sort()).toEqual(['m1', 'm2']);
  });

  it('mail from an app before 1.0.514 has no lock and is taken as before', async () => {
    const secret = await SEA.secret(alice.epub, bob as never);
    const ciphertext = JSON.stringify({ senderEpub: bob.epub, ct: await SEA.encrypt(JSON.stringify({ text: 'old' }), secret!) });
    await fetch(`${base}/api/mailbox/${ALICE}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'old', ciphertext }) });
    const reader = new WebMailboxClient(base);
    expect(await reader.decryptEnvelope(ciphertext, alice as never)).toEqual({ text: 'old' });
    expect(await reader.deleteEnvelope(ALICE, 'old', ciphertext)).toBe(true);
    expect(await reader.fetchEnvelopes(ALICE)).toEqual([]);
  });

  it('the background agent opens the same lock', async () => {
    await send('m1', 'hello');
    const [stored] = await new WebMailboxClient(base).fetchEnvelopes(ALICE);
    const agent = new BackgroundTalkAgent(base, '/nonexistent/never-written') as unknown as {
      decryptOuter(ciphertext: string, pair: Pair): Promise<{ payload: unknown; proof: string }>;
      deleteEnvelope(userId: string, envelopeId: string, proof: string): Promise<void>;
    };
    const { payload, proof } = await agent.decryptOuter(stored!.ciphertext, alice);
    expect(payload).toEqual({ text: 'hello' });
    expect(opensMailboxAck(mailboxAckLockOf(stored!.ciphertext)!, proof)).toBe(true);
    await agent.deleteEnvelope(ALICE, 'm1', proof);
    expect(await new WebMailboxClient(base).fetchEnvelopes(ALICE)).toEqual([]);
  });
});
