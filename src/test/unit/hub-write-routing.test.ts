/** The hub passes on only what somebody asked for; before, everyone got everything. */
import { readPath, routeWritesToAskers, writtenPaths } from '../../server/services/hub-write-routing';

type Peer = { id: string; got: any[] };

/** As much of Gun's mesh as the routing touches: who sent a message, who it goes to, one round to everyone. */
function hub(graph: Record<string, any> = {}) {
  const peers: Record<string, Peer> = {};
  let clock = 1_000_000;
  const mesh: any = {
    hear: { one: (msg: any, via: Peer) => { msg._ = { via }; if (msg['@']) return; mesh.say(msg); } },
    say: (msg: any, peer?: Peer) => {
      if (!peer?.id) { for (const each of Object.values(peers)) mesh.say(msg, each); return true; }
      if (peer === msg._?.via) return false;
      peer.got.push(msg);
      return true;
    },
  };
  const counts = routeWritesToAskers({ _: { graph, opt: { mesh } } }, () => clock);
  const join = (...names: string[]): Peer[] => names.map((id) => { peers[id] = { id, got: [] }; return peers[id]!; });
  return { counts, join, graph, hear: (msg: any, from: Peer) => mesh.hear.one(msg, from), say: (msg: any) => mesh.say(msg), pass: (ms: number) => { clock += ms; } };
}
const read = (id: string, soul: string, field?: string) => ({ '#': id, get: { '#': soul, ...(field ? { '.': field } : {}) } });
const write = (id: string, soul: string, fields: Record<string, unknown>) => ({ '#': id, put: { [soul]: { _: { '#': soul }, ...fields } } });
const ids = (peer: Peer) => peer.got.map((msg) => msg['#']);

describe('the hub passes on only what was asked for', () => {
  it('a write goes to who reads that record or that field, and to nobody else', () => {
    const { join, hear, counts } = hub({ 'users/ann': { stageName: 'Ann', languages: 'en' } });
    const [ann, friend, nameOnly, bystander] = join('ann', 'friend', 'nameOnly', 'bystander') as [Peer, Peer, Peer, Peer];
    hear(read('r1', 'users/ann'), friend);
    hear(read('r2', 'users/ann', 'stageName'), nameOnly);
    hear(write('w1', 'users/ann', { stageName: 'Anna' }), ann);
    hear(write('w2', 'users/ann', { languages: 'zh' }), ann);
    expect(ids(friend)).toEqual(['w1', 'w2']);
    expect(ids(nameOnly)).toEqual(['w1']);
    expect(ids(bystander)).toEqual([]);
    expect(counts()).toMatchObject({ writesSent: 3, writesHeld: 3 });
  });

  it('what the hub writes itself follows the same rule', () => {
    const { join, hear, say } = hub({ 'public/announcements': { latest: 'x' } });
    const [reader, other] = join('reader', 'other') as [Peer, Peer];
    hear(read('r1', 'public/announcements'), reader);
    say(write('w1', 'public/announcements', { latest: 'y' }));
    expect([ids(reader), ids(other)]).toEqual([['w1'], []]);
  });

  it('who waits at a signal channel gets channel, entry and frame at once', () => {
    const { join, hear } = hub();
    const [caller, called, bystander] = join('caller', 'called', 'bystander') as [Peer, Peer, Peer];
    hear(read('r1', 'p2p-signal', 'pairkey'), called);
    for (const peer of [caller, bystander]) peer.got.length = 0;
    hear(write('w1', 'p2p-signal', { pairkey: { '#': 'p2p-signal/pairkey' } }), caller);
    hear(write('w2', 'p2p-signal/pairkey', { n1: { '#': 'p2p-signal/pairkey/n1' } }), caller);
    hear(write('w3', 'p2p-signal/pairkey/n1', { frame: '{}' }), caller);
    hear(write('w4', 'p2p-signal/otherpair/n1', { frame: '{}' }), caller);
    expect(ids(called)).toEqual(['w1', 'w2', 'w3']);
    expect(ids(bystander)).toEqual([]);
  });

  it('asks nobody for what it has itself, nor for what no app gives out', () => {
    const { join, hear, counts } = hub({ 'users/ann': { stageName: 'Ann' } });
    const [asker, other] = join('asker', 'other') as [Peer, Peer];
    hear(read('r1', 'users/ann'), asker);
    hear(read('r2', 'users/ann', 'stageName'), asker);
    hear(read('r3', 'chatroomMembers', 'place-1'), asker);
    expect(ids(other)).toEqual([]);
    hear(read('r4', 'users/ann', 'languages'), asker);
    hear(read('r5', 'users/ben'), asker);
    expect(ids(other)).toEqual(['r4', 'r5']);
    expect(counts()).toMatchObject({ readsSent: 2, readsHeld: 3 });
  });

  it('a missing record: one round in ten seconds, and the answer reaches all who asked meanwhile', () => {
    const { join, hear, pass } = hub();
    const [first, second, owner, third] = join('first', 'second', 'owner', 'third') as [Peer, Peer, Peer, Peer];
    hear(read('r1', 'users/owner'), first);
    hear(read('r2', 'users/owner'), second);
    expect(ids(owner)).toEqual(['r1']);
    expect(ids(third)).toEqual(['r1']);
    second.got.length = 0;
    const answer = { '#': 'a1', '@': 'r1', put: write('', 'users/owner', { stageName: 'Olga' }).put };
    hear(answer, owner);
    expect(second.got.map((msg) => msg.put)).toEqual([answer.put]);
    expect(ids(third)).toEqual(['r1']);

    pass(9_999); hear(read('r3', 'users/owner'), second);
    expect(ids(owner)).toEqual(['r1']);
    pass(1); hear(read('r4', 'users/owner'), second);
    expect(ids(owner)).toEqual(['r1', 'r4']);
  });

  it('replies go out whatever was asked, and a second install changes nothing', () => {
    const sent: unknown[] = [];
    const mesh: any = { say: (msg: unknown) => { sent.push(msg); return true; }, hear: { one: () => undefined } };
    const gun = { _: { graph: {}, opt: { mesh } } };
    routeWritesToAskers(gun);
    const once = mesh.say;
    routeWritesToAskers(gun);
    expect(mesh.say).toBe(once);
    mesh.say({ '#': 'a', '@': 'r', put: { 'users/x': { a: 1 } } }, { id: 'p' });
    mesh.say({ '#': 'b', dam: 'hi' }, { id: 'p' });
    expect(sent).toHaveLength(2);
  });

  it('names records and fields the same way on both sides', () => {
    expect(readPath({ '#': 'users', '.': 'ann' })).toBe('users/ann');
    expect(readPath({ '#': 'users', '.': { '*': 'a' } })).toBe('users');
    expect(readPath(undefined)).toBeNull();
    expect(writtenPaths({ users: { _: {}, ann: { '#': 'users/ann' } } })).toEqual(['users', 'users/ann']);
  });
});
