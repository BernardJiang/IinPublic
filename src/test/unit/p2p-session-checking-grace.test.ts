/**
 * Two phones on mobile data reach each other only through the TURN relay, and on the phone node the
 * answer alone took 2–6 s to arrive, so ICE was still checking pairs when the 10 s connect timeout
 * cut every attempt off; both sides restarted out of step and a first Talk took up to 94 s or never
 * arrived (native-app/29 with both phones on mobile data, 2026-12-09). An attempt whose ICE is still
 * checking with both descriptions applied now gets one grace period; one without an answer does not.
 */
import SEA from 'gun/sea';
import { P2PConversationSession, P2P_WEBRTC_CHECKING_GRACE_MS } from '../../web/services/p2p-webrtc-session';
import { candidateType, iceServerKinds, turnTcpFirst } from '../../web/services/p2p-webrtc-session';
import type { SeaSigningPair } from '../../shared/p2p-runtime';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('P2P session: an attempt still checking ICE pairs gets more time', () => {
  let pair: SeaSigningPair;
  let other: SeaSigningPair;
  beforeAll(async () => {
    pair = await SEA.pair() as SeaSigningPair;
    other = await SEA.pair() as SeaSigningPair;
  });
  afterEach(() => jest.useRealTimers());

  function session(pc: { iceConnectionState: string; signalingState: string }): P2PConversationSession {
    const created = new P2PConversationSession({
      apiBase: 'http://127.0.0.1:1',
      conversationId: 'conv_pair_grace-test',
      gun: undefined,
      localUserId: 'alice',
      localPub: pair.pub,
      localPair: pair,
      otherUserId: 'bob',
      otherPub: other.pub,
      isInitiator: true,
    } as any);
    // The attempt's connection, without WebRTC: only its states matter to the timeout.
    (created as any).start = async () => { (created as any).pc = { ...pc, close: () => undefined }; };
    (created as any).closeTransport = () => { (created as any).pc = null; };
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
    return created;
  }

  async function outcomeAfter(attempt: Promise<void>, ms: number): Promise<string> {
    let outcome = 'pending';
    attempt.then(() => { outcome = 'connected'; }, (error: Error) => { outcome = error.message; });
    await jest.advanceTimersByTimeAsync(ms);
    return outcome;
  }

  it('waits the grace period when ICE is checking with both descriptions applied', async () => {
    jest.useFakeTimers();
    const s = session({ iceConnectionState: 'checking', signalingState: 'stable' });
    const attempt = (s as any).ensureConnected(1_000);
    expect(await outcomeAfter(attempt, 1_000)).toBe('pending');
    expect(await outcomeAfter(attempt, P2P_WEBRTC_CHECKING_GRACE_MS - 100)).toBe('pending');
    expect(await outcomeAfter(attempt, 200)).toBe('WebRTC connection timeout');
    s.dispose();
  });

  // BUG-2, two phones on mobile data (2026-12-24): ICE had connected and the channel was about to
  // open, twice in a row, when the 10 s were over. The first Talk took 24 s.
  it('waits the grace period when ICE has connected and the channel is not open yet', async () => {
    jest.useFakeTimers();
    const s = session({ iceConnectionState: 'connected', signalingState: 'stable' });
    const attempt = (s as any).ensureConnected(1_000);
    expect(await outcomeAfter(attempt, 1_100)).toBe('pending');
    (s as any).setState('connected');
    expect(await outcomeAfter(attempt, 300)).toBe('connected');
    s.dispose();
  });

  it('fails at the timeout when the answer never came', async () => {
    jest.useFakeTimers();
    const s = session({ iceConnectionState: 'new', signalingState: 'have-local-offer' });
    const attempt = (s as any).ensureConnected(1_000);
    expect(await outcomeAfter(attempt, 1_100)).toBe('WebRTC connection timeout');
    s.dispose();
  });

  it('names candidate types and ICE server kinds for the timeout log', () => {
    expect(candidateType('candidate:1 1 udp 2122260223 10.0.0.2 50000 typ host')).toBe('host');
    expect(candidateType('candidate:2 1 udp 41885439 51.1.1.1 60000 typ relay raddr 0.0.0.0 rport 0')).toBe('relay');
    expect(candidateType(undefined)).toBe('unknown');
    expect(iceServerKinds([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: ['turn:t.example:3478?transport=udp', 'turn:t.example:3478?transport=tcp'], username: 'u', credential: 'c' },
    ])).toBe('stun+turn(udp,tcp)');
    expect(iceServerKinds([])).toBe('');
  });

  it('lists TURN over TCP first (the phone node uses only the first, and frees TCP allocations on close)', () => {
    expect(turnTcpFirst(['turn:t.example:3478?transport=udp', 'turn:t.example:3478?transport=tcp']))
      .toEqual(['turn:t.example:3478?transport=tcp', 'turn:t.example:3478?transport=udp']);
    expect(turnTcpFirst(['turn:t.example:3478'])).toEqual(['turn:t.example:3478']);
  });
});
