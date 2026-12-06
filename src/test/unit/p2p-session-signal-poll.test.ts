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
});
