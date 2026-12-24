/** @jest-environment node */

// A phone with a SIM keeps addresses that never get a STUN answer. werift waited 5 s for each offer
// and answer because of them (BUG-2 / OPEN-126, measured on the PH-1, 2026-12-24).
import { createSocket, type Socket } from 'dgram';
import * as werift from 'werift';
import { installWeriftGatherCap, STUN_WAIT_MS } from '../../node-app/werift-gather-cap';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A STUN server on loopback: answers after `delayMs`, or never. */
async function stunServer(delayMs: number | null): Promise<{ address: [string, number]; close: () => void }> {
  const W = werift as any;
  const socket: Socket = createSocket('udp4');
  socket.on('message', (raw, from) => {
    if (delayMs === null) return;
    const request = W.parseMessage(raw);
    if (!request) return;
    const response = new W.Message(W.methods.BINDING, W.classes.RESPONSE, request.transactionId);
    response.setAttribute('XOR-MAPPED-ADDRESS', ['203.0.113.7', from.port]);
    setTimeout(() => socket.send(response.bytes, from.port, from.address), delayMs);
  });
  await new Promise<void>((resolve) => socket.bind(0, '0.0.0.0', () => resolve()));
  return { address: ['127.0.0.1', socket.address().port], close: () => socket.close() };
}

async function gather(server: [string, number]): Promise<{ tookMs: number; types: () => string[]; close: () => Promise<void> }> {
  const conn = new (werift as any).Connection(true, { useIpv4: true, useIpv6: false, stunServer: server });
  const types: string[] = [];
  conn.onIceCandidate.subscribe((candidate: { type: string }) => types.push(candidate.type));
  const started = Date.now();
  await conn.gatherCandidates();
  return { tookMs: Date.now() - started, types: () => types, close: () => conn.close() };
}

describe('gathering addresses does not wait for a silent one (BUG-2)', () => {
  jest.setTimeout(30_000);

  it('without the cap an unanswered STUN request holds gathering for 5 s (the werift behaviour)', async () => {
    const server = await stunServer(null);
    const result = await gather(server.address);
    expect(result.tookMs).toBeGreaterThan(4_500);
    await result.close();
    server.close();
  });

  describe('with the cap', () => {
    beforeAll(() => installWeriftGatherCap((werift as any).Connection));

    it('gathering ends after the short wait, with the device addresses', async () => {
      const server = await stunServer(null);
      const result = await gather(server.address);
      expect(result.tookMs).toBeLessThan(STUN_WAIT_MS + 700);
      expect(result.types()).toContain('host');
      await result.close();
      server.close();
    });

    it('a quick answer ends gathering at once and is included', async () => {
      const server = await stunServer(20);
      const result = await gather(server.address);
      expect(result.tookMs).toBeLessThan(STUN_WAIT_MS);
      expect(result.types()).toContain('srflx');
      await result.close();
      server.close();
    });

    it('an answer after the wait is still announced', async () => {
      const server = await stunServer(STUN_WAIT_MS + 400);
      const result = await gather(server.address);
      expect(result.types()).not.toContain('srflx');
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(result.types()).toContain('srflx');
      await result.close();
      server.close();
    });

    it('the relay is still waited for', async () => {
      let relayReady: (value: string) => void = () => undefined;
      const relay = new Promise<string>((resolve) => { relayReady = resolve; });
      class Fake {
        iceLite = false; turnServer = ['127.0.0.1', 3478]; options = { turnUsername: 'u', turnPassword: 'p' };
        getCandidatePromises(): Promise<unknown>[] { return [Promise.resolve('host'), new Promise(() => undefined), relay]; }
      }
      installWeriftGatherCap(Fake, 50);
      let done = false;
      const all = Promise.allSettled(new Fake().getCandidatePromises()).then((r) => { done = true; return r; });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(done).toBe(false);
      relayReady('relay');
      expect((await all)[2]).toEqual({ status: 'fulfilled', value: 'relay' });
    });
  });
});
