import { activeNetworkOf } from '../../node-app/active-network';
import { pauseGunPeers, resumeGunPeers } from '../../node-app/gun-peer-pause';

const up = (address: string) => [{ address, internal: false, family: 'IPv4', netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null }] as any;
const loopback = [{ address: '127.0.0.1', internal: true, family: 'IPv4', netmask: '255.0.0.0', mac: '00:00:00:00:00:00', cidr: null }] as any;

describe('the network the node is on', () => {
  it('reads Android interface names: Wi-Fi first, then mobile data; Wi-Fi Direct is neither', () => {
    expect(activeNetworkOf({ lo: loopback, wlan0: up('192.168.1.5'), rmnet_data0: up('10.0.0.2') })).toBe('wifi');
    expect(activeNetworkOf({ lo: loopback, rmnet_data0: up('10.0.0.2'), 'p2p-wlan0-0': up('192.168.49.1') })).toBe('cellular');
    expect(activeNetworkOf({ lo: loopback, ccmni1: up('10.0.0.3') })).toBe('cellular');
    expect(activeNetworkOf({ lo: loopback, 'p2p-wlan0-0': up('192.168.49.1') })).toBeNull();
    expect(activeNetworkOf({ lo: loopback, en0: up('192.168.1.9') })).toBe('other');
    expect(activeNetworkOf({ lo: loopback })).toBeNull();
  });
});

describe('pausing the hub link', () => {
  it('takes the dialled peers out of Gun (so it does not reconnect), closes them, and gives them back', () => {
    const closed: string[] = [];
    const given: unknown[] = [];
    const peers: Record<string, any> = {
      'https://hub.example/gun': { url: 'https://hub.example/gun', wire: { close: () => closed.push('hub') } },
      incoming1: { id: 'incoming1', wire: { close: () => closed.push('incoming') } },
    };
    const gun = { back: () => ({ peers, mesh: { bye: () => undefined } }), opt: (value: unknown) => { given.push(value); } };
    const urls = pauseGunPeers(gun);
    expect(urls).toEqual(['https://hub.example/gun']);
    expect(Object.keys(peers)).toEqual(['incoming1']);
    expect(closed).toEqual(['hub']);
    resumeGunPeers(gun, urls);
    expect(given).toEqual([{ peers: ['https://hub.example/gun'] }]);
  });
});
