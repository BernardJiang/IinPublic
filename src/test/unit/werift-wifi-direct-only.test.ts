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
    const path = (mine: string, theirs: string) => overWifiDirectOnly({ protocol: { localCandidate: { host: mine } }, remoteCandidate: { host: theirs } });
    expect([path('192.168.49.85', '192.168.49.1'), path('192.168.49.1', '192.168.49.85')]).toEqual([true, true]);
    // The last one goes out over the group and is answered over the Wi-Fi network.
    expect([path('192.168.10.29', '192.168.10.25'), path('192.168.49.85', '10.2.131.47'), path('192.168.10.29', '192.168.49.1')]).toEqual([false, false, false]);
  });

  it('is so only when asked for', () => {
    expect(filterOf()).toBeUndefined();
    process.env.IINPUBLIC_WIFI_DIRECT_ONLY = '1';
    expect(filterOf()).toBe(overWifiDirectOnly);
  });
});
