/**
 * Talks that arrive while no window is open (owner direction 2026-12-06, step 3): the node's
 * `UnattendedTalks` applies the window's intake policy, asks the graph chatbot, and commits and
 * sends the answer itself; the window is told afterwards. The core is a stub recording requests.
 */
import SEA from 'gun/sea';
import { UnattendedTalks, type UnattendedAnswered, type UnattendedPolicy } from '../../peer-host/unattended-talks';
import type { GraphEvent } from '../../core/device-graph/sync/graph-host';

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

async function setup(options: { policy?: Partial<UnattendedPolicy>; chatbot?: unknown; blocked?: boolean } = {}) {
  const me = await (SEA as any).pair();
  const author = await (SEA as any).pair();
  const requests: Array<Record<string, any>> = [];
  const answered: UnattendedAnswered[] = [];
  const unattended = new UnattendedTalks({
    core: async (request: any) => {
      requests.push(request);
      switch (request.name) {
        case 'graph.chatbot': return options.chatbot ?? { answers: [{ questionId: 'q1', answerId: 'yes', answerText: 'Yes' }], passed: false, answered: false };
        case 'response.commit': return { payload: { responseId: 'r1', version: 1, submittedAt: request.input.submittedAt }, isMatch: true, isIgnore: false, isContentChange: false };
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
    peerEpub: async (_userId, hint) => hint || author.epub,
    blocked: async () => options.blocked === true,
    emit: (event) => answered.push(event),
    log: () => undefined,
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
    // The same arrival seen again (it stays queued for the window) is not answered twice.
    expect(await unattended.handle(arrival(talk()))).toBe('skipped');
    expect(requests.filter((r) => r.name === 'graph.answer')).toHaveLength(1);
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
