/** @jest-environment node */

/**
 * An answer to my Talk survives a restart of whatever hosts the graph (D10, 2026-12-08: "a queued
 * answer can be lost across a node restart"). The `answer` event lives only in the host's memory,
 * so the host keeps a note in the store before handing it out and clears it once the outcome is
 * recorded (`answerDecided`, from `graph.recordOutcome`). Notes left behind are handed out again
 * (`replayPendingAnswers`): one whose outcome is recorded, or that was handed out three times
 * already, is dropped instead.
 */
import { gunFixture } from '../support/gun-fixture';
import Gun from 'gun';
import { installSharingPolicy } from '../../core/sharing-policy';
import { gunNodeStore } from '../../core/device-graph/node-store';
import { readKeyed, putKeyed } from '../../core/device-graph/keyed-buckets';
import {
  answerResponseId, createGraphHost, pendingAnswerKey, pendingAnswersSoul,
} from '../../core/device-graph/sync/graph-host';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A storage adapter that answers every read, found or not, as Radisk does. */
function installMemoryStore(G: any) {
  G.on('create', function (this: any, root: any) {
    this.to.next(root);
    if (!root.opt.memoryStore) return;
    const disk = new Map<string, any>();
    root.on('put', function (this: any, msg: any) {
      this.to.next(msg);
      if (msg._?.rad) return;
      const p = msg.put;
      const node = disk.get(p['#']) || { _: { '#': p['#'], '>': {} } };
      node[p['.']] = p[':'];
      node._['>'][p['.']] = p['>'];
      disk.set(p['#'], node);
      root.on('in', { '@': msg['#'], ok: 1 });
    });
    root.on('get', function (this: any, msg: any) {
      this.to.next(msg);
      const soul = msg.get?.['#'];
      if (typeof soul !== 'string') return;
      const node = disk.get(soul);
      const faith: any = function () { /* from storage */ };
      faith.faith = true;
      faith.rad = msg.get;
      root.on('in', { '@': msg['#'], put: node ? { [soul]: JSON.parse(JSON.stringify(node)) } : undefined, _: faith });
    });
  });
}

const guns: any[] = [];
beforeAll(() => { installSharingPolicy(Gun); installMemoryStore(Gun); });
afterAll(() => { for (const gun of guns) gun.off?.(); });

const PREFIX = 'local/';
const SOUL = pendingAnswersSoul(PREFIX);

function setup(outcomes: Record<string, { responseId: string }> = {}) {
  const gun = gunFixture(Gun, { peers: [], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
  guns.push(gun);
  const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
  const graph = {
    prefix: PREFIX,
    talks: { read: async () => undefined },
    answers: { answerSet: async () => undefined, answeredVersion: async () => undefined },
    exchange: {
      outcome: async (talkId: string, responder: string) => outcomes[`${talkId}|${responder}`] as any,
      recordAnswer: async () => undefined,
    },
  };
  const host = createGraphHost({ gun, store, graph: graph as any, crypto: {} as any, busyRetryMs: [5, 5, 5] });
  const note = (talkId: string, from: string, eventId: string, extra: Record<string, unknown> = {}) =>
    putKeyed(store, SOUL, { [pendingAnswerKey(talkId, from)]: JSON.stringify({ talkId, from, eventId, responseId: answerResponseId(eventId), replays: 0, ...extra }) });
  const notes = async () => {
    const node = await readKeyed(store, SOUL);
    return Object.fromEntries(Object.entries(node).filter(([, v]) => typeof v === 'string').map(([k, v]) => [decodeURIComponent(k), JSON.parse(v as string)]));
  };
  return { host, graph: graph as any, store, note, notes };
}

describe('pending answer notes', () => {
  it('hands out an undecided answer again and drops one whose outcome is recorded', async () => {
    const { host, note, notes } = setup({ 'talk-b|bob': { responseId: 'ev-b' } });
    await note('talk-a', 'ann', 'ev-a');
    await note('talk-b', 'bob', 'ev-b');
    expect(await host.replayPendingAnswers()).toBe(1);
    const left = await notes();
    expect(Object.keys(left)).toEqual(['talk-a|ann']);
    // Handed out again: the note is kept (rewritten) with one more replay counted.
    expect(left['talk-a|ann']).toMatchObject({ eventId: 'ev-a', responseId: 'ev-a', replays: 1 });
  });

  it('replays an answer newer than the recorded outcome, and gives up after three replays', async () => {
    const { host, note, notes } = setup({ 'talk-a|ann': { responseId: 'older-answer' } });
    await note('talk-a', 'ann', 'ev-a2');
    expect(await host.replayPendingAnswers()).toBe(1);
    expect(await host.replayPendingAnswers()).toBe(1);
    expect(await host.replayPendingAnswers()).toBe(1);
    expect((await notes())['talk-a|ann']).toMatchObject({ replays: 3 });
    expect(await host.replayPendingAnswers()).toBe(0);
    expect(await notes()).toEqual({});
  });

  // 2026-12-22 (1,300 Talks on slow phones): an answer read back from busy storage went out empty,
  // which the window ignores, and with no note nothing found it again.
  it('hands out an answer whole once busy storage answers, and keeps its note when it never does', async () => {
    const { host, graph, note, notes } = setup();
    const talk = { id: 'talk-a', title: 'T', questions: [{ id: 'q', text: 'Q?', answers: [{ id: 'a', text: 'Yes' }] }] };
    let fails = 2;
    graph.talks.read = async () => { if (fails > 0) { fails -= 1; throw new Error('storage did not answer'); } return talk; };
    graph.answers.answerSet = async () => ({});
    const recorded = jest.spyOn(graph.exchange, 'recordAnswer');
    await note('talk-a', 'ann', 'ev-a');
    await host.replayPendingAnswers();
    // Recorded only with the Talk and the choices in hand: what the event then carries.
    expect(recorded).toHaveBeenCalledWith('ann', 'ev-a', expect.any(Array));

    const second = setup();
    second.graph.talks.read = async () => { throw new Error('storage did not answer'); };
    await second.host.emitAnswer('talk-c', 'cat', 'ev-c');
    expect((await second.notes())['talk-c|cat']).toMatchObject({ eventId: 'ev-c' });
    expect(await notes()).toHaveProperty('talk-a|ann');
  });

  it('answerDecided clears the note for that response only', async () => {
    const { host, note, notes } = setup();
    await note('talk-a', 'ann', 'ev-a', { responseId: 'resp-a2' });
    await host.answerDecided('talk-a', 'ann', 'resp-a1');
    expect(Object.keys(await notes())).toEqual(['talk-a|ann']);
    await host.answerDecided('talk-a', 'ann', 'resp-a2');
    expect(await notes()).toEqual({});
    // Nothing kept for that pair: nothing to do.
    await host.answerDecided('talk-x', 'nobody', 'r');
  });

  it('uses the response id the deciders compare (context.responseId, else the event id)', () => {
    expect(answerResponseId('ev-1')).toBe('ev-1');
    expect(answerResponseId('ev-1', { responseId: 'resp-9' })).toBe('resp-9');
    expect(answerResponseId('ev-1', { responseId: 7 })).toBe('ev-1');
  });
});
