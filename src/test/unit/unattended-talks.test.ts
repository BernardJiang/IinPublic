/**
 * Talks that arrive while no window is open (owner direction 2026-12-06, step 3): the node's
 * `UnattendedTalks` applies the window's intake policy, asks the graph chatbot, and commits and
 * sends the answer itself; the window is told afterwards. The core is a stub recording requests.
 */
import SEA from 'gun/sea';
import { UnattendedTalks, type UnattendedAnswered, type UnattendedPolicy } from '../../peer-host/unattended-talks';
import type { GraphEvent } from '../../core/device-graph/sync/graph-host';
import { unattendedAnswerFinisher } from '../../web/app/peer-host-events';

const OPEN_FILTERS = {
  allowedLanguages: ['en'],
  requireGoodGrammar: false,
  blockDirtyWords: false,
  allowedTalkTypes: ['flow', 'survey', 'tag', 'route'],
} as UnattendedPolicy['intakeFilters'];

const talk = (overrides: Record<string, unknown> = {}) => ({
  title: 'Coffee?',
  type: 'flow',
  language: 'en',
  createdAt: new Date().toISOString(),
  questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes', isMatch: true }, { id: 'no', text: 'No', isIgnore: true }] }],
  ...overrides,
});

async function setup(options: { epubs?: string[]; now?: () => number; policy?: Partial<UnattendedPolicy>; chatbot?: unknown; blocked?: boolean; commitFails?: boolean } = {}) {
  const me = await (SEA as any).pair();
  const author = await (SEA as any).pair();
  const requests: Array<Record<string, any>> = [];
  const answered: UnattendedAnswered[] = [];
  const unattended = new UnattendedTalks({
    core: async (request: any) => {
      requests.push(request);
      switch (request.name) {
        case 'graph.chatbot': return options.chatbot ?? { answers: [{ questionId: 'q1', answerId: 'yes', answerText: 'Yes' }], passed: false, answered: false };
        case 'response.commit': if (options.commitFails) throw new Error('disk full'); return { payload: { responseId: 'r1', version: 1, submittedAt: request.input.submittedAt }, isMatch: true, isIgnore: false, isContentChange: false };
        case 'graph.answer': return { sent: true, eventId: 'e1' };
        case 'graph.deletedAt': return null;
        default: return null;
      }
    },
    identity: () => ({ userId: 'bob', stageName: 'Bob', pair: me }),
    policy: () => ({ chatbotEnabled: true, intakeFilters: OPEN_FILTERS, knownContactIds: [], travelerIds: [], ageVerified: false, locationConsent: false, ...options.policy }),
    sea: {
      secret: (epub, pair) => (SEA as any).secret(epub, pair),
      encrypt: (data, secret) => (SEA as any).encrypt(data, secret),
      decrypt: (data, secret) => (SEA as any).decrypt(data, secret),
    },
    // `epubs`: what each lookup finds in turn ('' = the hub did not answer).
    peerEpub: async (_userId, hint) => hint || (options.epubs?.length ? options.epubs.shift()! : author.epub),
    blocked: async () => options.blocked === true,
    emit: (event) => answered.push(event),
    log: () => undefined,
    ...(options.now ? { now: options.now } : {}),
  });
  return { unattended, requests, answered };
}

const arrival = (body: Record<string, unknown>, from = 'alice'): GraphEvent =>
  ({ type: 'talk', from, talkId: 't1', talk: body, context: { authorName: 'Alice' } }) as unknown as GraphEvent;

describe('UnattendedTalks: the node answers with no window open', () => {
  it('answers with the graph chatbot: commits, sends over the graph link, and tells the window', async () => {
    const { unattended, requests, answered } = await setup();
    expect(await unattended.handle(arrival(talk()))).toBe('answered');
    const commit = requests.find((r) => r.name === 'response.commit');
    expect(commit?.input).toMatchObject({ talkId: 't1', authorId: 'alice', responderId: 'bob' });
    expect(String(commit?.input.payloadCiphertext)).toMatch(/^SEA\{/);
    const sent = requests.find((r) => r.name === 'graph.answer');
    expect(sent).toMatchObject({ talkId: 't1', authorId: 'alice', mode: 'chatbot', answers: [{ questionId: 'q1', answerId: 'yes' }] });
    expect(sent?.context).toMatchObject({ responseId: 'r1', version: 1, isChatbotResponse: true });
    expect(answered).toEqual([expect.objectContaining({ type: 'unattended-answered', talkId: 't1', authorId: 'alice', authorName: 'Alice', outcome: 'match' })]);
    // The note is kept in the device core before the answer goes out (a node restart, even right
    // after the send, loses nothing), and again with the outcome once known.
    const kept = requests.filter((r) => r.name === 'collection.upsert');
    expect(kept).toHaveLength(2);
    expect(kept[0]).toMatchObject({ collection: 'unattendedAnswers', entries: { 't1|alice': expect.objectContaining({ type: 'unattended-answered', talkId: 't1' }) } });
    expect(kept[0]!.entries['t1|alice'].outcome).toBeUndefined();
    expect(requests.indexOf(kept[0]!)).toBeLessThan(requests.findIndex((r) => r.name === 'graph.answer'));
    expect(kept[1]!.entries['t1|alice']).toMatchObject({ outcome: 'match' });
    // The same arrival seen again (it stays queued for the window) is not answered twice.
    expect(await unattended.handle(arrival(talk()))).toBe('skipped');
    expect(requests.filter((r) => r.name === 'graph.answer')).toHaveLength(1);
  });

  it('keeps no note when the answer does not go out', async () => {
    const { unattended, requests, answered } = await setup({ commitFails: true });
    expect(await unattended.handle(arrival(talk()))).not.toBe('answered');
    expect(requests.some((r) => r.name === 'graph.answer')).toBe(false);
    expect(requests.filter((r) => r.name === 'collection.remove').map((r) => r.keys)).toEqual([['t1|alice']]);
    expect(answered).toEqual([]);
  });

  it('does not count an answer it could not encrypt as sent: it tries again later (D10)', async () => {
    let clock = 1_000_000;
    const { unattended, requests, answered } = await setup({ epubs: ['', ''], now: () => clock });
    const event = arrival(talk());
    expect(await unattended.handle(event)).toBe('skipped');
    expect(answered).toEqual([]);
    expect(requests.some((r) => r.name === 'graph.answer')).toBe(false);
    expect(requests.filter((r) => r.name === 'collection.remove').map((r) => r.keys)).toEqual([['t1|alice']]);
    // The check that runs every 2 s does not hammer the hub; the retry is due after a delay.
    const before = requests.length;
    expect(await unattended.handle(event)).toBe('skipped');
    expect(requests).toHaveLength(before);
    expect(unattended.dueRetries()).toEqual([]);
    clock += 5_000;
    expect(unattended.dueRetries()).toEqual([event]);
    expect(await unattended.handle(event)).toBe('skipped'); // the second lookup fails too: a longer delay
    clock += 5_000;
    expect(unattended.dueRetries()).toEqual([]);
    clock += 10_000;
    expect(await unattended.handle(unattended.dueRetries()[0]!)).toBe('answered');
    expect(requests.filter((r) => r.name === 'graph.answer')).toHaveLength(1);
    expect(unattended.dueRetries()).toEqual([]);
  });

  it('takes an edited Talk again, though its id and sender are the same (D10)', async () => {
    const { unattended, requests } = await setup();
    expect(await unattended.handle(arrival(talk()))).toBe('answered');
    const edited = talk({ title: 'Coffee tomorrow?' });
    expect(await unattended.handle(arrival(edited))).toBe('answered');
    expect(await unattended.handle(arrival(edited))).toBe('skipped');
    expect(requests.filter((r) => r.name === 'graph.answer')).toHaveLength(2);
  });

  it('declines a Talk the intake policy refuses, as the window does', async () => {
    const { unattended, requests } = await setup({ policy: { intakeFilters: { ...OPEN_FILTERS, contactsOnlyTalks: true } } });
    expect(await unattended.handle(arrival(talk()))).toBe('declined');
    expect(requests.map((r) => r.name)).toEqual(['graph.declineArrival']);
  });

  it('declines a Talk from someone blocked either way', async () => {
    const { unattended, requests } = await setup({ blocked: true });
    expect(await unattended.handle(arrival(talk()))).toBe('declined');
    expect(requests.some((r) => r.name === 'graph.answer')).toBe(false);
  });

  it('declines an adult Talk without age verification', async () => {
    const { unattended } = await setup();
    expect(await unattended.handle(arrival(talk({ isAdult: true })))).toBe('declined');
  });

  it('keeps for the window what the chatbot cannot answer, or when the chatbot is off', async () => {
    const none = await setup({ chatbot: { answers: null, passed: false, answered: false } });
    expect(await none.unattended.handle(arrival(talk()))).toBe('kept');
    expect(none.requests.some((r) => r.name === 'response.commit')).toBe(false);
    const off = await setup({ policy: { chatbotEnabled: false } });
    expect(await off.unattended.handle(arrival(talk()))).toBe('kept');
    expect(off.requests.some((r) => r.name === 'graph.chatbot')).toBe(false);
  });

  it('does nothing without a policy from the window, or for my own Talk', async () => {
    const { unattended, requests } = await setup();
    expect(await unattended.handle(arrival(talk(), 'bob'))).toBe('skipped');
    expect(requests).toHaveLength(0);
  });
});

describe('the window finishes what the node answered', () => {
  const note = (talkId: string): UnattendedAnswered => ({
    type: 'unattended-answered', talkId, authorId: 'alice', authorName: 'Alice',
    talkData: { title: 'Coffee?' }, answers: [{ questionId: 'q1', answerId: 'yes' }], outcome: 'match',
  });

  function window(stored: Record<string, unknown>) {
    const submitted: string[] = [];
    const recorded: string[] = [];
    const core = async (request: any) => {
      if (request.name === 'collection.snapshot') return { ...stored };
      if (request.name === 'collection.remove') for (const key of request.keys) delete stored[key];
      return null;
    };
    const handle = unattendedAnswerFinisher({
      core: () => core,
      submitter: { submit: async (params: any) => { submitted.push(`${params.talkId}:${params.skipSend}`); return 'match'; } } as any,
      chatbot: { markHandled: () => undefined } as any,
      ui: { recordChatbotAnsweredTalk: (talk: any) => { recorded.push(talk.id); } },
      sweepDelaysMs: [0],
    });
    return { handle, submitted, recorded, stored };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('finishes notes a node restart left in the core, without sending again, and removes them', async () => {
    const w = window({ 't1|alice': note('t1'), 't2|alice': note('t2') });
    await settle();
    expect(w.submitted.sort()).toEqual(['t1:true', 't2:true']);
    expect(w.recorded.sort()).toEqual(['t1', 't2']);
    expect(w.stored).toEqual({});
  });

  it('sends the answer of a note with no outcome: the node stopped before it was sure (D10)', async () => {
    const { outcome: _outcome, ...unsure } = note('t1');
    const w = window({ 't1|alice': unsure });
    await settle();
    expect(w.submitted).toEqual(['t1:false']);
    expect(w.stored).toEqual({});
  });

  it('does a note once when it comes both live and from the core', async () => {
    const w = window({ 't1|alice': note('t1') });
    w.handle(note('t1'));
    await settle();
    w.handle(note('t1'));
    await settle();
    expect(w.submitted).toEqual(['t1:true']);
  });
});
