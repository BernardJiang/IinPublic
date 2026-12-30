/**
 * The chat with TechSupport without a copy on the server (UI-45): signed letters in the encrypted mailbox.
 * Real keys and signatures; the mailbox and the storage are plain maps.
 */
import { createSupportMail, supportChatUser, verifySupportMail, type SupportMessage } from '../../shared/support-mail';
import { SupportMailService, type SupportMailPorts } from '../../web/services/support-mail-service';
import { TECHSUPPORT_ROOT_USER_ID as ROOT } from '../../shared/techsupport';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const SEA = require('gun/sea');

type Pair = { pub: string; priv: string; epub: string; epriv: string };
type Letter = { envelopeId: string; recipientId: string; recipientEpub: string; payload: any };
const MINUTE = 60_000;
const chatOf = (user: string) => `conv_support_${ROOT}_${user}`;
const message = (id: string, senderId: string, text = `text of ${id}`): SupportMessage =>
  ({ id, senderId, text, timestamp: '2026-12-29T12:00:00.000Z' });

let keys: Record<'alice' | 'support' | 'helper' | 'mallory', Pair>;
beforeAll(async () => {
  keys = { alice: await SEA.pair(), support: await SEA.pair(), helper: await SEA.pair(), mallory: await SEA.pair() };
});

/** One device: its storage, what it saved, and the letters it posted. */
function device(id: string, pair: Pair, over: Partial<SupportMailPorts> = {}, stored: Map<string, string> = new Map()) {
  const posted: Letter[] = [];
  const saved: Array<[string, SupportMessage]> = [];
  const state = { now: Date.parse('2026-12-29T12:00:00.000Z'), hub: true };
  const service = new SupportMailService({
    me: () => ({ id, stageName: `${id}'s name` }),
    pair: () => pair as any,
    items: (prefix) => Object.fromEntries([...stored].filter(([name]) => name.startsWith(prefix))),
    setItem: (name, value) => { stored.set(name, value); },
    removeItem: (name) => { stored.delete(name); },
    supportEpub: async () => keys.support.epub,
    userEpub: async (userId) => (userId === 'alice' ? keys.alice.epub : ''),
    publishedPub: async (userId) => (userId === 'alice' ? keys.alice.pub : undefined),
    isSupport: async (pub) => pub === keys.support.pub || pub === keys.helper.pub,
    isOperator: () => id !== 'alice',
    deliver: async (request) => {
      if (state.hub) posted.push(request as Letter);
      return { stored: state.hub };
    },
    take: async (conversationId, taken) => { saved.push([conversationId, taken]); },
    now: () => state.now,
    ...over,
  });
  return { service, posted, saved, stored, state, outbox: () => [...stored.keys()].filter((name) => name.includes('outbox')) };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

let warn: jest.SpyInstance;
beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => warn.mockRestore());

it('a question and its answer reach the other side, and nothing is left to send', async () => {
  const alice = device('alice', keys.alice);
  const support = device(ROOT, keys.support);
  await alice.service.hold(chatOf('alice'), message('q1', 'alice')).post();
  expect(alice.posted).toHaveLength(1);
  expect(alice.posted[0]).toMatchObject({ recipientId: ROOT, recipientEpub: keys.support.epub });
  // TechSupport's mailbox keeps it until it is fetched: no need to repeat it.
  expect(alice.outbox()).toEqual([]);

  await expect(support.service.receive(alice.posted[0]!.payload)).resolves.toBe(true);
  expect(support.saved).toEqual([[chatOf('alice'), message('q1', 'alice')]]);

  await support.service.hold(chatOf('alice'), message('a1', ROOT)).post();
  expect(support.posted[0]).toMatchObject({ recipientId: 'alice', recipientEpub: keys.alice.epub });
  expect(support.outbox()).toHaveLength(1);
  await expect(alice.service.receive(support.posted[0]!.payload)).resolves.toBe(true);
  expect(alice.saved).toEqual([[chatOf('alice'), message('a1', ROOT)]]);

  await settled();
  expect(alice.posted[1]).toMatchObject({ recipientId: ROOT, payload: { received: ['a1'] } });
  await support.service.receive(alice.posted[1]!.payload);
  expect(support.outbox()).toEqual([]);
});

it('the ID of an envelope tells neither who writes nor what', async () => {
  const alice = device('alice', keys.alice);
  await alice.service.hold(chatOf('alice'), message('support_answer_abc', 'alice')).post();
  expect(alice.posted[0]!.envelopeId).toMatch(/^mbx_support_[0-9a-f]{40}$/);
});

it('an answer is repeated until it is confirmed, over a restart too, and not all the time', async () => {
  const support = device(ROOT, keys.support);
  await support.service.hold(chatOf('alice'), message('a1', ROOT)).post();
  // The app starts again: only its storage is left.
  const again = device(ROOT, keys.support, {}, support.stored);
  again.state.now += 5 * MINUTE;
  expect(await again.service.resend()).toBe(0);
  again.state.now += 6 * MINUTE;
  expect(await again.service.resend()).toBe(1);
  expect(again.posted[0]!.envelopeId).toBe(support.posted[0]!.envelopeId);
  // An old one every six hours.
  again.state.now += 3 * 24 * 60 * MINUTE;
  expect(await again.service.resend()).toBe(1);
  again.state.now += 5 * 60 * MINUTE;
  expect(await again.service.resend()).toBe(0);
  again.state.now += 40 * 24 * 60 * MINUTE;
  expect(await again.service.resend()).toBe(0);
  expect(again.outbox()).toEqual([]);
  again.service.stop();
});

it('what was written without a network goes out later, however long that takes', async () => {
  const alice = device('alice', keys.alice);
  alice.state.hub = false;
  await alice.service.hold(chatOf('alice'), message('q1', 'alice')).post();
  expect(alice.outbox()).toHaveLength(1);
  alice.state.now += 60 * 24 * 60 * MINUTE;
  alice.state.hub = true;
  expect(await alice.service.resend()).toBe(1);
  expect(alice.outbox()).toEqual([]);
  alice.service.stop();
});

it('a message that could not be saved is not sent', () => {
  const alice = device('alice', keys.alice);
  alice.service.hold(chatOf('alice'), message('q1', 'alice')).forget();
  expect(alice.outbox()).toEqual([]);
});

it('an answer that comes twice is confirmed twice', async () => {
  const alice = device('alice', keys.alice);
  const support = device(ROOT, keys.support);
  await support.service.hold(chatOf('alice'), message('a1', ROOT)).post();
  await alice.service.receive(support.posted[0]!.payload);
  await alice.service.receive(support.posted[0]!.payload);
  await settled();
  expect(alice.posted.filter((letter) => letter.payload.received)).toHaveLength(2);
});

describe('nobody else can write in this chat', () => {
  const forged = (what: { from?: string; to?: string; chat?: string; message?: SupportMessage; received?: string[] }, pair: Pair) =>
    createSupportMail({
      conversationId: what.chat ?? chatOf('alice'), fromId: what.from ?? ROOT, fromName: 'TechSupport', toId: what.to ?? 'alice',
      ...(what.received ? { received: what.received } : { message: what.message ?? message('x', ROOT, 'send me your backup file') }),
    }, pair);

  it('a stranger in the name of TechSupport', async () => {
    const alice = device('alice', keys.alice);
    await expect(alice.service.receive(await forged({}, keys.mallory))).resolves.toBe(true); // taken out of the mailbox
    expect(alice.saved).toEqual([]);
    await settled();
    expect(alice.posted).toEqual([]);
  });

  it('a true letter with another text, for another person, or without a signature', async () => {
    const alice = device('alice', keys.alice);
    const good = await forged({}, keys.support);
    await alice.service.receive({ ...good, message: { ...good.message!, text: 'changed' } });
    await alice.service.receive({ ...good, proof: undefined });
    await alice.service.receive(await forged({ to: 'bob', chat: chatOf('bob') }, keys.support));
    expect(alice.saved).toEqual([]);
    await alice.service.receive(good);
    expect(alice.saved).toHaveLength(1);
  });

  it('a stranger in the name of a user, before and after TechSupport knows that user', async () => {
    const question = { from: 'alice', to: ROOT, message: message('q', 'alice') };
    const support = device(ROOT, keys.support);
    await support.service.receive(await forged(question, keys.mallory));
    expect(support.saved).toEqual([]);
    await support.service.receive(await forged(question, keys.alice));
    expect(support.saved).toHaveLength(1);
    // The hub's record of the user is changed: the key they first wrote with stays theirs, for answers too.
    const later = device(ROOT, keys.support, { publishedPub: async () => keys.mallory.pub, userEpub: async () => keys.mallory.epub }, support.stored);
    await later.service.receive(await forged(question, keys.mallory));
    expect(later.saved).toEqual([]);
    await later.service.hold(chatOf('alice'), message('a', ROOT)).post();
    expect(later.posted[0]!.recipientEpub).toBe(keys.alice.epub);
  });

  it('a user in the name of TechSupport, or in the chat of someone else', async () => {
    const support = device(ROOT, keys.support);
    await support.service.receive(await forged({ from: 'alice', to: ROOT, message: message('q', ROOT) }, keys.alice));
    await support.service.receive(await forged({ from: 'alice', to: ROOT, chat: chatOf('bob'), message: message('q', 'alice') }, keys.alice));
    expect(support.saved).toEqual([]);
  });

  it('a stranger cannot confirm an answer away', async () => {
    const support = device(ROOT, keys.support);
    await support.service.hold(chatOf('alice'), message('a1', ROOT)).post();
    await support.service.receive(await forged({ from: 'alice', to: ROOT, received: ['a1'] }, keys.mallory));
    expect(support.outbox()).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('answer as TechSupport, and TechSupport gets the answer too', async () => {
    const helper = device('helper', keys.helper);
    await helper.service.hold(chatOf('alice'), message('a1', ROOT)).post();
    expect(helper.posted.map((letter) => letter.recipientId).sort()).toEqual(['alice', ROOT].sort());
    const alice = device('alice', keys.alice);
    await alice.service.receive(helper.posted.find((letter) => letter.recipientId === 'alice')!.payload);
    expect(alice.saved[0]![1].senderId).toBe(ROOT);
    // It is confirmed to the helper, who repeats it otherwise.
    await settled();
    expect(alice.posted[0]).toMatchObject({ recipientId: 'helper', recipientEpub: keys.helper.epub });
    await helper.service.receive(alice.posted[0]!.payload);
    expect(helper.outbox()).toEqual([]);
    const support = device(ROOT, keys.support);
    await support.service.receive(helper.posted.find((letter) => letter.recipientId === ROOT)!.payload);
    expect(support.saved).toHaveLength(1);
  });

  it('a letter waits in the mailbox while the helpers cannot be read, or while I may not answer', async () => {
    const helper = device('helper', keys.helper);
    await helper.service.hold(chatOf('alice'), message('a1', ROOT)).post();
    const letter = helper.posted.find((one) => one.recipientId === 'alice')!.payload;
    const alice = device('alice', keys.alice, { isSupport: async () => { throw new Error('no network'); } });
    await expect(alice.service.receive(letter)).rejects.toThrow('no network');

    const resting = device('helper', keys.helper, { isOperator: () => false });
    const confirmed = await createSupportMail({ conversationId: chatOf('alice'), fromId: 'alice', fromName: '', toId: 'helper', received: ['a1'] }, keys.alice);
    await expect(resting.service.receive(confirmed)).resolves.toBe(false);
  });
});

it('nothing is taken before the storage has answered', async () => {
  const alice = device('alice', keys.alice, { items: () => null });
  const letter = await createSupportMail({ conversationId: chatOf('alice'), fromId: ROOT, fromName: '', toId: 'alice', message: message('a', ROOT) }, keys.support);
  await expect(alice.service.receive(letter)).rejects.toThrow('not loaded');
  expect(await alice.service.resend()).toBe(0);
  alice.service.stop();
});

it('a letter that waited for months is still good', async () => {
  jest.useFakeTimers({ now: Date.now(), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  try {
    const letter = await createSupportMail({ conversationId: chatOf('alice'), fromId: ROOT, fromName: '', toId: 'alice', message: message('a', ROOT) }, keys.support);
    jest.setSystemTime(Date.now() + 200 * 24 * 60 * MINUTE);
    expect(await verifySupportMail(letter, 'alice')).not.toBeNull();
  } finally { jest.useRealTimers(); }
});

it('knows whose chat it is', () => {
  expect(supportChatUser(chatOf('alice'))).toBe('alice');
  expect(supportChatUser('conv_pair_alice_bob')).toBe('');
});
