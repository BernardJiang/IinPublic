/** @jest-environment node */

// werift 0.24.4 kept every connection closed while ICE was checking (OPEN-125): `close()` woke
// `connect()` with one ICE_FAILED but left `checkList` full, so `connect()` waited again forever and
// kept the closed connection; a phone node gained ~25 of them in 160 idle minutes (2026-12-10).
import * as werift from 'werift';
import { installWeriftIceRelease } from '../../node-app/werift-ice-release';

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

  it('without the patch connect() never settles after close (the werift bug)', async () => {
    // Documents what the patch works around; if a werift upgrade fixes it, this flips.
    expect(await connectThenClose()).toBe('hung');
  });

  it('with the patch connect() fails at once, so the closed connection can be collected', async () => {
    installWeriftIceRelease((werift as any).Connection);
    expect(await connectThenClose()).toBe('failed');
  });
});
