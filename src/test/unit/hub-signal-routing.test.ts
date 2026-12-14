/** OPEN-124: a hub does not pass signalling reads on to every phone. */
import { isSignalRead, stopRelayingSignalReads } from '../../server/services/hub-signal-routing';

describe('hub signal routing', () => {
  it('holds back signalling reads and passes everything else', () => {
    const sent: unknown[] = [];
    const mesh: { say: (msg: unknown, peer?: unknown) => boolean } = { say: (msg) => { sent.push(msg); return true; } };
    const held = stopRelayingSignalReads({ _: { opt: { mesh } } });
    const peer = { id: 'phone-c' };
    mesh.say({ '#': 'a', get: { '#': 'p2p-signal/pairkey/nonce' } }, peer);
    mesh.say({ '#': 'b', get: { '#': 'p2p-signal/pairkey' } }, peer);
    mesh.say({ '#': 'c', get: { '#': 'users/alice' } }, peer);
    mesh.say({ '#': 'd', '@': 'a', put: { 'p2p-signal/pairkey/nonce': { frame: '{}' } } }, peer);
    mesh.say({ '#': 'e', put: { 'p2p-signal/pairkey/n2': { frame: '{}' } } }, peer);
    expect(held()).toBe(2);
    expect(sent.map((msg) => (msg as { '#': string })['#'])).toEqual(['c', 'd', 'e']);
  });

  it('recognises only reads of p2p-signal souls', () => {
    expect(isSignalRead({ get: { '#': 'p2p-signal' } })).toBe(true);
    expect(isSignalRead({ get: { '#': 'p2p-signalx/a' } })).toBe(false);
    expect(isSignalRead({ get: { '#': 'p2p-signal/a' }, '@': 'q' })).toBe(false);
    expect(isSignalRead({ put: {} })).toBe(false);
  });
});
