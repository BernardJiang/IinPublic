/** The node looks for people over the phone's radios itself (owner, 2026-12-23). */
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { NativeRadioLink, type RadioSnapshot } from '../../node-app/native-radio-link';
import { hubServesSearch, NearbyLocalSearch } from '../../node-app/nearby-local-search';
import { BASELINE_ROOM_PROTOCOL_CHECKPOINT } from '../../shared/active-exchange-room';
import type { LocalSearchSettings } from '../../shared/nearby-local-search';

const settings = (overrides: Partial<LocalSearchSettings> = {}): LocalSearchSettings => ({
  room: { ...BASELINE_ROOM_PROTOCOL_CHECKPOINT, version: 1, roomId: 'nearby-v3', enteredAt: '', transitionId: '', neighborLimit: 12, exchangeState: 'active' },
  lan: true, bluetooth: true, wifiDirect: true, cellular: true, meteredPermission: 'wait-for-free',
  routePreferences: { freeFirst: true, directFirst: true, batteryAware: true },
  ...overrides,
});
let at = 0;
const snapshot = (overrides: Partial<RadioSnapshot> = {}): RadioSnapshot => ({
  at: ++at, enabled: true, generation: 0,
  capabilities: { wifiDirect: true, wifiDirectJoinByCredential: true, hostScore: 1 },
  readiness: { permission: true, wifiEnabled: true, locationEnabled: true, bluetoothEnabled: true, bluetoothPermission: true, wifiDirect: true, joinByCredential: true, ble: true },
  wifiDirect: { state: 'idle' }, networkPath: { connected: true, transports: ['wifi'] }, measurements: {},
  ...overrides,
});

describe('NativeRadioLink', () => {
  it('brings each command once: kept until acknowledged, all of them to a new poll', async () => {
    const link = new NativeRadioLink();
    const first = link.report({ waitMs: 10_000 });
    link.bridge().stopBlePresence();
    const answer = await first;
    expect(answer.commands.map((command) => command.name)).toEqual(['stopBlePresence']);
    // Its answer was lost: the same ack asks again.
    expect((await link.report({ epoch: answer.epoch, ack: 0, waitMs: 0 })).commands).toHaveLength(1);
    expect((await link.report({ epoch: answer.epoch, ack: 1, waitMs: 0 })).commands).toHaveLength(0);
  });

  it('an older report never replaces a newer one, and unknown events are not passed on', async () => {
    const link = new NativeRadioLink();
    const heard: string[] = [];
    for (const name of ['iinpublic-nearby-ble', 'something-else']) link.events.addEventListener(name, () => heard.push(name));
    const old = snapshot({ generation: 1 });
    await link.report({ snapshot: snapshot({ generation: 2 }) });
    await link.report({ snapshot: old, events: [{ name: 'something-else', detail: {} }, { name: 'iinpublic-nearby-ble', detail: {} }] });
    expect(link.current()?.generation).toBe(2);
    expect(heard).toEqual(['iinpublic-nearby-ble']);
  });
});

describe('NearbyLocalSearch', () => {
  /** An Android service that carries out every command and reports back. */
  function phone(current: { settings: LocalSearchSettings | null; onScreen?: boolean; apiBase?: string }) {
    const radio = new NativeRadioLink();
    const commands: string[] = [];
    let state = snapshot();
    let live = true;
    const search = new NearbyLocalSearch({
      radio, apiBase: current.apiBase ?? 'http://127.0.0.1:1', localPub: () => 'pub', settings: () => current.settings, listedPubs: () => [],
      onScreen: () => current.onScreen === true,
      addGunPeer: () => undefined, networkChanged: () => undefined, onEvent: () => undefined, onReadinessGap: () => undefined, log: () => undefined,
    });
    const loop = (async () => {
      let epoch = ''; let ack = 0;
      while (live) {
        const answer = await radio.report({ snapshot: { ...state, at: ++at }, epoch, ack, waitMs: 50 });
        epoch = answer.epoch;
        for (const command of answer.commands) { ack = command.seq; if (command.name !== 'report') commands.push(command.name); }
      }
    })();
    return {
      search, commands, set: (next: Partial<RadioSnapshot>) => { state = { ...state, ...next }; },
      end: async () => { live = false; search.dispose(); await loop; },
    };
  }
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(check()).toBe(true);
  };

  it('searches with no window, starts the radios again after Android stopped them, and ends when hidden', async () => {
    const current = { settings: settings() as LocalSearchSettings | null };
    const t = phone(current);
    try {
      await until(() => ['startLanDiscovery', 'startBlePresence', 'startWifiDirectServiceDiscovery'].every((name) => t.commands.includes(name)));
      t.commands.length = 0;
      t.set({ generation: 1 });
      await until(() => t.commands.includes('startLanDiscovery') && t.commands.includes('startBlePresence'));
      t.commands.length = 0;
      current.settings = { ...settings(), room: null };
      t.search.sync();
      await until(() => t.commands.includes('stopLanDiscovery') && t.commands.includes('stopBlePresence'));
      expect(t.search.state()).toBeNull();
    } finally { await t.end(); }
  });

  it('stays off while the user stopped Nearby from the notification', async () => {
    const t = phone({ settings: settings() });
    t.set({ enabled: false });
    try {
      await new Promise((resolve) => setTimeout(resolve, 150));
      t.commands.length = 0;
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(t.commands).toEqual([]);
      expect(t.search.state()).toBeNull();
    } finally { await t.end(); }
  });

  it.each([[true, '/api/local-link/hub-status'], [false, '/api/local-link/hub-status?line=1']])(
    'with the app on screen (%s) it asks whether the hub is there by %s', async (onScreen, expected) => {
      const asked: string[] = [];
      const node = createServer((req, res) => { asked.push(req.url ?? ''); res.end('{"reachable":true}'); });
      await new Promise<void>((resolve) => { node.listen(0, '127.0.0.1', resolve); });
      const t = phone({ settings: settings(), onScreen, apiBase: `http://127.0.0.1:${(node.address() as AddressInfo).port}` });
      try {
        await until(() => asked.some((url) => url.includes('hub-status')));
        expect(new Set(asked.filter((url) => url.includes('hub-status')))).toEqual(new Set([expected]));
      } finally { await t.end(); node.closeAllConnections(); await new Promise((resolve) => node.close(resolve)); }
    });

  it('uses the hub only over a network the user allows', () => {
    const path = (transports: string[], metered = false, connected = true) => ({ transports, metered, connected });
    expect(hubServesSearch(path(['wifi']), settings())).toBe(true);
    expect(hubServesSearch(path(['wifi'], false, false), settings())).toBe(false);
    expect(hubServesSearch(path(['cellular']), settings({ cellular: false }))).toBe(false);
  });
});
