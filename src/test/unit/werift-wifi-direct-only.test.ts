/** @jest-environment node */

// Two phones on one Wi-Fi network that also share a Wi-Fi Direct group talked over the network, so a
// measurement of Wi-Fi Direct measured the router (native-app/58, 2026-12-25).
import { __test, overWifiDirectOnly } from '../../node-app/werift-webrtc';

describe('a phone that may use its Wi-Fi Direct group only', () => {
  const made: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    delete process.env.IINPUBLIC_WIFI_DIRECT_ONLY;
    await Promise.all(made.splice(0).map((pc) => pc.close()));
  });
  const filterOf = (): unknown => {
    const pc = new __test.NodeRTCPeerConnection();
    made.push(pc);
    return (pc as unknown as { config: { iceFilterCandidatePair?: unknown } }).config.iceFilterCandidatePair;
  };

  it('uses a path to the group and none to another network', () => {
    const to = (host: string) => overWifiDirectOnly({ remoteCandidate: { host } });
    expect([to('192.168.49.1'), to('192.168.49.85')]).toEqual([true, true]);
    expect([to('192.168.10.25'), to('10.2.131.47'), to('192.168.4.9')]).toEqual([false, false, false]);
  });

  it('is so only when asked for', () => {
    expect(filterOf()).toBeUndefined();
    process.env.IINPUBLIC_WIFI_DIRECT_ONLY = '1';
    expect(filterOf()).toBe(overWifiDirectOnly);
  });
});
