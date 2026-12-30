/**
 * Found on real phones 2026-10-18 (native-app/39 measurement run): after a mesh reconnect, a pair
 * stayed "connected" with an open DataChannel but could never exchange a frame. The previous
 * channel's handshake was still waiting on the contact-key lookup when the reconnect reset the
 * encrypted session; it then finished, derived a key from the OLD remote offer and the NEW local
 * one, and the real new handshake was ignored (`if (this.secureSessionKey) return`). The two
 * phones held different session ids, no secure-confirm ever matched, every mesh send timed out,
 * and the mesh flagged the neighbor reconnected every second for minutes.
 *
 * These tests drive two real sessions (real SEA keys, real handshake crypto) over an in-memory
 * DataChannel whose delivery the test controls.
 */
import SEA from 'gun/sea';
import * as nativeHostInfo from '../../web/ui/native-host-info';
import {
  onP2PVersionMismatch,
  P2PConversationSession,
  setP2PContactIdentityResolver,
  type P2PVersionMismatchEvent,
} from '../../web/services/p2p-webrtc-session';
import type { SeaSigningPair } from '../../shared/p2p-runtime';

type Handler = ((event?: { data: string }) => void) | null;

/** One end of an in-memory DataChannel; messages queue until the test flushes them. */
class FakeChannel {
  readyState: 'open' | 'closed' = 'open';
  onopen: Handler = null;
  onmessage: Handler = null;
  onclose: Handler = null;
  onerror: Handler = null;
  peer: FakeChannel | null = null;
  readonly outbox: string[] = [];
  send(data: string): void { this.outbox.push(data); }
  close(): void { this.readyState = 'closed'; }
  /** Deliver everything this end has sent so far to the other end. */
  flush(): number {
    const pending = this.outbox.splice(0);
    for (const data of pending) this.peer?.onmessage?.({ data });
    return pending.length;
  }
}

function channelPair(): [FakeChannel, FakeChannel] {
  const a = new FakeChannel();
  const b = new FakeChannel();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Internals = {
  dc: FakeChannel | null;
  secureSessionId: string | null;
  secureSessionConfirmed: boolean;
  connectPromise: Promise<void> | null;
  attachDataChannel(channel: FakeChannel): void;
  resetSecureSession(): void;
  waitForSecureSession(): Promise<void>;
  failSecureHandshake(reason: string): void;
  getState(): string;
};
const internals = (session: P2PConversationSession) => session as unknown as Internals;

async function settle(rounds = 40): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** Open a fresh channel on both sides, as a new RTCPeerConnection would. */
function openChannel(a: P2PConversationSession, b: P2PConversationSession): [FakeChannel, FakeChannel] {
  const [ca, cb] = channelPair();
  for (const [session, channel] of [[a, ca], [b, cb]] as const) {
    internals(session).dc = channel;
    internals(session).attachDataChannel(channel);
  }
  ca.onopen?.();
  cb.onopen?.();
  return [ca, cb];
}

async function pump(ca: FakeChannel, cb: FakeChannel, rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await settle(5);
    ca.flush();
    cb.flush();
  }
  await settle();
}

/** Pumps until `done` holds (at most 10 s): a fixed number of rounds was too few on a loaded host
 * (test:all, 2026-12-16), where SEA work takes longer than the rounds' short settles. */
async function pumpUntil(ca: FakeChannel, cb: FakeChannel, done: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!done() && Date.now() < deadline) await pump(ca, cb, 1);
}

describe('P2P session encrypted handshake across a reconnect', () => {
  let alicePair: SeaSigningPair;
  let bobPair: SeaSigningPair;

  beforeAll(async () => {
    alicePair = await SEA.pair() as SeaSigningPair;
    bobPair = await SEA.pair() as SeaSigningPair;
  });

  afterEach(() => setP2PContactIdentityResolver(null));

  function sessions(): [P2PConversationSession, P2PConversationSession] {
    const common = { apiBase: 'http://127.0.0.1:1', conversationId: 'mesh:race-test', gun: undefined } as any;
    const alice = new P2PConversationSession({
      ...common,
      localUserId: 'alice',
      localPub: alicePair.pub,
      localPair: alicePair,
      otherUserId: 'bob',
      otherPub: bobPair.pub,
      isInitiator: true,
    });
    const bob = new P2PConversationSession({
      ...common,
      localUserId: 'bob',
      localPub: bobPair.pub,
      localPair: bobPair,
      otherUserId: 'alice',
      otherPub: alicePair.pub,
      isInitiator: false,
    });
    return [alice, bob];
  }

  it('ends pending handshake waits when a session is reset or disposed', async () => {
    const [alice, bob] = sessions();
    const ended = [alice, bob].map((session) =>
      expect(internals(session).waitForSecureSession()).rejects.toThrow('Encrypted P2P session ended'));
    internals(alice).resetSecureSession();
    bob.dispose();
    await Promise.all(ended);
    alice.dispose();
  });

  it('refuses an app that is too old, but lets it learn that there is a newer one', async () => {
    const [alice, bob] = sessions();
    const events: P2PVersionMismatchEvent[] = [];
    const stop = onP2PVersionMismatch((event) => events.push(event));
    const version = jest.spyOn(nativeHostInfo, 'readNativeHostInfo');
    // Alice's app is an old one: hers is the first handshake made.
    version.mockReturnValueOnce({ version: '1.0.499', platform: 'web' });
    try {
      const [ca, cb] = channelPair();
      for (const [session, channel] of [[alice, ca], [bob, cb]] as const) {
        internals(session).dc = channel;
        internals(session).attachDataChannel(channel);
      }
      ca.onopen?.();
      await pumpUntil(ca, cb, () => cb.peer !== null && version.mock.calls.length > 0);
      cb.onopen?.();
      await pumpUntil(ca, cb, () => internals(bob).getState() === 'failed' && events.length > 1);
      expect(internals(bob).getState()).toBe('failed');
      expect(internals(bob).secureSessionConfirmed).toBe(false);
      expect(internals(alice).secureSessionConfirmed).toBe(false);
      expect(events.map(({ otherUserId, direction }) => ({ otherUserId, direction }))).toEqual(expect.arrayContaining([
        { otherUserId: 'alice', direction: 'remote-too-old' },
        { otherUserId: 'bob', direction: 'local-older' },
      ]));
    } finally {
      version.mockRestore();
      stop();
      alice.dispose();
      bob.dispose();
    }
  });

  it('agrees on one session on a fresh channel', async () => {
    const [alice, bob] = sessions();
    try {
      const [ca, cb] = openChannel(alice, bob);
      await pumpUntil(ca, cb, () => internals(alice).secureSessionConfirmed && internals(bob).secureSessionConfirmed);
      expect(internals(alice).secureSessionId).toBeTruthy();
      expect(internals(alice).secureSessionId).toBe(internals(bob).secureSessionId);
      expect(internals(alice).secureSessionConfirmed).toBe(true);
      expect(internals(bob).secureSessionConfirmed).toBe(true);
    } finally {
      alice.dispose();
      bob.dispose();
    }
  }, 15_000);

  // Found on the P30 and PH-1, 2026-12-24 (BUG-2): the one who reaches the next room first took the
  // link along and greeted the other, who had not taken it yet and dropped the greeting as unsigned.
  it('is understood on both sides while only one of them has taken the link to the next room', async () => {
    const [alice, bob] = sessions();
    const heard: string[] = [];
    alice.setOnRemoteMeshFrame((_from, frame) => { heard.push(`alice: ${(frame as any).say}`); });
    bob.setOnRemoteMeshFrame((_from, frame) => { heard.push(`bob: ${(frame as any).say}`); });
    const say = (session: P2PConversationSession, text: string) => (session as any).sendChannelFrame({ type: 'mesh', frame: { say: text } });
    const agreed = () => internals(alice).secureSessionConfirmed && internals(bob).secureSessionConfirmed;
    try {
      const [ca, cb] = openChannel(alice, bob);
      await pumpUntil(ca, cb, agreed);
      alice.moveTo('mesh:next-room');
      await say(alice, 'I am here');
      await say(bob, 'and I am not yet');
      await pumpUntil(ca, cb, () => heard.length === 2, 3_000);
      expect(heard.sort()).toEqual(['alice: and I am not yet', 'bob: I am here']);
      bob.moveTo('mesh:next-room');
      await say(bob, 'now I am');
      await pumpUntil(ca, cb, () => heard.length === 3, 3_000);
      expect(heard).toContain('alice: now I am');

      // Built again there, the link belongs to the next room on both sides.
      for (const session of [alice, bob]) internals(session).resetSecureSession();
      const [ca2, cb2] = openChannel(alice, bob);
      await pumpUntil(ca2, cb2, agreed);
      expect(agreed()).toBe(true);
      await say(alice, 'again');
      await pumpUntil(ca2, cb2, () => heard.length === 4, 3_000);
      expect(heard).toContain('bob: again');
    } finally {
      alice.dispose();
      bob.dispose();
    }
  }, 30_000);

  it('drops a handshake from the previous channel that finishes after the reconnect', async () => {
    const [alice, bob] = sessions();
    // Alice's first contact-key lookup hangs, as a slow lookup on a phone does.
    let releaseFirstLookup: () => void = () => undefined;
    let lookups = 0;
    setP2PContactIdentityResolver((localUserId) => {
      if (localUserId !== 'alice') return undefined;
      lookups += 1;
      if (lookups > 1) return undefined;
      return new Promise<undefined>((resolve) => { releaseFirstLookup = () => resolve(undefined); });
    });

    // First channel: Bob's handshake reaches Alice and sits in the slow lookup.
    const [oldA, oldB] = openChannel(alice, bob);
    await pumpUntil(oldA, oldB, () => lookups >= 1);
    expect(lookups).toBe(1);

    // Reconnect: both sides get a new channel (closeTransport + start reset the secure session).
    oldA.close();
    oldB.close();
    internals(alice).resetSecureSession();
    internals(bob).resetSecureSession();
    const [newA, newB] = openChannel(alice, bob);
    await settle();
    newA.flush(); // Alice's new handshake reaches Bob.
    await settle();
    // The old lookup finishes before Bob's new handshake reaches Alice.
    releaseFirstLookup();
    await settle();
    await pump(newA, newB);
    await pumpUntil(newA, newB, () => internals(alice).secureSessionConfirmed === true && internals(bob).secureSessionConfirmed === true);

    expect(internals(alice).secureSessionId).toBeTruthy();
    expect(internals(alice).secureSessionId).toBe(internals(bob).secureSessionId);
    expect(internals(alice).secureSessionConfirmed).toBe(true);
    expect(internals(bob).secureSessionConfirmed).toBe(true);
  });

  it('agrees again when one side derived its key from a handshake of an earlier channel', async () => {
    // native-app/12 after a fresh install (release attempt 11, 2026-12-17): Chrome dropped every
    // frame of the phone's as `encrypted-other-session` and the watchdog rebuilt the link every
    // 15 s for minutes. One side had keyed its session to an offer the other no longer used, and
    // ignored the other's current handshake (`if (this.secureSessionKey) return`).
    const [alice, bob] = sessions();
    const [oldA, oldB] = openChannel(alice, bob);
    // Signed on another thread, so wait for the handshake itself: a fixed settle was too short once
    // under test:all load (2026-12-21).
    const deadline = Date.now() + 10_000;
    while (!oldB.outbox.length && Date.now() < deadline) await settle(1);
    const bobsOldHandshake = [...oldB.outbox];
    expect(bobsOldHandshake.length).toBeGreaterThan(0);
    oldA.close();
    oldB.close();
    internals(alice).resetSecureSession();
    internals(bob).resetSecureSession();

    const [newA, newB] = openChannel(alice, bob);
    await settle();
    // Bob's handshake of the earlier channel reaches Alice first.
    for (const data of bobsOldHandshake) newA.onmessage?.({ data });
    await settle();
    await pumpUntil(newA, newB, () => internals(alice).secureSessionConfirmed === true && internals(bob).secureSessionConfirmed === true);

    expect(internals(alice).secureSessionId).toBeTruthy();
    expect(internals(alice).secureSessionId).toBe(internals(bob).secureSessionId);
    expect(internals(alice).secureSessionConfirmed).toBe(true);
    expect(internals(bob).secureSessionConfirmed).toBe(true);
    alice.dispose();
    bob.dispose();
  });

  it('keeps their confirm that arrives while my key is still from an earlier channel', async () => {
    // 2026-12-21 (test:all, then 18 of 180 repeats under load): Bob's confirm of the new session came
    // while Alice still held a key from his earlier offer. She dropped it and asked once more; when
    // that answer was early too, she stayed unconfirmed until the 15 s watchdog.
    const [alice, bob] = sessions();
    const until = async (done: () => boolean) => {
      const deadline = Date.now() + 4_000;
      while (!done() && Date.now() < deadline) await settle(1);
      expect(done()).toBe(true);
    };
    const [oldA, oldB] = openChannel(alice, bob);
    await until(() => oldB.outbox.length > 0);
    const bobsOldHandshake = [...oldB.outbox];
    oldA.close();
    oldB.close();
    internals(alice).resetSecureSession();
    internals(bob).resetSecureSession();

    const [newA, newB] = openChannel(alice, bob);
    await until(() => newA.outbox.length > 0 && newB.outbox.length > 0);
    newA.flush();
    for (const data of bobsOldHandshake) newA.onmessage?.({ data });
    await until(() => internals(alice).secureSessionId !== null && newB.outbox.length > 1);
    expect(internals(alice).secureSessionId).not.toBe(internals(bob).secureSessionId);
    // Bob's new handshake and his confirm arrive together; nothing Alice sends reaches him again.
    newB.flush();
    await until(() => internals(alice).secureSessionConfirmed);
    expect(internals(alice).secureSessionId).toBe(internals(bob).secureSessionId);
    alice.dispose();
    bob.dispose();
  });

  it.each(['changed pin', 'unavailable private store'])('rejects a handshake with %s', async (reason) => {
    setP2PContactIdentityResolver((localUserId) => {
      if (localUserId !== 'alice') return undefined;
      if (reason === 'unavailable private store') throw new Error('private store unavailable');
      return 'a-different-pinned-key';
    });
    const [alice, bob] = sessions();
    const [ca, cb] = openChannel(alice, bob);
    await pumpUntil(ca, cb, () => alice.getState() === 'failed');
    expect(alice.getState()).toBe('failed');
    expect(internals(alice).secureSessionConfirmed).toBe(false);
    alice.dispose();
    bob.dispose();
  });

  it('fails the session when the handshake is never confirmed, so it is rebuilt', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const [alice, bob] = sessions();
      openChannel(alice, bob); // Nothing is ever delivered: no handshake can complete.
      await settle();
      expect(internals(alice).getState()).toBe('connected');
      jest.advanceTimersByTime(20_000);
      await settle();
      expect(internals(alice).getState()).toBe('failed');
    } finally {
      jest.useRealTimers();
    }
  });

  it('a failed session never hands back its old connect promise', async () => {
    const [alice] = sessions();
    internals(alice).connectPromise = Promise.resolve();
    internals(alice).failSecureHandshake('test');
    expect(internals(alice).connectPromise).toBeNull();
  });
});
