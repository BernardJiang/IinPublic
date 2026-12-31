/** @jest-environment node */

// FEAT-15 (owner, 2026-12-31): two phones that can reach each other over Wi-Fi and over mobile data use
// Wi-Fi. werift ranks the network that carries the internet first, also when that is mobile data.
import os from 'os';
import { MOBILE_LOCAL_PREFERENCE, localPreferenceOf, rankByCost } from '../../node-app/network-rank';
import { NativeRadioLink } from '../../node-app/native-radio-link';
import { __test, installNodeWebRtcGlobals } from '../../node-app/werift-webrtc';

/* eslint-disable @typescript-eslint/no-explicit-any */

const up = (address: string) => [{ address, internal: false, family: address.includes(':') ? 'IPv6' : 'IPv4', netmask: '', mac: '00:00:00:00:00:00', cidr: null }] as any;
/** RFC 8445 §5.1.2.1, as werift computes it; 126 = an address of the phone itself. */
const host = (address: string, localPreference: number) => ({ host: address, type: 'host', priority: 126 * 2 ** 24 + localPreference * 256 + 255 });
/** RFC 8445 §6.1.2.3: the order in which pairs of addresses are preferred. */
const pairRank = (mine: number, theirs: number) => [Math.min(mine, theirs), Math.max(mine, theirs)];

describe('the rank of a phone\'s own addresses', () => {
  const phone = { rmnet_data0: up('2001:db8::5'), 'p2p-wlan0-0': up('192.168.49.1'), wlan0: up('192.168.1.5') };

  it('puts mobile data last, also where it carries the internet, and touches nothing else', () => {
    const mobile = host('2001:db8::5', 65_535); // the internet's network: first for werift
    const group = host('192.168.49.1', 32_767);
    const wifi = host('192.168.1.5', 32_766);
    expect([mobile, group, wifi].map((address) => rankByCost(address, 0, phone))).toEqual([true, false, false]);
    expect([mobile, group, wifi].map(({ priority }) => localPreferenceOf(priority))).toEqual([MOBILE_LOCAL_PREFERENCE, 32_767, 32_766]);
    expect(mobile.priority % 256).toBe(255);
    expect(Math.floor(mobile.priority / 2 ** 24)).toBe(126);
  });

  it('makes both phones prefer the Wi-Fi Direct group, also when the other one does not rank yet', () => {
    const mobile = host('2001:db8::5', 65_535);
    const group = host('192.168.49.1', 32_767);
    const theirs = { mobile: host('2001:db8::6', 65_535).priority, group: host('192.168.49.85', 32_767).priority };
    const over = () => ({ mobile: pairRank(mobile.priority, theirs.mobile)[0]!, group: pairRank(group.priority, theirs.group)[0]! });
    expect(over().mobile).toBeGreaterThan(over().group); // as it was
    rankByCost(mobile, 0, phone);
    expect(over().group).toBeGreaterThan(over().mobile);
  });

  it('keeps two mobile addresses apart, and leaves an address the hub saw or a relay\'s as it is', () => {
    const first = host('2001:db8::5', 65_535);
    const second = host('2001:db8::5', 65_534);
    rankByCost(first, 0, phone); rankByCost(second, 1, phone);
    expect(first.priority).toBeGreaterThan(second.priority);
    const seen = { host: '2001:db8::5', type: 'srflx', priority: 1 };
    expect(rankByCost(seen, 0, phone)).toBe(false);
    expect(seen.priority).toBe(1);
  });
});

describe('what a phone tells the other one', () => {
  const real = os.networkInterfaces();
  // One address of this computer that a socket can be bound to.
  const mine = Object.values(real).flat().find((entry) => entry && !entry.internal && entry.family === 'IPv4')?.address;
  afterEach(() => jest.restoreAllMocks());

  /** What this computer's address is sent with, when it belongs to such an interface. */
  const sentFrom = async (name: string): Promise<{ preference: number; port: number }> => {
    jest.spyOn(os, 'networkInterfaces').mockReturnValue({ [name]: up(mine!) });
    const pc = new __test.NodeRTCPeerConnection({ iceServers: [] });
    const sent: string[] = [];
    (pc as any).onicecandidate = (event: any) => { if (event.candidate) sent.push(event.candidate.candidate); };
    try {
      pc.createDataChannel('x');
      await pc.setLocalDescription(await pc.createOffer());
      const lines = () => `${pc.localDescription!.sdp}\n${sent.join('\n')}`.split('\n').filter((line) => line.includes(` ${mine} `) && line.includes('typ host'));
      for (let turn = 0; !lines().length && turn < 200; turn += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      const sentAs = new Set(lines().map((line) => line.replace(/^.*candidate:/, '').split(' ').slice(3, 6).join(' ')));
      expect(sentAs.size).toBe(1);
      const [priority, , port] = [...sentAs][0]!.split(' ');
      return { preference: localPreferenceOf(Number(priority)), port: Number(port) };
    } finally { await pc.close(); }
  };

  (mine ? it : it.skip)('is that mobile data comes last and Wi-Fi does not', async () => {
    expect((await sentFrom('rmnet_data0')).preference).toBe(MOBILE_LOCAL_PREFERENCE);
    expect((await sentFrom('wlan0')).preference).toBeGreaterThan(MOBILE_LOCAL_PREFERENCE);
  });

  (mine ? it : it.skip)('names the socket on its Wi-Fi or mobile address, and no other, so that it can be kept on that network', async () => {
    const named: Array<[number, number, string]> = [];
    installNodeWebRtcGlobals({ onPhoneSocket: (fd, port, network) => { named.push([fd, port, network]); } });
    try {
      await sentFrom('p2p-wlan0-0');
      expect(named).toEqual([]);
      const [wifi, mobile] = [await sentFrom('wlan0'), await sentFrom('rmnet_data0')];
      expect(named).toEqual([[expect.any(Number), wifi.port, 'wifi'], [expect.any(Number), mobile.port, 'mobile']]);
      for (const [fd] of named) expect(fd).toBeGreaterThan(2);
    } finally { installNodeWebRtcGlobals(); }
  });

  // Off a Wi-Fi without internet and on it again: the same address, but the network it was tied to is gone (native-app/64).
  (mine ? it : it.skip)('names a socket it keeps again when the phone joins a network, and when the link looks for another path', async () => {
    const named: number[] = [];
    installNodeWebRtcGlobals({ onPhoneSocket: (_fd, port) => { named.push(port); } });
    const pc: any = new __test.NodeRTCPeerConnection({ iceServers: [] });
    const spy = jest.spyOn(os, 'networkInterfaces').mockReturnValue({ wlan0: [{ address: mine!, netmask: '255.255.255.0', family: 'IPv4', mac: '02:00:00:00:00:02', internal: false, cidr: `${mine}/24` }] });
    try {
      pc.createDataChannel('test');
      await pc.setLocalDescription(await pc.createOffer());
      for (let turn = 0; !named.length && turn < 200; turn += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(named).toHaveLength(1);
      await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
      expect(named).toEqual([named[0], named[0]]);
      pc.tieSocketsAgain();
      expect(named).toEqual([named[0], named[0], named[0]]);
    } finally { spy.mockRestore(); await pc.close(); installNodeWebRtcGlobals(); }
  });
});

describe('a socket of the phone', () => {
  const report = (transports: string[]) => ({ snapshot: { at: 1, enabled: true, generation: 0, capabilities: {}, readiness: {}, wifiDirect: {}, networkPath: { transports }, measurements: {} } });

  // The report can be from before the phone changed its network; Android's side knows (SocketTie).
  it('is to be tied to the network of its address, whatever the last report says', async () => {
    for (const transports of [['cellular'], ['wifi'], []]) {
      const radio = new NativeRadioLink();
      await radio.report(report(transports) as any);
      radio.keepOnItsNetwork(41, 50_123);
      expect((await radio.report({ waitMs: 0 })).commands.map(({ name, args }) => [name, ...args])).toEqual([['tieToItsNetwork', 41, 50_123]]);
    }
  });

  it('is on a Wi-Fi without internet when Android has its internet over mobile data', async () => {
    const without = async (transports: string[]) => { const radio = new NativeRadioLink(); await radio.report(report(transports) as any); return radio.internetOverMobileData(); };
    expect(await Promise.all([['cellular'], ['wifi'], ['wifi', 'cellular'], []].map(without))).toEqual([true, false, false, false]);
    expect(new NativeRadioLink().internetOverMobileData()).toBe(false);
  });
});
