/**
 * A chat whose peer left kept polling the hub's signaling relay every 600 ms for as long as the
 * page stayed open: the session went 'failed' when the link dropped but its HTTP poll stayed at
 * the connect-attempt rate. An always-open browser tab with ~28 dropped chats sent ~2.5 M hub
 * requests a day (2026-12-05). Only a connect attempt polls fast now; a failed link still polls
 * (so the returning peer's offer reaches it) at the slow rate.
 */
import SEA from 'gun/sea';
import {
  P2PConversationSession,
  P2P_CONNECTED_SIGNAL_POLL_MS,
  P2P_CONNECTING_SIGNAL_POLL_MS,
  P2P_LOOK_FOR_OFFER_MS,
  P2P_STANDBY_POLL_MS,
  signalPollIntervalMs,
} from '../../web/services/p2p-webrtc-session';
import { HttpRelaySignaler } from '../../web/services/http-relay-signaler';
import type { SeaSigningPair } from '../../shared/p2p-runtime';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('P2P session: signaling poll rate', () => {
  it('polls fast only while a connect attempt is under way', () => {
    expect(signalPollIntervalMs('connecting')).toBe(P2P_CONNECTING_SIGNAL_POLL_MS);
    expect(signalPollIntervalMs('connected')).toBe(P2P_CONNECTED_SIGNAL_POLL_MS);
    expect(signalPollIntervalMs('failed')).toBe(P2P_CONNECTED_SIGNAL_POLL_MS);
    expect(signalPollIntervalMs('idle')).toBe(P2P_CONNECTED_SIGNAL_POLL_MS);
    expect(P2P_CONNECTED_SIGNAL_POLL_MS).toBeGreaterThan(P2P_CONNECTING_SIGNAL_POLL_MS);
  });

  it("the session's HTTP signaler slows down once a connected link drops", async () => {
    const pair = await SEA.pair() as SeaSigningPair;
    const other = await SEA.pair() as SeaSigningPair;
    const session = new P2PConversationSession({
      apiBase: 'http://127.0.0.1:1',
      conversationId: 'conv_pair_poll-rate-test',
      gun: undefined,
      localUserId: 'alice',
      localPub: pair.pub,
      localPair: pair,
      otherUserId: 'bob',
      otherPub: other.pub,
      isInitiator: true,
    } as any);
    try {
      const http = ((session as any).signaling.transports as unknown[])
        .find((transport) => transport instanceof HttpRelaySignaler) as any;
      expect(http).toBeDefined();
      const interval = () => (typeof http.pollMs === 'function' ? http.pollMs() : http.pollMs);

      (session as any).setState('connecting');
      expect(interval()).toBe(P2P_CONNECTING_SIGNAL_POLL_MS);
      (session as any).setState('connected');
      expect(interval()).toBe(P2P_CONNECTED_SIGNAL_POLL_MS);
      // The peer closed the app: ICE/DataChannel report the drop and the session is 'failed'.
      (session as any).setState('failed');
      expect(interval()).toBe(P2P_CONNECTED_SIGNAL_POLL_MS);
    } finally {
      session.dispose();
    }
  });

  it('a live link asks the hub at once, and often, when the other side says it needs one', async () => {
    // A phone node's Gun has no connection to the hub: an offer made while its old link still looked
    // alive lay there until the next 15 s poll, or until WebRTC gave the old link up (phone-path/37).
    const [pair, other] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const session = new P2PConversationSession({
      apiBase: 'http://hub.test', conversationId: 'conv_pair_look-for-offer', gun: undefined,
      localUserId: 'alice', localPub: pair!.pub, localPair: pair, otherUserId: 'bob', otherPub: other!.pub, isInitiator: false,
    } as any);
    const http = ((session as any).signaling.transports as unknown[]).find((transport) => transport instanceof HttpRelaySignaler) as any;
    const realFetch = global.fetch;
    const polls = jest.fn(async () => ({ ok: true, json: async () => ({ frames: [] }) }));
    global.fetch = polls as any;
    jest.useFakeTimers();
    try {
      (session as any).setState('connected');
      const stop = http.startPolling('conv_pair_look-for-offer', pair!.pub, () => undefined);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(polls).toHaveBeenCalledTimes(1);

      session.lookForOffer();
      await jest.advanceTimersByTimeAsync(50);
      expect(polls).toHaveBeenCalledTimes(2); // at once
      await jest.advanceTimersByTimeAsync(P2P_LOOK_FOR_OFFER_MS);
      const hurried = polls.mock.calls.length;
      expect(hurried).toBeGreaterThanOrEqual(8);
      expect(hurried).toBeLessThanOrEqual(12);
      // Nothing came, the link was fine: back to the slow rate, one poll chain.
      await jest.advanceTimersByTimeAsync(2 * P2P_CONNECTED_SIGNAL_POLL_MS);
      expect(polls.mock.calls.length - hurried).toBeLessThanOrEqual(2);

      // The same without a live link; an attempt under way polls fast by itself.
      let before = polls.mock.calls.length;
      (session as any)._state = 'failed';
      session.lookForOffer();
      await jest.advanceTimersByTimeAsync(50);
      expect(polls).toHaveBeenCalledTimes(before + 1);
      http.connected();
      await jest.advanceTimersByTimeAsync(P2P_LOOK_FOR_OFFER_MS);
      before = polls.mock.calls.length;
      (session as any)._state = 'connecting';
      session.lookForOffer();
      await jest.advanceTimersByTimeAsync(50);
      expect(polls).toHaveBeenCalledTimes(before);

      // Two calls while a poll is on its way start no second chain, and a new link ends the hurry.
      (session as any)._state = 'connected';
      session.lookForOffer();
      session.lookForOffer();
      http.connected();
      await jest.advanceTimersByTimeAsync(P2P_LOOK_FOR_OFFER_MS);
      expect(polls.mock.calls.length - before).toBeLessThanOrEqual(2);
      stop();
      session.lookForOffer();
      const after = polls.mock.calls.length;
      await jest.advanceTimersByTimeAsync(P2P_CONNECTED_SIGNAL_POLL_MS * 2);
      expect(polls).toHaveBeenCalledTimes(after);
    } finally {
      jest.useRealTimers();
      global.fetch = realFetch;
      session.dispose();
    }
  });

  it('a node that just lost a live link asks often for 5 s, then every 3 s; one that never had it does not', async () => {
    // The other side dials again at once, but its request came just after the first poll (2026-12-25).
    const [pair, other] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const realFetch = global.fetch;
    const polls = jest.fn(async () => ({ ok: true, json: async () => ({ frames: [] }) }));
    global.fetch = polls as any;
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    const gun = { get: () => gun, map: () => gun, on: () => ({ off: () => undefined }), put: () => undefined } as any;
    try {
      for (const wasLive of [true, false]) {
        const session = new P2PConversationSession({
          apiBase: 'http://hub.test', conversationId: `conv_pair_standby-${wasLive}`, gun, standbyAfterFailure: true,
          localUserId: 'alice', localPub: pair!.pub, localPair: pair, otherUserId: 'bob', otherPub: other!.pub, isInitiator: true,
        } as any);
        (session as any).setState(wasLive ? 'connected' : 'connecting');
        polls.mockClear();
        (session as any).setState('failed');
        await jest.advanceTimersByTimeAsync(P2P_LOOK_FOR_OFFER_MS);
        expect(session.isOnStandby()).toBe(true);
        if (wasLive) expect(polls.mock.calls.length).toBeGreaterThanOrEqual(8);
        else expect(polls.mock.calls.length).toBeLessThanOrEqual(2);
        const after = polls.mock.calls.length;
        await jest.advanceTimersByTimeAsync(4 * P2P_STANDBY_POLL_MS);
        expect(polls.mock.calls.length - after).toBeLessThanOrEqual(5);
        // Mail from them: they have no link and are dialling (`ingestMessageWire`).
        const before = polls.mock.calls.length;
        session.lookForOffer();
        await jest.advanceTimersByTimeAsync(50);
        expect(polls).toHaveBeenCalledTimes(before + 1);
        // A day's mail taken in at once is not a request for each message.
        for (let mail = 0; mail < 40; mail += 1) { session.lookForOffer(); await jest.advanceTimersByTimeAsync(50); }
        expect(polls.mock.calls.length - before).toBeLessThanOrEqual(5);
        session.dispose();
      }
    } finally {
      jest.useRealTimers();
      global.fetch = realFetch;
    }
  });
});
