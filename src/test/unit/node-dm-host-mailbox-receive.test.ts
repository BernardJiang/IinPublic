/**
 * The node takes DMs waiting in my mailbox while no window is open (D10: "the node does not yet
 * drain its own mailbox while the app is closed", 2026-12-08). Android's watcher counts new
 * envelopes for its notification first, then asks the node's background drain, which calls
 * `DmHost.receiveMailbox`.
 *
 * Only an ordinary DM for a conversation in my list, from that conversation's other person, is
 * taken and acknowledged; a DM for a conversation I do not have, a DM claiming another sender, a
 * file share and a TechSupport question stay queued for the window.
 */
import type { MailboxDrainTransport, MailboxEnvelopeRecord } from '../../core/mailbox-drain';
import { DmHost, type DmHostPorts } from '../../peer-host/dm-host';
import { registerBackgroundAgentRoutes } from '../../server/routes/background-agent-routes';

type KeyPair = { pub: string; priv: string; epub: string; epriv: string };
const ME = 'me-user';
const BOB = 'bob-user';
const PAIR: KeyPair = { pub: 'p', priv: 'q', epub: 'e', epriv: 'f' };
const CONV = 'conv_me_bob';

function wire(id: string, senderId = BOB) {
  return { id, senderId, text: `ct-${id}`, timestamp: '2026-12-08T10:00:00.000Z' } as never;
}

/** A mailbox whose envelopes are the payloads themselves (the fake "decrypts" by parsing). */
function fakeInbox(payloads: Record<string, unknown>) {
  const queued = new Map(Object.entries(payloads));
  const transport: MailboxDrainTransport<KeyPair> = {
    fetchEnvelopes: async (recipientId) => {
      expect(recipientId).toBe(ME);
      return [...queued].map(([id, payload]): MailboxEnvelopeRecord => ({ id, ciphertext: JSON.stringify(payload) }));
    },
    decryptEnvelope: async (ciphertext) => JSON.parse(ciphertext),
    deleteEnvelope: async (_recipient, id) => queued.delete(id),
  };
  return { transport, queued };
}

function host(inbox: MailboxDrainTransport<KeyPair>, conversations: Record<string, unknown> = { [CONV]: { otherUserId: BOB } }) {
  const ports: DmHostPorts = {
    identity: () => ({ userId: ME, pair: PAIR }),
    gun: () => ({}),
    apiBase: 'http://127.0.0.1:1',
    core: async (request: any) => (request.name === 'collection.snapshot' && request.collection === 'myConversations' ? conversations : {}),
    publicUser: async () => null,
    emit: () => undefined,
    guiCall: async () => undefined,
    blocked: async () => false,
    content: null,
    log: () => undefined,
    mailboxInbox: inbox,
  };
  const dm = new DmHost(ports);
  const ingested: Array<{ conversationId: string; otherUserId: string; id: string }> = [];
  jest.spyOn(dm.transport, 'ingestMessageWire').mockImplementation(async (conversationId, _me, otherUserId, w: any) => {
    ingested.push({ conversationId, otherUserId, id: w.id });
  });
  return { dm, ingested };
}

afterEach(() => jest.restoreAllMocks());

describe('DmHost.receiveMailbox (node takes waiting DMs with no window)', () => {
  it('takes a DM for a conversation in my list and acknowledges its envelope', async () => {
    const { transport, queued } = fakeInbox({
      'env-1': { kind: 'conversation-message-v1', conversationId: CONV, senderId: BOB, wire: wire('m1') },
      'env-2': { kind: 'conversation-message-v1', conversationId: CONV, senderId: BOB, wire: wire('m2') },
    });
    const { dm, ingested } = host(transport);
    const summary = await dm.receiveMailbox();
    expect(ingested).toEqual([
      { conversationId: CONV, otherUserId: BOB, id: 'm1' },
      { conversationId: CONV, otherUserId: BOB, id: 'm2' },
    ]);
    expect(summary).toMatchObject({ fetched: 2, acknowledged: 2 });
    expect(queued.size).toBe(0);
    dm.stop();
  });

  it('leaves everything else queued for the window', async () => {
    const { transport, queued } = fakeInbox({
      'new-conv': { kind: 'conversation-message-v1', conversationId: 'conv_unknown', senderId: BOB, wire: wire('m3') },
      'spoofed': { kind: 'conversation-message-v1', conversationId: CONV, senderId: 'mallory', wire: wire('m4', 'mallory') },
      'wire-sender': { kind: 'conversation-message-v1', conversationId: CONV, senderId: BOB, wire: wire('m5', 'mallory') },
      'share': { kind: 'ipfs-conversation-share-v1', conversationId: CONV, senderId: BOB },
      'support': { kind: 'support-question-v1', senderId: BOB },
      'ok': { kind: 'conversation-message-v1', conversationId: CONV, senderId: BOB, wire: wire('m6') },
    });
    const { dm, ingested } = host(transport);
    const summary = await dm.receiveMailbox();
    expect(ingested.map((entry) => entry.id)).toEqual(['m6']);
    expect(summary).toMatchObject({ fetched: 6, acknowledged: 1 });
    expect([...queued.keys()].sort()).toEqual(['new-conv', 'share', 'spoofed', 'support', 'wire-sender']);
    dm.stop();
  });

  it('does nothing once stopped, or with the mailbox switched off', async () => {
    const { transport, queued } = fakeInbox({
      'env-1': { kind: 'conversation-message-v1', conversationId: CONV, senderId: BOB, wire: wire('m1') },
    });
    const { dm, ingested } = host(transport);
    dm.applySettings({ mailboxDisabled: true });
    expect(await dm.receiveMailbox()).toBeNull();
    dm.applySettings({});
    dm.stop();
    expect(await dm.receiveMailbox()).toBeNull();
    expect(ingested).toEqual([]);
    expect(queued.size).toBe(1);
  });
});

describe('background agent drain route', () => {
  it('asks the node to take waiting DMs after the agent drain and reports it', async () => {
    const handlers = new Map<string, (req: any, res: any) => Promise<void> | void>();
    const app = { post: (route: string, fn: any) => handlers.set(`POST ${route}`, fn), get: (route: string, fn: any) => handlers.set(`GET ${route}`, fn) };
    const order: string[] = [];
    const agent = {
      drainDetailed: async () => { order.push('agent'); return { events: [], discardedIds: [] }; },
      status: () => ({ ready: true }),
    };
    const token = 'x'.repeat(32);
    registerBackgroundAgentRoutes(app as any, agent as any, token, {
      receiveMailbox: async () => { order.push('dm'); return { taken: 2, left: 1 }; },
    });
    let body: any;
    await handlers.get('POST /api/native/background-agent/drain')!(
      { get: () => `Bearer ${token}` },
      { json: (value: unknown) => { body = value; }, status: () => ({ json: () => undefined, end: () => undefined }) },
    );
    expect(order).toEqual(['agent', 'dm']);
    expect(body).toMatchObject({ events: [], discardedIds: [], mailbox: { taken: 2, left: 1 } });
  });
});
