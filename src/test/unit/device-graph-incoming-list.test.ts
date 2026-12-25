/** @jest-environment node */

// OPEN-106 step 2e (iv): the incoming list is built from graph arrivals the app accepted. The same
// Talk content from several senders is one row with every sender; an arrival the app refused is
// not listed; a Talk its author deleted leaves the list; tags left out stay left out.

import { memoryNodeStore } from '../../core/device-graph/node-store';
import { createDeviceGraph } from '../../core/device-graph/device-graph';
import type { TalkArrivalContext } from '../../core/device-graph/arrivals';
import { formatEventId } from '../../core/device-graph/event-id';
import { createIncomingList } from '../../core/device-graph/sync/incoming-list';
import { buildTagIdentityKeys } from '../../shared/tag-identity';

/* eslint-disable @typescript-eslint/no-explicit-any */

const tennis = (title = 'Tennis partner') => ({
  title, type: 'flow', language: 'en', isAdult: false,
  questions: [
    { id: 'q_0', text: 'Do you play tennis?', answers: [{ id: 'a_0_0', text: 'Yes', nextQuestionId: 'q_1' }, { id: 'a_0_1', text: 'No', isIgnore: true, isTerminal: true }] },
    { id: 'q_1', text: 'How often do you play?', answers: [{ id: 'a_1_0', text: 'Weekly', isMatch: true, isTerminal: true }, { id: 'a_1_1', text: 'Daily', isIgnore: true, isTerminal: true }] },
  ],
});

let counter = 1;
function setup() {
  let clock = Date.parse('2026-11-04T10:00:00.000Z');
  const store = memoryNodeStore();
  const graph = createDeviceGraph(store, { randomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 13 + 5) % 256), now: () => (clock += 1000) });
  const list = createIncomingList({ store, graph });
  async function receive(author: string, talk: any = tennis(), talkId?: string, context?: TalkArrivalContext) {
    const when = Date.parse('2026-11-04T09:00:00.000Z');
    const device = (author.charCodeAt(0) % 16).toString(16).repeat(32);
    const id = talkId ?? formatEventId({ when, deviceId: device, counter: counter++ });
    await graph.arrivals.receive({ talkId: id, versionId: id, authorId: author, when, device, talk }, { userId: author, ...(context ? { context } : {}) });
    return id;
  }
  return { store, graph, list, receive };
}

describe('the incoming list from graph arrivals', () => {
  it('lists accepted arrivals only, one row per content with every sender', async () => {
    const d = setup();
    const fromAdam = await d.receive('adam');
    const fromBea = await d.receive('bea');
    const refused = await d.receive('carl', tennis('Chess'));
    await d.list.accept(fromAdam, 'adam', 'Adam');
    await d.list.accept(fromBea, 'bea', 'Bea');
    void refused; // the app's filters refused it: never accepted

    const rows = await d.list.rows();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(Object.keys(row!.senders).sort()).toEqual(['adam', 'bea']);
    expect(row!.senders.adam).toMatchObject({ senderName: 'Adam', lastTalkId: fromAdam });
    expect(Object.keys(row!.talkIds).sort()).toEqual([fromAdam, fromBea].sort());
    expect(row!.title).toBe('Tennis partner');
    expect(JSON.parse(row!.questionsJson!)).toHaveLength(2);
  });

  it('building the list again reads a few records per Talk, not every question and answer', async () => {
    const d = setup();
    for (let i = 0; i < 20; i += 1) await d.list.accept(await d.receive('adam', tennis(`Talk ${i}`)), 'adam', 'Adam');
    const first = await d.list.rows();
    const reads = jest.spyOn(d.store, 'get');
    expect(await d.list.rows()).toEqual(first);
    expect(reads.mock.calls.length / 20).toBeLessThan(4); // was 27 for these two questions, then 11
  });

  // 2026-12-24 (1,300 Talks on an M10): each refresh read and named every Talk again.
  it('a row kept from the last time follows a new sender, an edit, another omission and a deletion', async () => {
    const d = setup();
    const talkId = await d.receive('adam', tennis('Original'));
    const chess = tennis('Chess');
    chess.questions[0]!.text = 'Do you play chess?';
    const other = await d.receive('dora', chess);
    await d.list.accept(talkId, 'adam', 'Adam');
    await d.list.accept(other, 'dora', 'Dora');
    const senders = async (title: string) => Object.keys((await d.list.rows()).find((row) => row.title === title)?.senders ?? {}).sort();
    expect(await senders('Original')).toEqual(['adam']);
    // The same Talk from someone else: on the row only once accepted.
    await d.receive('bea', tennis('Original'), talkId);
    expect(await senders('Original')).toEqual(['adam']);
    await d.list.accept(talkId, 'bea', 'Bea');
    expect(await senders('Original')).toEqual(['adam', 'bea']);
    // An edit arrives: the row is the new version.
    const when = Date.parse('2026-11-04T09:01:00.000Z');
    const device = 'b'.repeat(32);
    await d.graph.arrivals.receive({
      talkId, versionId: formatEventId({ when, deviceId: device, counter: 1 }), previousVersionId: talkId, authorId: 'adam', when, device, talk: tennis('Edit'),
    }, { userId: 'adam' });
    expect((await d.list.rows()).map((row) => row.title).sort()).toEqual(['Chess', 'Edit']);
    // Known under another name now.
    await d.list.accept(other, 'dora', 'Dora B.');
    expect((await d.list.rows()).find((row) => row.title === 'Chess')!.senders.dora!.senderName).toBe('Dora B.');
    await d.graph.arrivals.receiveDeletion({ talkId, eventId: formatEventId({ when: Date.now(), deviceId: '1'.repeat(32), counter: 98 }), authorId: 'adam', when: Date.now(), device: '1'.repeat(32) });
    expect((await d.list.rows()).map((row) => row.title)).toEqual(['Chess']);
  });

  it('a Talk whose arrival could not be read yet is read again, not remembered without it', async () => {
    const d = setup();
    const talkId = await d.receive('adam');
    await d.list.accept(talkId, 'adam', 'Adam');
    const get = d.store.get.bind(d.store);
    let missing = true;
    d.store.get = async (soul) => (missing && soul === `local/ev/${talkId}` ? null : get(soul));
    expect(await d.list.rows()).toHaveLength(0);
    missing = false;
    expect(await d.list.rows()).toHaveLength(1);
  });

  it('a Talk its author deleted leaves the list', async () => {
    const d = setup();
    const talkId = await d.receive('adam');
    await d.list.accept(talkId, 'adam', 'Adam');
    expect(await d.list.rows()).toHaveLength(1);
    await d.graph.arrivals.receiveDeletion({ talkId, eventId: formatEventId({ when: Date.now(), deviceId: '1'.repeat(32), counter: 99 }), authorId: 'adam', when: Date.now(), device: '1'.repeat(32) });
    expect(await d.list.rows()).toHaveLength(0);
  });

  it('a row keeps the tags left out of what I was asked', async () => {
    const d = setup();
    // A tag Talk: one question, each answer a tag (`filterTalkForRecipient`).
    const tags = {
      title: 'Hobbies', type: 'tag', language: 'en', isAdult: false,
      questions: [{ id: 'q_0', text: 'Hobbies', answers: [{ id: 'a0', text: 'Tennis', isMatch: true }, { id: 'a1', text: 'Chess', isMatch: true }] }],
    };
    const [tennisKey] = buildTagIdentityKeys({ type: 'tag', questions: [{ answers: [{ text: 'Tennis' }] }] }, 'whole');
    const talkId = await d.receive('adam', tags);
    await d.list.accept(talkId, 'adam', 'Adam', [tennisKey!]);
    const [row] = await d.list.rows();
    expect(JSON.parse(row!.questionsJson!)[0].answers.map((a: any) => a.text)).toEqual(['Chess']);
  });

  it('lists the arrivals nobody decided on, newest first, for the node to catch up on', async () => {
    const d = setup();
    const accepted = await d.receive('adam');
    const context = { roomId: 'nearby-v3', broadcastAt: '2026-11-04T10:00:00.000Z', authorName: 'Bea', omit: ['tag-id'] };
    const open1 = await d.receive('bea', tennis('Chess'), undefined, context);
    const open2 = await d.receive('carl', tennis('Golf'));
    await d.list.accept(accepted, 'adam', 'Adam');

    const undecided = await d.list.undecided();
    expect(undecided.map((row) => `${row.talkId}|${row.from}`).sort()).toEqual([`${open1}|bea`, `${open2}|carl`].sort());
    expect(undecided.find((row) => row.from === 'bea')!.talk).toMatchObject({ title: 'Chess' });
    expect(undecided.find((row) => row.from === 'bea')!.context).toEqual(context);
    expect(undecided.find((row) => row.from === 'carl')!.context).toBeUndefined();
    // Accepting one takes it off.
    await d.list.accept(open1, 'bea', 'Bea');
    expect((await d.list.undecided()).map((row) => row.from)).toEqual(['carl']);
    // Declining one decides it too; the same Talk arriving again later is open once more.
    await d.list.decline(open2, 'carl');
    expect(await d.list.undecided()).toEqual([]);
    await d.list.decline(open2, 'carl', 0);
    expect((await d.list.undecided()).map((row) => row.from)).toEqual(['carl']);
    expect(await d.list.undecided(0)).toEqual([]);
    const [seen] = await d.list.undecided();
    expect(await d.list.undecided(50, [`${seen!.talkId}|${seen!.from}|${seen!.when}`])).toEqual([]);
  });

  // 2026-12-22 (1,300 Talks on a C10): one read storage gave up on hid 40 undecided Talks.
  it('lists the undecided arrivals it could read, and fails only when it read none', async () => {
    const d = setup();
    const listed = await d.receive('adam', tennis('Tennis'));
    await d.list.accept(listed, 'adam', 'Adam');
    const open = await d.receive('bea', tennis('Chess'));
    const busy = await d.receive('carl', tennis('Golf'));
    const get = d.store.get.bind(d.store);
    const asked: string[] = [];
    d.store.get = async (soul) => {
      asked.push(soul);
      if (soul === `local/ix/received/${busy}`) throw new Error('storage did not answer');
      return get(soul);
    };
    expect((await d.list.undecided()).map((row) => row.from)).toEqual(['bea']);
    // A Talk already on the list costs two reads, not one per question about it.
    expect(asked.filter((soul) => soul.endsWith(listed))).toEqual([`local/ix/shown/${listed}`, `local/ix/received/${listed}`]);
    await d.list.accept(open, 'bea', 'Bea');
    await expect(d.list.undecided()).rejects.toThrow('storage did not answer');
  });

  it('replays each sender with the version that arrived with their offer', async () => {
    const d = setup();
    const talkId = await d.receive('adam', tennis('Original'), undefined, { roomId: 'nearby-v3' });
    const when = Date.parse('2026-11-04T09:01:00.000Z');
    const device = 'b'.repeat(32);
    const versionId = formatEventId({ when, deviceId: device, counter: 1 });
    await d.graph.arrivals.receive({
      talkId, versionId, previousVersionId: talkId, authorId: 'adam', when, device, talk: tennis('Edit'),
    }, { userId: 'bea', context: { roomId: 'place_example' } });
    expect(await d.list.undecided()).toMatchObject([
      { from: 'bea', talk: { title: 'Edit', graphVersionId: versionId }, context: { roomId: 'place_example' } },
      { from: 'adam', talk: { title: 'Original', graphVersionId: talkId }, context: { roomId: 'nearby-v3' } },
    ]);
  });
});
