/**
 * FEAT-15: a link that runs over mobile data moves to a Wi-Fi network its phone joins, while it goes on
 * carrying messages. Two real sessions on werift, as in a phone's node (keys, encryption, ICE, DTLS and SCTP
 * are real); this computer's loopback address plays the mobile data, its network address the Wi-Fi.
 */
import os from 'os';
import SEA from 'gun/sea';
import { installNodeWebRtcGlobals, __test as nodeWebRtc } from '../../node-app/werift-webrtc';
import { P2PConversationSession } from '../../web/services/p2p-webrtc-session';
import { PATH_MOVE_ANSWER_MS, PATH_MOVE_PAUSE_MS, PathMove, type PathMoveMessage } from '../../web/services/p2p-path-move';
import type { P2PMeshFrame } from '../../shared/p2p-mesh-protocol';

/* eslint-disable @typescript-eslint/no-explicit-any */
jest.setTimeout(40_000);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, holds: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!await holds()) {
    if (Date.now() > end) throw new Error(`not in time: ${what}`);
    await wait(20);
  }
}

const own = Object.values(os.networkInterfaces()).flat().find((entry) => entry && !entry.internal && entry.family === 'IPv4');
const mobile = { address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '02:00:00:00:00:01', internal: false, cidr: '127.0.0.1/8' };

/** The put and map().on() of Gun that signalling uses. */
function memoryGun(): any {
  const said = new Map<string, Map<string, unknown>>();
  const heard = new Map<string, Set<(data: unknown, key: string) => void>>();
  const at = <T>(map: Map<string, T>, key: string, make: () => T): T => { if (!map.has(key)) map.set(key, make()); return map.get(key)!; };
  return { get: (a: string) => ({ get: (b: string) => ({
    get: (key: string) => ({ put: (data: unknown) => {
      at(said, `${a}/${b}`, () => new Map()).set(key, data);
      for (const listener of heard.get(`${a}/${b}`) ?? []) setImmediate(() => listener(data, key));
    } }),
    map: () => ({ on: (listener: (data: unknown, key: string) => void) => {
      at(heard, `${a}/${b}`, () => new Set()).add(listener);
      for (const [key, data] of said.get(`${a}/${b}`) ?? []) setImmediate(() => listener(data, key));
      return { off: () => heard.get(`${a}/${b}`)?.delete(listener) };
    } }),
  }) }) };
}

(own ? describe : describe.skip)('a running link', () => {
  const env = process.env.DISABLE_HMR;
  let networks: Record<string, unknown[]>;
  let lines: string[];
  const sessions: P2PConversationSession[] = [];

  beforeAll(() => { process.env.DISABLE_HMR = 'true'; installNodeWebRtcGlobals(); });
  afterAll(() => { if (env === undefined) delete process.env.DISABLE_HMR; else process.env.DISABLE_HMR = env; });
  beforeEach(() => {
    networks = { rmnet_data0: [mobile] };
    lines = [];
    jest.spyOn(os, 'networkInterfaces').mockImplementation(() => networks as any);
    jest.spyOn(console, 'info').mockImplementation((line) => { lines.push(String(line)); });
  });
  afterEach(async () => {
    for (const session of sessions.splice(0)) session.dispose();
    await wait(100);
    jest.restoreAllMocks();
  });

  async function pair() {
    const [a, b] = [await SEA.pair(), await SEA.pair()];
    const got: Record<string, number[]> = { ann: [], ben: [] };
    /** The longest time one of them heard nothing. */
    const quiet = { longest: 0, since: { ann: 0, ben: 0 } as Record<string, number> };
    const gun = memoryGun();
    const make = (me: string, mine: any, other: string, theirs: any, isInitiator: boolean) => {
      const session = new P2PConversationSession({
        apiBase: 'http://127.0.0.1:1', conversationId: 'mesh:path-move', gun, localUserId: me, localPub: mine.pub, localPair: mine,
        otherUserId: other, otherPub: theirs.pub, isInitiator,
        onRemoteMeshFrame: (_from: string, frame: P2PMeshFrame) => {
          got[me]!.push(Number((frame.payload as any).n));
          if (quiet.since[me]) quiet.longest = Math.max(quiet.longest, Date.now() - quiet.since[me]!);
          quiet.since[me] = Date.now();
        },
      } as any);
      sessions.push(session);
      return session;
    };
    const ann = make('ann', a, 'ben', b, true);
    const ben = make('ben', b, 'ann', a, false);
    await Promise.all([ann.ensureConnected(20_000), ben.ensureConnected(20_000)]);
    await until('both sides verified', () => [ann, ben].every((session) => (session as any).secureSessionConfirmed));
    const frame = (n: number): P2PMeshFrame => ({ version: 1, kind: 'graph-gun', msgId: `m${n}`, roomId: 'nearby-v3', originUserId: 'x', originPub: 'x', createdAt: new Date().toISOString(), ttlHops: 0, payload: { n } }) as any;
    /** Both send one message after the other until told to stop; how many each sent. */
    const talk = () => {
      let on = true;
      const running = Promise.all([ann, ben].map(async (session) => {
        let n = 0;
        while (on) { await session.sendMeshFrame(frame(n)); n += 1; await wait(15); }
        return n;
      }));
      return async () => { on = false; return running; };
    };
    const over = async (session: P2PConversationSession) => {
      const path = await session.getSelectedCandidatePair();
      return [path?.localAddress, path?.remoteAddress].map((address) => (address === mobile.address ? 'mobile' : address === own!.address ? 'wifi' : String(address))).join('/');
    };
    return { ann, ben, got, talk, over, quiet };
  }

  it.each([['the side that made the offer', 'ann'], ['the other side', 'ben']])('moves to the Wi-Fi network when %s joins it, and loses nothing', async (_who, joins) => {
    const { ann, ben, got, talk, over, quiet } = await pair();
    expect(await over(ann)).toBe('mobile/mobile');
    const [id, connection] = [(ann as any).secureSessionId, (ann as any).pc];
    const stop = talk();
    await wait(200);
    networks = { rmnet_data0: [mobile], wlan0: [own!] };
    await (joins === 'ann' ? ann : ben).seekFreePath();
    await until('the link on Wi-Fi', async () => await over(ann) === 'wifi/wifi' && await over(ben) === 'wifi/wifi');
    await wait(300);
    const sent = await stop();
    await until('every message', () => got.ben!.length >= sent[0]! && got.ann!.length >= sent[1]!);
    for (const [index, name] of ['ben', 'ann'].entries()) expect(got[name]).toEqual(Array.from({ length: sent[index]! }, (_, n) => n));
    // werift sent nothing on the old path while it looked for a new one: 3 s without a message.
    expect(quiet.longest).toBeLessThan(1_000);
    // The same link, not a new one.
    expect((ann as any).pc).toBe(connection);
    expect((ben as any).secureSessionId).toBe(id);
    await until('both sides saying so', () => lines.filter((line) => /moved to another path in \d+ ms: my host, their host/.test(line)).length === 2);
    // Now it is as good as it gets: nothing more to look for.
    const offers = jest.spyOn((ann as any).pc, 'createOffer');
    await ann.seekFreePath();
    expect(offers).not.toHaveBeenCalled();
  });

  it('goes on over the old path when the other side does not know how, and can look again', async () => {
    const { ann, ben, got, talk, over } = await pair();
    const knows = (ben as any).pathMove.receive;
    (ben as any).pathMove.receive = async () => undefined;
    const stop = talk();
    networks = { rmnet_data0: [mobile], wlan0: [own!] };
    await ann.seekFreePath();
    await until('the offer taken back', () => lines.some((line) => line.includes('the other side does not answer')), PATH_MOVE_ANSWER_MS + 3_000);
    expect([ann.getState(), ben.getState(), await over(ann)]).toEqual(['connected', 'connected', 'mobile/mobile']);
    (ben as any).pathMove.receive = knows;
    await ann.seekFreePath();
    await until('the link on Wi-Fi', async () => await over(ann) === 'wifi/wifi');
    const sent = await stop();
    await until('every message', () => got.ben!.length >= sent[0]! && got.ann!.length >= sent[1]!);
  });

  // A P30 leaves its Wi-Fi for a moment and joins it again. An attempt begun in between waited 25 s for nobody (native-app/65).
  it('is dialled anew when a network appears during an attempt', async () => {
    const { ann, ben } = await pair();
    networks = {};
    ann.dispose();
    await until('ben noticing', () => ben.getState() !== 'connected');
    const attempt = ann.ensureConnected(20_000).then(() => 'connected', (error) => String(error));
    await until('the attempt', () => !!(ann as any).pc);
    const first = (ann as any).pc;
    await wait(300);
    expect(ann.getState()).toBe('connecting');
    networks = { wlan0: [own!] };
    void ann.seekFreePath().catch(() => undefined);
    expect(await attempt).toContain('WebRTC connection replaced');
    void ben.ensureConnected(20_000).catch(() => undefined);
    await until('the link', () => ann.getState() === 'connected' && ben.getState() === 'connected', 5_000);
    expect((ann as any).pc).not.toBe(first);
  });

  // On mobile data 50 waiting Talks held the offer up for 10 s, and it was taken back (native-app/65).
  it('moves also while the link is so busy that nothing gets through: what they tell each other goes through the hub too', async () => {
    const { ann, ben, over } = await pair();
    for (const session of [ann, ben] as any[]) {
      session.sendChannelFrame = async () => undefined; // waits in the queue
    }
    networks = { rmnet_data0: [mobile], wlan0: [own!] };
    void ben.seekFreePath();
    await until('the link on Wi-Fi', async () => await over(ann) === 'wifi/wifi' && await over(ben) === 'wifi/wifi', 8_000);
  });

  it('stays up when there is nothing better', async () => {
    const { ann, ben, over } = await pair();
    await ann.seekFreePath();
    await until('the search over', () => lines.filter((line) => line.includes('no better one found')).length === 2);
    expect([ann.getState(), ben.getState(), await over(ann)]).toEqual(['connected', 'connected', 'mobile/mobile']);
  });
});

describe('looking for a path', () => {
  /** A connection that only counts what is asked of it. */
  const fake = () => {
    const pc: any = {
      signalingState: 'stable', localDescription: { type: 'offer', sdp: 'mine' }, offers: 0,
      createOffer: async () => { pc.offers += 1; return { type: 'offer', sdp: 'mine' }; },
      setLocalDescription: async ({ type }: any) => { pc.signalingState = type === 'rollback' ? 'stable' : 'have-local-offer'; },
      setRemoteDescription: async () => { pc.signalingState = 'stable'; },
      added: [] as unknown[], addIceCandidate: async (candidate: unknown) => { pc.added.push(candidate); },
    };
    const sent: PathMoveMessage[] = [];
    const said: string[] = [];
    const move = new PathMove({ offers: () => true, connection: () => pc, pair: async () => null, send: async (message) => { sent.push(message); }, log: (line) => { said.push(line); } });
    return { pc, sent, move, said };
  };
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('asks at most once in a while, however often a network comes and goes or the other side asks', async () => {
    const { pc, sent, move } = fake();
    for (let i = 0; i < 20; i += 1) await move.receive({ step: 'ask', id: `ask ${i}` });
    expect(pc.offers).toBe(1);
    await move.receive({ step: 'answer', id: (sent[0] as any).id, sdp: { type: 'answer', sdp: 'theirs' } });
    await jest.advanceTimersByTimeAsync(PATH_MOVE_PAUSE_MS + 1_000);
    expect(pc.offers).toBe(2);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(pc.offers).toBe(2);
    move.stop();
  });

  it('sends its addresses after its offer and keeps theirs until it has their answer', async () => {
    const { pc, sent, move } = fake();
    const offered = move.seek();
    expect(move.takes(pc, { candidate: 'early' })).toBe(true);
    await offered;
    move.takes(pc, { candidate: 'late' });
    expect(sent.map((message) => (message.step === 'ice' ? message.candidate.candidate : message.step))).toEqual(['offer', 'early', 'late']);
    const id = (sent[0] as any).id;
    await move.receive({ step: 'ice', id, candidate: { candidate: 'theirs' } });
    await move.receive({ step: 'ice', id: 'another', candidate: { candidate: 'old' } });
    expect(pc.added).toEqual([]);
    await move.receive({ step: 'answer', id, sdp: { type: 'answer', sdp: 'theirs' } });
    expect(pc.added).toEqual([{ candidate: 'theirs' }]);
    move.stop();
  });

  it('takes a message once, however it comes, and keeps addresses that overtake their offer', async () => {
    const { pc, sent, move } = fake();
    for (let i = 0; i < 2; i += 1) await move.receive({ step: 'ask', id: 'one' });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(pc.offers).toBe(1);
    move.stop();

    const answering = new PathMove({ offers: () => false, connection: () => pc, pair: async () => null, send: async (message) => { sent.push(message); }, log: () => undefined });
    pc.createAnswer = async () => ({ type: 'answer', sdp: 'mine' });
    await answering.receive({ step: 'ice', id: 'path_1', candidate: { candidate: 'overtook' } });
    await answering.receive({ step: 'ice', id: 'path_0', candidate: { candidate: 'of another' } });
    for (let i = 0; i < 2; i += 1) await answering.receive({ step: 'offer', id: 'path_1', sdp: { type: 'offer', sdp: 'theirs' } });
    expect(pc.added).toEqual([{ candidate: 'overtook' }]);
    expect(sent.filter(({ step }) => step === 'answer')).toHaveLength(1);
    answering.stop();
  });

  // Chromium said so for 0.2 s when a phone offered it another path; the link was built anew each time (phone-path/51).
  it('takes "disconnected" for a lost link only in a phone, or when nothing is being looked for', async () => {
    const { pc, move } = fake();
    expect(move.mayComeBackMs(pc)).toBe(0);
    await move.seek();
    expect(move.mayComeBackMs(pc)).toBeGreaterThan(1_000);
    pc.overFreeNetwork = () => false;
    expect(move.mayComeBackMs(pc)).toBe(0);
    delete pc.overFreeNetwork;
    await jest.advanceTimersByTimeAsync(PATH_MOVE_ANSWER_MS);
    expect(move.mayComeBackMs(pc)).toBe(0);
    move.stop();
  });

  it('says why a step could not be taken, and leaves the link as it is', async () => {
    const { pc, sent, move, said } = fake();
    await move.seek();
    pc.setRemoteDescription = async () => { throw new Error('not that one'); };
    await expect(move.receive({ step: 'answer', id: (sent[0] as any).id, sdp: { type: 'answer', sdp: 'theirs' } })).resolves.toBeUndefined();
    expect(said).toEqual(['answer for another path not applied: Error: not that one']);
    move.stop();
  });

  it('leaves an address found while the link was made to the hub', () => {
    const { pc, move } = fake();
    expect(move.takes(pc, { candidate: 'first' })).toBe(false);
  });
});

describe("a phone's connection", () => {
  const over = (own: { type: string; host: string; relatedAddress?: string }, remoteCandidate: { type: string; host: string }) => {
    const pc: any = new nodeWebRtc.NodeRTCPeerConnection({ iceServers: [] });
    Object.defineProperty(pc, 'iceTransports', { value: [{ connection: { protocols: [], nominated: { protocol: { localCandidate: own }, remoteCandidate } } }] });
    jest.spyOn(os, 'networkInterfaces').mockReturnValue({ rmnet_data0: [{ ...mobile, address: '100.64.0.7' }], wlan0: [{ ...mobile, address: '192.168.1.5' }] } as any);
    return pc.overFreeNetwork();
  };
  afterEach(() => jest.restoreAllMocks());

  // The socket that asked the router for its outside address, used straight to the phone beside it (PH-1, 2026-12-31).
  it('is so too over a socket that goes by its outside address, unless that socket is on mobile data', () => {
    const beside = { type: 'host', host: '192.168.1.6' };
    expect(over({ type: 'srflx', host: '203.0.113.7', relatedAddress: '192.168.1.5' }, beside)).toBe(true);
    expect(over({ type: 'srflx', host: '203.0.113.8', relatedAddress: '100.64.0.7' }, beside)).toBe(false);
    expect(over({ type: 'srflx', host: '203.0.113.7', relatedAddress: '192.168.1.5' }, { type: 'srflx', host: '203.0.113.9' })).toBe(false);
  });

  it('is as good as it gets when it goes straight to the other one over Wi-Fi', () => {
    const wifi = { type: 'host', host: '192.168.1.5' };
    expect(over(wifi, { type: 'host', host: '192.168.1.6' })).toBe(true);
    expect(over(wifi, { type: 'prflx', host: '192.168.1.6' })).toBe(true);
    expect(over(wifi, { type: 'srflx', host: '203.0.113.9' })).toBe(false);
    expect(over({ type: 'host', host: '100.64.0.7' }, { type: 'host', host: '100.64.0.8' })).toBe(false);
    expect(over({ type: 'relay', host: '198.51.100.1' }, { type: 'relay', host: '198.51.100.1' })).toBe(false);
  });

  it('gives back every port of the relay but the newest and the one it uses', () => {
    const pc: any = new nodeWebRtc.NodeRTCPeerConnection({ iceServers: [] });
    const relay = () => ({ localCandidate: { type: 'relay', host: '198.51.100.1' }, close: jest.fn(async () => undefined) });
    const [old, used, newest] = [relay(), relay(), relay()];
    const wifi = { localCandidate: { type: 'host', host: '192.168.1.5' }, close: jest.fn(async () => undefined) };
    const ice = { protocols: [wifi, old, used, newest], nominated: { protocol: used } };
    Object.defineProperty(pc, 'iceTransports', { value: [{ connection: ice }] });
    pc.releaseOldRelays();
    expect(old.close).toHaveBeenCalledTimes(1);
    expect(ice.protocols).toEqual([wifi, used, newest]);
    for (const kept of [wifi, used, newest]) expect(kept.close).not.toHaveBeenCalled();
  });
});
