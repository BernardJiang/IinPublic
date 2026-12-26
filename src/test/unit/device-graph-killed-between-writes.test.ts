/** @jest-environment node */

// A process killed between two writes: a mark that says "recorded" may be all that is left of a chat
// message, a received Talk or my answer. My own Talks: device-graph-own-talks.test.ts.

import { memoryNodeStore } from '../../core/device-graph/node-store';
import { createAppAnswers } from '../../core/device-graph/sync/app-answers';
import { cutsThatLose, signingGraph, type MemoryStore } from '../support/killed-between-writes';

const message = { conversationId: 'c', otherUserId: 'peer', senderId: 'peer', sourceMessageId: 'm1', text: 'See you at five', when: 1_790_000_000_000 };
/** The store as it is without the text of this event. */
const without = (store: MemoryStore, eventId: string): MemoryStore => {
  let gone = true;
  const soul = `local/ev/${eventId}`;
  return { ...store,
    get: async (at) => (gone && at === soul ? null : store.get(at)),
    put: async (at, node) => { if (at === soul) gone = false; return store.put(at, node); } };
};

const device = 'f'.repeat(32);
const talkId = `1790000000000-${device}-1`;
const talk = { title: 'Tennis', type: 'flow', language: 'en', isAdult: false, questions: [{ id: 'q_1', text: 'Tennis on Friday?', answers: [
  { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true }] }] };
type Graph = ReturnType<typeof signingGraph>;
const receive = (graph: Graph) => graph.arrivals.receive(
  { talkId, versionId: talkId, authorId: 'peer', when: 1_790_000_000_000, device, talk }, { userId: 'peer' });
const answer = (graph: Graph, store: MemoryStore) => createAppAnswers({ store, graph, sync: () => undefined, localTalk: async () => undefined,
  ownTalks: { graphTalkId: async () => undefined, appTalkId: async (id: string) => id } })
  .recordHistory({ k: { id: 'k', talkId, senderIds: ['peer'], items: [{ questionId: 'q_1', answerId: 'a_yes' }] } });

describe('killed between two writes', () => {
  it('a received Talk can be read once it is received again, whatever was left of the first time', async () => {
    const { writes, lost } = await cutsThatLose({
      work: receive,
      next: async (graph) => { await receive(graph); return (await graph.arrivals.read(talkId))?.title === 'Tennis'; },
    });
    expect(writes).toBeGreaterThan(5);
    expect(lost).toEqual([]);
  });

  it('my answer is in the graph once the app saves it again, whatever was left of the first time', async () => {
    const { writes, lost } = await cutsThatLose({
      before: receive,
      work: answer,
      next: async (graph, store) => {
        await answer(graph, store);
        const eventId = await graph.answers.answered(talkId);
        return !!eventId && !!(await store.get(`local/ev/${eventId}`));
      },
    });
    expect(writes).toBeGreaterThan(5);
    expect(lost).toEqual([]);
  });

  it('a chat message is in the history once it is delivered again, whatever was left of the first time', async () => {
    const { writes, lost } = await cutsThatLose({
      work: (graph) => graph.messages.importMessage('me', message),
      next: async (graph, store) => {
        const { eventId } = await graph.messages.importMessage('me', message);
        return (await store.get(`local/ev/${eventId}`))?.text === message.text;
      },
    });
    expect(writes).toBeGreaterThan(5);
    expect(lost).toEqual([]);
  });

  it('writes a missing message once, under the id it was recorded with', async () => {
    const whole = memoryNodeStore();
    const { eventId } = await signingGraph(whole).messages.importMessage('me', message);
    const store = without(whole, eventId);
    expect(await signingGraph(store).messages.importMessage('me', message)).toEqual({ eventId, created: true });
    expect(await store.get(`local/ev/${eventId}`)).toMatchObject({ text: message.text });
    expect(await signingGraph(store).messages.importMessage('me', message)).toEqual({ eventId, created: false });
  });

  it('does not bring back a message that was trimmed away', async () => {
    const whole = memoryNodeStore();
    const { eventId } = await signingGraph(whole).messages.importMessage('me', message);
    // Trimming signs a checkpoint before it removes anything.
    await whole.put('local/cp/0', { seq: 0, hash: 'h', when: message.when + 1, sig: 's' });
    await whole.put('local/ix/cp', { seq: 0, hash: 'h' });
    const store = without(whole, eventId);
    expect(await signingGraph(store).messages.importMessage('me', message)).toEqual({ eventId, created: false });
    expect(await store.get(`local/ev/${eventId}`)).toBeNull();
  });
});
