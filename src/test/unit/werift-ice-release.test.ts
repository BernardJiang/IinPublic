/** @jest-environment node */

// werift 0.24 kept every connection closed while ICE was checking (OPEN-125): `connect()` waited
// forever and kept the closed connection; a phone node gained ~25 of them in 160 idle minutes
// (2026-12-10). werift 0.29 ends it itself; this fails if an upgrade brings the leak back.
import * as werift from 'werift';
import { __test, CLOSED_ICE_RECHECK_MS } from '../../node-app/werift-webrtc';

/* eslint-disable @typescript-eslint/no-explicit-any */

const sleep = (ms: number) => new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), ms));

/** A controlling ICE connection checking a TEST-NET address that never answers, closed mid-check. */
async function connectThenClose(): Promise<'ok' | 'failed' | 'hung'> {
  const W = werift as any;
  const conn = new W.Connection(true, { useIpv4: true, useIpv6: false, stunServer: ['127.0.0.1', 9] });
  await conn.gatherCandidates();
  conn.setRemoteParams({ iceLite: false, usernameFragment: 'abcd', password: 'p'.repeat(22) });
  await conn.addRemoteCandidate(new W.Candidate('f1', 1, 'udp', 2130706431, '192.0.2.1', 9, 'host'));
  await conn.addRemoteCandidate(undefined);
  const outcome = conn.connect().then(() => 'ok' as const, () => 'failed' as const);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(conn.checkList.length).toBeGreaterThan(0);
  await conn.close();
  return Promise.race([outcome, sleep(3_000)]);
}

describe('werift ICE close while checking (OPEN-125)', () => {
  jest.setTimeout(30_000);

  it('connect() fails at once, so the closed connection can be collected', async () => {
    expect(await connectThenClose()).toBe('failed');
  });
});

describe('a connection this node closed keeps its ICE closed (OPEN-125)', () => {
  jest.setTimeout(30_000);

  /** A connection with an offer applied, then closed by this node; returns it and its ICE. */
  async function closedConnection(): Promise<{ pc: any; ice: any; transport: any }> {
    const pc = new __test.NodeRTCPeerConnection({ iceServers: [] });
    pc.createDataChannel('x');
    await pc.setLocalDescription(await pc.createOffer());
    await pc.close();
    const transport = pc.iceTransports[0];
    return { pc, ice: transport.connection, transport };
  }

  it('connect() on it closes ICE again instead of checking a peer that is gone', async () => {
    const { pc, ice, transport } = await closedConnection();
    expect(ice.state).toBe('closed');
    // What a late description call does: new remote credentials restart ICE, then connect().
    transport.restart();
    ice.setRemoteParams({ iceLite: false, usernameFragment: 'late', password: 'p'.repeat(22) });
    expect(ice.state).toBe('new');
    await pc.connect();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ice.state).toBe('closed');
  });

  it('an ICE connection reopened after close is closed again at the first recheck', async () => {
    const { ice, transport } = await closedConnection();
    transport.restart();
    expect(ice.state).toBe('new');
    await new Promise((resolve) => setTimeout(resolve, CLOSED_ICE_RECHECK_MS[0] + 500));
    expect(ice.state).toBe('closed');
  });
});
