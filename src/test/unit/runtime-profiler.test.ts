/** OPEN-73 diagnostics: requests and Gun records group by shape, not by id. */
import { routeKey, soulShape, installGunWireCounter, captureRuntimeWindow } from '../../server/services/runtime-profiler';

describe('runtime profiler grouping', () => {
  it('groups request routes without ids', () => {
    expect(routeKey('GET', '/api/mailbox/4b14f5de-6c7e-407b-96b1-e451a77ff786?x=1')).toBe('GET /api/mailbox/:uuid');
    expect(routeKey('GET', '/api/chatrooms/nearby_v2_e1_926050112988aa94871fe00d/members')).toBe('GET /api/chatrooms/:id/members');
  });

  it('groups Gun souls without ids', () => {
    expect(soulShape('users/4b14f5de-6c7e-407b-96b1-e451a77ff786/status')).toBe('users/:id/status');
    expect(soulShape('chatrooms/nearby_v2_e1_926050112988aa94871fe00d/members/abc')).toBe('chatrooms/:id/members/abc');
    expect(soulShape('~pubKeyAbc.def/profile/x')).toBe('~pub/profile/x');
    expect(soulShape(undefined)).toBe('(none)');
  });
});

describe('runtime window signalling counts (OPEN-124)', () => {
  it('counts p2p-signal traffic by channel, with the number of distinct frames', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Gun = require('gun');
    installGunWireCounter(Gun);
    const gun = Gun({ peers: [], localStorage: false, radisk: false, file: false, axe: false, multicast: false });
    const window = captureRuntimeWindow(1, false);
    // Frames arrive from the wire as writes to their own records.
    gun.get('p2p-signal/channelAAAAAAAAAA/f1').put({ frame: JSON.stringify({ conversationId: 'mesh:nearby-v3:a:b', kind: 'offer' }) });
    gun.get('p2p-signal/channelAAAAAAAAAA/f1').put({ frame: 'one again' });
    gun.get('p2p-signal/channelAAAAAAAAAA/f2').put({ frame: JSON.stringify({ conversationId: 'mesh:nearby-v3:a:b', kind: 'ice' }) });
    gun.get('users/someone').put({ name: 'not signalling' });
    const report = await window;
    const channel = report.signalChannels.find((entry) => entry.channel === 'channelAAAAA');
    expect(channel?.frames).toBe(2);
    expect((channel?.outPut ?? 0) + (channel?.inPut ?? 0)).toBeGreaterThanOrEqual(3);
    expect(channel?.kinds).toEqual({ 'mesh:nearby-v3 offer': 1, 'mesh:nearby-v3 ice': 1 });
    expect(report.signalChannels.every((entry) => entry.channel !== 'someone')).toBe(true);
  });
});
