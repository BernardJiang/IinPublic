/** @jest-environment node */

// OPEN-106: every answer the app saves becomes one answer event in the device graph (by hand, by
// the chatbot, my own tag), the Me tab reads them back, and removing them deletes them (and tells
// the author when the Talk came over a graph link).

import { link, memoryNodeStore } from '../../core/device-graph/node-store';
import { addToIndex } from '../../core/device-graph/index-buckets';
import { graphSouls } from '../../core/device-graph/talk-structure';
import { keyBucket } from '../../core/device-graph/keyed-buckets';
import { RECENT_ANSWER_INDEX } from '../../core/device-graph/recent-answer-index';
import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { formatEventId } from '../../core/device-graph/event-id';
import { createAppAnswers } from '../../core/device-graph/sync/app-answers';
import { rebuildIndexes } from '../../core/device-graph/events';

/* eslint-disable @typescript-eslint/no-explicit-any */

const tennis = (title = 'Tennis partner') => ({
  title, type: 'flow', language: 'en', isAdult: false,
  questions: [
    { id: 'q_0', text: 'Do you play tennis?', answers: [{ id: 'a_0_0', text: 'Yes', nextQuestionId: 'q_1' }, { id: 'a_0_1', text: 'No', isIgnore: true, isTerminal: true }] },
    { id: 'q_1', text: 'How often do you play?', answers: [{ id: 'a_1_0', text: 'Weekly', isMatch: true, isTerminal: true }, { id: 'a_1_1', text: 'Daily', isIgnore: true, isTerminal: true }] },
  ],
});

let seed = 1;
function setup() {
  const store = memoryNodeStore();
  const graph = createDeviceGraph(store, { randomBytes: (n) => Uint8Array.from({ length: n }, () => (seed++ * 37) % 256) });
  const own = new Map<string, string>();
  const sync = { sendAnswer: jest.fn(async () => undefined), sendAnswerDeletion: jest.fn(async () => undefined) };
  const ownTalks = {
    graphTalkId: async (id: string) => own.get(id),
    appTalkId: async (talkId: string) => [...own].find(([, graphId]) => graphId === talkId)?.[0] ?? talkId,
  };
  const localBodies = new Map<string, any>();
  const app = createAppAnswers({ store, graph, ownTalks, sync: () => sync as any, localTalk: async (id) => localBodies.get(id) });
  return { store, graph, own, sync, app, localBodies };
}

let counter = 1;
/** A Talk received over a graph link: the app knows it by its graph id. */
async function received(d: ReturnType<typeof setup>, author = 'adam', talk: any = tennis()) {
  const when = Date.now() - 1000;
  const device = (author.charCodeAt(0) % 16).toString(16).repeat(32);
  const talkId = formatEventId({ when, deviceId: device, counter: counter++ });
  await d.graph.arrivals.receive({ talkId, versionId: talkId, authorId: author, when, device, talk }, { userId: author });
  return talkId;
}

const record = (talkId: string, items: any[], extra: Record<string, unknown> = {}) => ({ [`key:${talkId}`]: { id: `key:${talkId}`, talkId, items, senderIds: [], ...extra } });
const weekly = [{ questionId: 'q_0', answerId: 'a_0_0' }, { questionId: 'q_1', answerId: 'a_1_0' }];

/** Like `setup`, over a store whose reads can be made to fail (a phone's storage stall). */
function stallingSetup() {
  const inner = memoryNodeStore();
  const state = { stalled: false };
  const store = new Proxy(inner, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== 'get' || typeof value !== 'function') return typeof value === 'function' ? value.bind(target) : value;
      return async (soul: string) => {
        if (state.stalled) throw new Error(`storage did not answer for ${soul}`);
        return value.call(target, soul);
      };
    },
  });
  const graph = createDeviceGraph(inner, { randomBytes: (n) => Uint8Array.from({ length: n }, () => (seed++ * 37) % 256) });
  const log = jest.fn();
  const app = createAppAnswers({
    store, graph, ownTalks: { graphTalkId: async () => undefined, appTalkId: async (id: string) => id },
    sync: () => undefined, localTalk: async () => undefined, log, retryDelaysMs: [30, 30, 30],
  });
  return { store: inner, graph, app, state, log };
}

const until = async (check: () => Promise<boolean>, ms = 3_000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out');
};

describe('app answers in the device graph', () => {
  it('checkpoints an older-device backfill so a new app instance resumes it', async () => {
    const d = setup();
    const souls = graphSouls();
    const when = Date.UTC(2026, 11, 6);
    for (let i = 0; i < 101; i++) {
      const id = `old-${String(i).padStart(3, '0')}`;
      await d.store.put(souls.event(id), { when, talk: link(souls.event(id)), gave: link('set') });
      await d.store.put(souls.index(`answered/${id}`), { ev: link(souls.event(id)) });
      await addToIndex(d.store, souls.index('day'), { key: id, target: souls.event(id), when }, 'hour');
    }
    // A completed old-format migration must not be mistaken for the v2 sharded index.
    await d.store.put('local/ix/recent-answer-backfill-v1', { done: true, missing: 0, indexPresent: true });
    expect(await d.app.backfillRecentHistory()).toEqual({ done: false, missing: 0, scanned: 100 });
    const restarted = createAppAnswers({
      store: d.store, graph: d.graph,
      ownTalks: { graphTalkId: async () => undefined, appTalkId: async (id: string) => id },
      sync: () => undefined, localTalk: async () => undefined,
    });
    expect(await restarted.backfillRecentHistory()).toEqual({ done: true, missing: 0, scanned: 1 });
    expect((await d.graph.answers.recentPage({ limit: 50 })).eventIds).toHaveLength(50);
    await d.store.put(`${souls.index(RECENT_ANSWER_INDEX)}/2026-12-06/${keyBucket('old-100')}`, { 'old-100': null });
    await d.store.put(`${souls.index(RECENT_ANSWER_INDEX)}/2026-12-06`, { [keyBucket('old-100')]: null });
    expect(await restarted.backfillRecentHistory(true)).toEqual({ done: false, missing: 0, scanned: 0, usable: true });
    expect(await restarted.backfillRecentHistory()).toEqual({ done: false, missing: 0, scanned: 100, usable: true });
    expect(await restarted.backfillRecentHistory()).toEqual({ done: true, missing: 0, scanned: 1, usable: true });
    expect((await d.graph.answers.recentPage({ limit: 1 })).eventIds).toEqual(['old-100']);
    const damaged = memoryNodeStore();
    for (const soul of d.store.souls()) {
      if (soul.startsWith('local/ix/recent-answers')) continue;
      await damaged.put(soul, (await d.store.get(soul))!);
    }
    const recoveredGraph = createDeviceGraph(damaged, { randomBytes: (n) => new Uint8Array(n).fill(9) });
    const recovered = createAppAnswers({
      store: damaged, graph: recoveredGraph,
      ownTalks: { graphTalkId: async () => undefined, appTalkId: async (id: string) => id },
      sync: () => undefined, localTalk: async () => undefined,
    });
    expect(await recovered.backfillRecentHistory()).toEqual({ done: false, missing: 0, scanned: 100 });
    expect(await recovered.backfillRecentHistory()).toEqual({ done: true, missing: 0, scanned: 1 });
    expect((await recoveredGraph.answers.recentPage({ limit: 50 })).eventIds).toHaveLength(50);
  });

  it('indexes current answers by Talk even when question contexts overlap, and rebuilds after deletion', async () => {
    const d = setup();
    const first = await received(d, 'ann');
    const second = await received(d, 'bea');
    await d.app.recordHistory(record(first, weekly));
    await d.app.recordHistory(record(second, weekly));
    const firstEvent = await d.graph.answers.answered(first);
    const secondEvent = await d.graph.answers.answered(second);
    expect((await d.graph.answers.recentPage()).eventIds).toEqual(expect.arrayContaining([firstEvent, secondEvent]));
    expect((await d.app.recentHistory()).records.map((item) => item.appTalkId)).toEqual(expect.arrayContaining([first, second]));
    const page = await d.graph.answers.recentPage({ limit: 1 });
    expect(page.eventIds).toHaveLength(1);
    expect((await d.graph.answers.recentPage({ limit: 1, cursor: page.next! })).eventIds).toHaveLength(1);
    await d.app.recordHistory(record(first, [{ questionId: 'q_0', answerId: 'a_0_1' }]));
    const edited = await d.graph.answers.answered(first);
    expect(edited).not.toBe(firstEvent);
    expect((await d.graph.answers.recentPage()).eventIds).toEqual(expect.arrayContaining([edited, secondEvent]));
    expect((await d.graph.answers.recentPage()).eventIds).not.toContain(firstEvent);
    await d.app.forget(first);
    expect((await d.graph.answers.recentPage()).eventIds).toEqual([secondEvent]);
    const rebuiltStore = memoryNodeStore();
    for (const soul of d.store.souls()) {
      if (soul.startsWith('local/ix/') && !soul.startsWith('local/ix/day')) continue;
      await rebuiltStore.put(soul, (await d.store.get(soul))!);
    }
    await rebuildIndexes(rebuiltStore);
    const rebuilt = createDeviceGraph(rebuiltStore, { randomBytes: (n) => new Uint8Array(n).fill(5) });
    expect((await rebuilt.answers.recentPage()).eventIds).toEqual([secondEvent]);
  });

  it('returns all current answers across multiple bounded history batches', async () => {
    const d = setup();
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) {
      const template = tennis(`Talk ${i}`);
      template.questions[0]!.text = `Question ${i}?`;
      const talkId = await received(d, 'adam', template);
      ids.push(talkId);
      await d.app.recordHistory(record(talkId, [{ questionId: 'q_0', answerId: 'a_0_1' }]));
    }
    const history = await d.app.history();
    expect(history).toHaveLength(20);
    expect(new Set(history.map((item) => item.appTalkId))).toEqual(new Set(ids));
    const recent = await d.app.recentHistory();
    expect(recent.coverage).toBe('partial');
    expect(new Set(recent.records.map((item) => item.appTalkId))).toEqual(new Set(history.map((item) => item.appTalkId)));
  });

  // A Talk made from a template is an ordinary Talk (owner 2026-12-14). Older Talks may still carry
  // the retired template mark (`starterManualAnswers`): it changes nothing.
  it('reuses my answers on my own template-made Talk like on any Talk of mine', async () => {
    const d = setup();
    const mine = await d.graph.talks.create({ ...tennis(), starterManualAnswers: true });
    d.own.set('my-template-talk', mine);
    await d.app.recordHistory(record('my-template-talk', weekly));
    const fromTemplate = (await d.graph.answers.remembered()).map((r) => r.answerTexts).sort();

    const e = setup();
    const ordinary = await e.graph.talks.create(tennis());
    e.own.set('my-talk', ordinary);
    await e.app.recordHistory(record('my-talk', weekly));
    expect(fromTemplate).not.toHaveLength(0);
    expect(fromTemplate).toEqual((await e.graph.answers.remembered()).map((r) => r.answerTexts).sort());
  });

  it('remembers my answer to a template-made Talk as it would on any Talk', async () => {
    const d = setup();
    const marked = await received(d, 'bea', { ...tennis(), starterManualAnswers: true });
    await d.app.recordHistory(record(marked, weekly.map((a) => ({ ...a, mode: 'auto' }))));
    expect((await d.graph.answers.remembered()).map((r) => r.answerTexts).sort()).toEqual([['Weekly'], ['Yes']]);
  });

  it('my answer reaches the same content from another sender, template mark or not', async () => {
    const d = setup();
    const marked = await received(d, 'ann', { ...tennis(), starterManualAnswers: true });
    const ordinary = await received(d, 'cy');
    await d.app.recordHistory(record(marked, weekly.map((a) => ({ ...a, mode: 'manual' })), { senderIds: ['ann', 'cy'] }));
    expect(await d.graph.answers.answered(marked)).toBeTruthy();
    expect(await d.graph.answers.answered(ordinary)).toBeTruthy();
  });

  it('a received Talk: saved once, sent once, listed for the Me tab, deleted with a notice to its author', async () => {
    const d = setup();
    const talkId = await received(d);
    await d.app.recordHistory(record(talkId, weekly, { senderIds: ['adam'] }));
    const first = await d.graph.answers.answered(talkId);
    expect(first).toBeTruthy();
    // The app saves its history often: the same answers are not written again.
    await d.app.recordHistory(record(talkId, weekly, { senderIds: ['adam'] }));
    expect(await d.graph.answers.answered(talkId)).toBe(first);
    // Sending reuses the event already written.
    expect(await d.app.answerAndSend(talkId, 'adam', weekly, 'manual', { responseId: 'r1' })).toMatchObject({ sent: true, eventId: first });
    expect(d.sync.sendAnswer).toHaveBeenCalledWith(first, { responseId: 'r1' });

    const history = await d.app.history();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ appTalkId: talkId, graphTalkId: talkId, eventId: first, mine: false, withUser: 'adam', mode: 'manual' });
    expect(history[0]!.talk).toMatchObject({ title: 'Tennis partner' });
    expect(history[0]!.answers.map((a) => [a.questionId, a.answerId, a.answerText])).toEqual([['q_0', 'a_0_0', 'Yes'], ['q_1', 'a_1_0', 'Weekly']]);

    // A changed answer (the chatbot's this time) replaces it.
    await d.app.recordHistory(record(talkId, [{ questionId: 'q_0', answerId: 'a_0_1' }], { answeredBy: 'chatbot', senderIds: ['adam'] }));
    const [changed] = await d.app.history({ includeActivity: true });
    expect(changed!.eventId).not.toBe(first);
    expect(changed).toMatchObject({ mode: 'chatbot' });
    expect(changed!.answers.map((a) => a.answerId)).toEqual(['a_0_1']);
    expect(changed!.activity?.chatbotAt['["q_0","a_0_1"]']).toBe(changed!.when);
    expect(changed!.activity?.changes.q_0).toEqual({ when: changed!.when, earlierChoices: ['Yes'] });

    // Removed: a deletion event; the author was sent an answer, so they are told.
    await d.app.answerAndSend(talkId, 'adam', [{ questionId: 'q_0', answerId: 'a_0_1' }], 'chatbot');
    expect(await d.app.forget(talkId)).toEqual({ deleted: 1, sent: 1 });
    expect(d.sync.sendAnswerDeletion).toHaveBeenCalledTimes(1);
    expect(await d.app.history()).toEqual([]);
  });

  it('deleted after the history save landed behind the send: the author is told about the answer they hold', async () => {
    // The dialog's send and the Me tab's save race; fast storage put the save second (phone-path/11,
    // 2026-12-23), and its event, never sent, hid that the author had an answer at all.
    const d = setup();
    const talkId = await received(d);
    const { eventId: held } = await d.app.answerAndSend(talkId, 'adam', weekly, 'manual');
    await d.app.recordHistory(record(talkId, weekly.map((item) => ({ ...item, mode: 'manual' })), { senderIds: ['adam'] }));
    expect(await d.graph.answers.answered(talkId)).not.toBe(held);
    expect(await d.app.forget(talkId)).toEqual({ deleted: 1, sent: 1 });
    expect(d.sync.sendAnswerDeletion).toHaveBeenCalledWith(talkId, expect.any(String), held);
    // Answered again but not sent: the author holds nothing of it.
    await d.app.recordHistory(record(talkId, weekly, { senderIds: ['adam'] }));
    expect(await d.app.forget(talkId)).toEqual({ deleted: 1, sent: 0 });
  });

  it('my own Talk answered by me is listed from my side; typed answers and unknown Talks are left to the app', async () => {
    const d = setup();
    const talkId = await d.graph.talks.create(tennis('My tag'));
    d.own.set('mine-1', talkId);
    await d.app.recordHistory({ ...record('mine-1', weekly), ...record('frames-only', weekly), ...record('typed', [{ questionId: 'q_0', answerId: 'typed:age', typedValue: { kind: 'age' } }]) });
    const history = await d.app.history();
    expect(history.map((h) => [h.appTalkId, h.mine])).toEqual([['mine-1', true]]);
    expect(history[0]!.answers.map((a) => a.answerId)).toEqual(['a_0_0', 'a_1_0']);
    // Not received over a link: nothing to send, and removing tells no one.
    expect(await d.app.answerAndSend('mine-1', 'adam', weekly, 'manual')).toEqual({ sent: false, reason: 'Talk not received from this author' });
    expect(await d.app.forget('mine-1')).toEqual({ deleted: 1, sent: 0 });
    expect(d.sync.sendAnswerDeletion).not.toHaveBeenCalled();
  });

  it('which of my listings taught an answer: each question names its own Talk (e2e taxi §JJ)', async () => {
    const d = setup();
    const ride = (title: string, q0: string, q1: string) => ({ ...tennis(title), questions: [
      { ...tennis().questions[0]!, text: q0 }, { ...tennis().questions[1]!, text: q1 }] });
    const downtown = await d.graph.talks.create(ride('Downtown ride', 'Do you need a ride right now?', 'Do you accept cards?'));
    const harbor = await d.graph.talks.create(ride('Harbor ride', 'Is the pickup in the Harbor?', 'Is a mobile payment app fine?'));
    d.own.set('app-downtown', downtown);
    d.own.set('app-harbor', harbor);
    await d.app.recordHistory({ ...record('app-downtown', weekly), ...record('app-harbor', weekly) });
    expect(await d.app.questionMemory('Do you accept cards?')).toMatchObject({ sourceTalkId: 'app-downtown' });
    expect(await d.app.questionMemory('Is a mobile payment app fine?')).toMatchObject({ sourceTalkId: 'app-harbor' });
    expect(await d.app.questionMemory('Is the pickup in the Harbor?', 'en')).toMatchObject({ sourceTalkId: 'app-harbor' });
  });

  it('my listing stays the source after the chatbot answers the same question on someone else\'s Talk (e2e taxi §JJ)', async () => {
    const d = setup();
    const listing = { ...tennis('Harbor ride'), questions: [
      { ...tennis().questions[0]!, text: 'Is the pickup in the Harbor?' }, { ...tennis().questions[1]!, text: 'Is a mobile payment app fine?' }] };
    const harbor = await d.graph.talks.create(listing);
    d.own.set('app-harbor', harbor);
    await d.app.recordHistory(record('app-harbor', weekly));
    // Frank's driver Talk asks the same questions; my chatbot answers it the same way.
    const franks = await received(d, 'frank', { ...listing, title: 'Driver - Harbor (Frank)' });
    await d.app.answerAndSend(franks, 'frank', weekly, 'chatbot');
    expect(await d.app.questionMemory('Is a mobile payment app fine?')).toMatchObject({ sourceTalkId: 'app-harbor' });
    expect(await d.app.questionMemory('Is the pickup in the Harbor?')).toMatchObject({ sourceTalkId: 'app-harbor' });
  });

  it('the same Talk from two authors (starter tags) is answered once in the app: each author gets their own answer', async () => {
    const d = setup();
    const fromAnn = await received(d, 'ann');
    const fromCy = await received(d, 'cy');
    // The app's one row for both is keyed by Ann's Talk and names both senders.
    await d.app.recordHistory(record(fromAnn, weekly, { senderIds: ['ann', 'cy'] }));
    const [annEvent, cyEvent] = [await d.graph.answers.answered(fromAnn), await d.graph.answers.answered(fromCy)];
    expect(annEvent && cyEvent && annEvent !== cyEvent).toBe(true);
    expect(await d.app.answerAndSend(fromAnn, 'ann', weekly, 'manual')).toMatchObject({ sent: true, eventId: annEvent });
    expect(await d.app.answerAndSend(fromCy, 'cy', weekly, 'manual')).toMatchObject({ sent: true, eventId: cyEvent });
    // Not to the wrong author.
    expect(await d.app.answerAndSend(fromAnn, 'cy', weekly, 'manual')).toEqual({ sent: false, reason: 'Talk not received from this author' });
    // The Me tab keeps one answer per question and situation: one row for the tag.
    expect(await d.app.history()).toHaveLength(1);
    expect(await d.app.forget(fromAnn, ['ann', 'cy'])).toEqual({ deleted: 2, sent: 2 });
  });

  it('the dialog\'s Just once and Whenever offered reach the chatbot', async () => {
    const d = setup();
    const once = await received(d, 'adam');
    await d.app.recordHistory(record(once, weekly.map((a) => ({ ...a, mode: 'manual' })), { senderIds: ['adam'] }));
    const again = await received(d, 'bea');
    const talk = (await d.graph.arrivals.read(again))!;
    expect((await d.graph.answers.chatbot(talk)).pending).toBe('q_0');

    const offered = await received(d, 'carl');
    await d.app.recordHistory(record(offered, weekly.map((a) => ({ ...a, mode: 'whenever' })), { senderIds: ['carl'] }));
    expect((await d.graph.answers.chatbot(talk)).answers).toEqual([
      { questionId: 'q_0', answerIds: ['a_0_0'], reason: 'whenever-offered' },
      { questionId: 'q_1', answerIds: ['a_1_0'], reason: 'whenever-offered' },
    ]);
  });

  it('my own Talk\'s built-in value is part of my answer: the questions after it are reused', async () => {
    const d = setup();
    const priced = (priceRange: { min: number; max: number }) => ({
      title: 'Bike', type: 'flow', language: 'en', isAdult: false,
      questions: [
        { id: 'q_0', text: 'Price range', builtIn: { kind: 'priceRange', priceRange }, answers: [
          { id: 'q_0_compatible', text: 'Compatible', nextQuestionId: 'q_1' },
          { id: 'q_0_incompatible', text: 'Not compatible', isIgnore: true, isTerminal: true },
        ] },
        { id: 'q_1', text: 'Colour?', answers: [{ id: 'a_1_0', text: 'Red', isMatch: true, isTerminal: true }, { id: 'a_1_1', text: 'Blue', isIgnore: true, isTerminal: true }] },
      ],
    });
    const mine = await d.graph.talks.create(priced({ min: 100, max: 200 }));
    d.own.set('app-bike', mine);
    // The app lists built-in values last; my self-answer to the colour comes first.
    await d.app.recordHistory(record('app-bike', [
      { questionId: 'q_1', answerId: 'a_1_0', mode: 'manual' },
      { questionId: 'q_0', answerId: 'typed:priceRange', typedValue: { kind: 'priceRange', priceRange: { min: 100, max: 200 } }, mode: 'typed' },
    ]));
    expect(await d.graph.answers.answered(mine)).toBeTruthy();
    // The Me tab reads my built-in value back from the graph as the app's record kept it.
    const [mineRow] = await d.app.history();
    expect(mineRow!.answers).toEqual([
      { questionId: 'q_0', answerId: 'typed:priceRange', answerText: '100 – 200', mode: 'typed', typedValue: { kind: 'priceRange', priceRange: { min: 100, max: 200 } } },
      { questionId: 'q_1', answerId: 'a_1_0', answerText: 'Red', isMatch: true, mode: 'manual' },
    ]);
    // A Talk of mine asking a built-in only: its value alone is my declaration, written too.
    const pen = { ...priced({ min: 5, max: 9 }), title: 'Pen', questions: [{ id: 'q_0', text: 'Price range', builtIn: { kind: 'priceRange', priceRange: { min: 5, max: 9 } }, answers: [
      { id: 'q_0_compatible', text: 'Compatible', isMatch: true, isTerminal: true },
      { id: 'q_0_incompatible', text: 'Not compatible', isIgnore: true, isTerminal: true },
    ] }] };
    const onlyPrice = await d.graph.talks.create(pen);
    d.own.set('app-pen', onlyPrice);
    await d.app.recordHistory(record('app-pen', [{ questionId: 'q_0', answerId: 'typed:priceRange', typedValue: { kind: 'priceRange', priceRange: { min: 5, max: 9 } }, mode: 'typed' }]));
    expect(await d.graph.answers.answered(onlyPrice)).toBeTruthy();

    const when = Date.now() - 500;
    const theirs = formatEventId({ when, deviceId: 'd'.repeat(32), counter: counter++ });
    await d.graph.arrivals.receive({ talkId: theirs, versionId: theirs, authorId: 'dan', when, device: 'd'.repeat(32), talk: priced({ min: 150, max: 300 }) }, { userId: 'dan' });
    expect((await d.graph.answers.chatbot((await d.graph.arrivals.read(theirs))!)).answers).toEqual([
      { questionId: 'q_0', answerIds: ['q_0_compatible'], typed: { kind: 'priceRange', min: 100, max: 200 }, reason: 'built-in' },
      { questionId: 'q_1', answerIds: ['a_1_0'], reason: 'same-context' },
    ]);
  });

  it('my values for the same question on two branches are two answers, also where my own choice does not lead', async () => {
    const d = setup();
    const amount = (id: string, from: string) => ({
      id, text: 'How many do you have?', builtIn: { kind: 'quantity', quantity: 1 }, contextPath: [{ questionId: 'q_0', answerId: from }],
      answers: [{ id: `${id}_compatible`, text: 'Compatible', isMatch: true, isTerminal: true }, { id: `${id}_incompatible`, text: 'Not compatible', isIgnore: true, isTerminal: true }],
    });
    const mine = await d.graph.talks.create({
      title: 'Stationery', type: 'route', language: 'en', isAdult: false,
      questions: [
        { id: 'q_0', text: 'Which item?', answers: [{ id: 'a_book', text: 'Notebook', nextQuestionId: 'q_1' }, { id: 'a_pen', text: 'Pen', nextQuestionId: 'q_2' }] },
        amount('q_1', 'a_book'), amount('q_2', 'a_pen'),
      ],
    } as any);
    d.own.set('app-stationery', mine);
    const save = (books: number) => d.app.recordHistory(record('app-stationery', [
      { questionId: 'q_0', answerId: 'a_book', mode: 'manual' },
      { questionId: 'q_1', answerId: 'typed:quantity', typedValue: { kind: 'quantity', quantity: books }, mode: 'typed' },
      { questionId: 'q_2', answerId: 'typed:quantity', typedValue: { kind: 'quantity', quantity: 1 }, mode: 'typed' },
    ]));
    const listed = async () => (await d.app.history())[0]!.answers.map((a) => `${a.questionId} ${a.answerText}`);
    await save(5);
    expect(await listed()).toEqual(['q_0 Notebook', 'q_1 5', 'q_2 1']);
    await save(7);
    expect(await listed()).toEqual(['q_0 Notebook', 'q_1 7', 'q_2 1']);
  });

  it('a Talk only the app has (a starter tag) still teaches the chatbot', async () => {
    const d = setup();
    d.localBodies.set('starter-tennis', { ...tennis(), id: 'starter-tennis' });
    await d.app.recordHistory(record('starter-tennis', weekly.map((a) => ({ ...a, mode: 'auto' })), { senderIds: ['starter'] }));
    expect(await d.graph.answers.answered('starter-tennis')).toBeTruthy();
    // The Me tab lists it from the graph too, with the app's body.
    const listed = (await d.app.history()).find((h) => h.appTalkId === 'starter-tennis');
    expect(listed?.answers.map((a) => a.answerId)).toEqual(['a_0_0', 'a_1_0']);
    const later = await received(d, 'bea');
    expect((await d.graph.answers.chatbot((await d.graph.arrivals.read(later))!)).complete).toBe(true);
    expect(d.sync.sendAnswer).not.toHaveBeenCalled();
  });

  it('a history item names its choices by text: ids from another sender\'s copy do not mislead', async () => {
    const d = setup();
    const fromAdam = await received(d, 'adam');
    // Answered on a copy listing "Daily" first: its ids are a_1_0 = Daily, a_1_1 = Weekly.
    const items = [
      { questionId: 'q_0', answerId: 'a_0_0', prompt: 'Do you play tennis?', choice: 'Yes', kind: 'question' },
      { questionId: 'q_1', answerId: 'a_1_1', prompt: 'How often do you play?', choice: 'Weekly', kind: 'question' },
    ];
    await d.app.recordHistory(record(fromAdam, items, { senderIds: ['adam'] }));
    const event = (await d.graph.answers.answered(fromAdam))!;
    const set = (await d.graph.answers.answerSet(event))!;
    const texts = await Promise.all(Object.keys(set).map((context) => d.graph.answers.gaveTexts(event, context)));
    expect(texts.flat().sort()).toEqual(['Weekly', 'Yes']);
  });

  it('writes an answer again once a storage stall that failed it is over', async () => {
    const d = stallingSetup();
    const talkId = await received(d as any, 'adam');
    d.state.stalled = true;
    await d.app.recordHistory(record(talkId, weekly));
    expect(d.log).toHaveBeenCalledWith(expect.stringContaining(`[app-answers] ${talkId}: storage did not answer`));
    expect(await d.graph.answers.answered(talkId)).toBeUndefined();
    d.state.stalled = false;
    await until(async () => !!(await d.graph.answers.answered(talkId)));
  });

  it('writes only the newest of the answers that failed for one Talk', async () => {
    const d = stallingSetup();
    const talkId = await received(d as any, 'adam');
    d.state.stalled = true;
    await d.app.recordHistory(record(talkId, weekly));
    await d.app.recordHistory(record(talkId, [{ questionId: 'q_0', answerId: 'a_0_1' }]));
    d.state.stalled = false;
    await until(async () => !!(await d.graph.answers.answered(talkId)));
    await new Promise((resolve) => setTimeout(resolve, 150));
    const item = (await d.app.history()).find((h) => h.appTalkId === talkId);
    expect((item as any)?.answers?.map((a: any) => a.answerId)).toEqual(['a_0_1']);
  });
});
