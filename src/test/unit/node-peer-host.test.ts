/**
 * The GUI as a client of the node's peer host (owner direction 2026-12-06, step 1). Two devices
 * each run a real device-graph host (as the embedded node's core does) and a `PeerHostService`:
 * the core peer mesh with the production protocol manifest, `GraphLinkBridge` pumping
 * `graph.pull`, and the WebRTC session on werift. Each GUI is a `RemotePeerHost` that only sends
 * `peer.*` requests and follows `peer.events`. A message sent with `graph.sendMessage` on one
 * device is read from the other device's graph, and each GUI hears that its neighbor connected.
 *
 * Signalling uses the in-memory stand-in for the `p2p-signal` Gun calls (Gun does not echo writes
 * inside Jest); everything else is the production code path.
 */
import { NativeRadioLink } from '../../node-app/native-radio-link';
import { gunFixture } from '../support/gun-fixture';
import { randomBytes } from 'crypto';
import Gun from 'gun';
import SEA from 'gun/sea';
import { installSharingPolicy } from '../../core/sharing-policy';
import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { gunNodeStore } from '../../core/device-graph/node-store';
import { createGraphHost } from '../../core/device-graph/sync/graph-host';
import type { GraphCrypto, SeaPair } from '../../core/device-graph/sync/graph-sync';
import { portableEcdsaSign, portableEcdsaVerify } from '../../shared/portable-ecdsa';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PeerHostService } from '../../node-app/peer-host-service';
import { RemotePeerHost } from '../../peer-host/client';
import type { PeerHostEvent } from '../../peer-host/peer-host';
import { PEER_HOST_CAPABILITY } from '../../peer-host/protocol';
import { NEARBY_V3_DEFAULTS } from '../../shared/nearby-v3-config';
import * as p2pSessions from '../../web/services/p2p-webrtc-session';
import { setP2PContactIdentityResolver, type P2PVersionMismatchEvent } from '../../web/services/p2p-webrtc-session';

jest.setTimeout(60_000);

const crypto: GraphCrypto = {
  secret: async (epub, pair) => (await (SEA as any).secret(epub, pair)) || undefined,
  encrypt: async (data, key) => String(await (SEA as any).encrypt(data, key)),
  decrypt: async (data, key) => (SEA as any).decrypt(data, key),
  sign: portableEcdsaSign,
  verify: portableEcdsaVerify,
  randomHex: (bytes) => randomBytes(bytes).toString('hex'),
};
const HUB = 'https://hub.example/gun';

/** A storage adapter that answers every read, found or not, as Radisk does. */
function installMemoryStore(G: any) {
  G.on('create', function (this: any, root: any) {
    this.to.next(root);
    if (!root.opt.memoryStore) return;
    const disk = new Map<string, any>();
    root.on('put', function (this: any, msg: any) {
      this.to.next(msg);
      if (msg._?.rad) return;
      const p = msg.put;
      const node = disk.get(p['#']) || { _: { '#': p['#'], '>': {} } };
      node[p['.']] = p[':'];
      node._['>'][p['.']] = p['>'];
      disk.set(p['#'], node);
      root.on('in', { '@': msg['#'], ok: 1 });
    });
    root.on('get', function (this: any, msg: any) {
      this.to.next(msg);
      const soul = msg.get?.['#'];
      if (typeof soul !== 'string') return;
      const node = disk.get(soul);
      const faith: any = function () { /* from storage */ };
      faith.faith = true;
      faith.rad = msg.get;
      root.on('in', { '@': msg['#'], put: node ? { [soul]: JSON.parse(JSON.stringify(node)) } : undefined, _: faith });
    });
  });
}

/** The `p2p-signal` subset of Gun the signaler uses, shared by both devices (the hub's role). */
function memoryPubSub(): unknown {
  const channels = new Map<string, Map<string, unknown>>();
  const listeners = new Map<string, Set<(data: unknown, key: string) => void>>();
  return {
    get: (a: string) => ({
      get: (b: string) => ({
        get: (c: string) => ({
          put: (data: unknown) => {
            const id = `${a}/${b}`;
            if (!channels.has(id)) channels.set(id, new Map());
            channels.get(id)!.set(c, data);
            for (const listener of listeners.get(id) ?? []) setImmediate(() => listener(data, c));
          },
        }),
        map: () => ({
          on: (listener: (data: unknown, key: string) => void) => {
            const id = `${a}/${b}`;
            if (!listeners.has(id)) listeners.set(id, new Set());
            listeners.get(id)!.add(listener);
            for (const [key, data] of channels.get(id) ?? []) setImmediate(() => listener(data, key));
            return { off: () => listeners.get(id)?.delete(listener) };
          },
        }),
      }),
    }),
  };
}

const until = async (check: () => Promise<boolean> | boolean, ms = 30_000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out');
};

// Test data in its own fixed folder, wiped at start (owner rule 2026-11-27).
const DATA = path.join(os.tmpdir(), 'iinpublic-e2e-radata', 'node-peer-host-unit');

describe('PeerHostService driven by RemotePeerHost: the GUI as the node\'s client', () => {
  const env = process.env.DISABLE_HMR;
  const hosts: Array<{ stop(): void }> = [];

  beforeAll(() => {
    process.env.DISABLE_HMR = 'true';
    installSharingPolicy(Gun);
    installMemoryStore(Gun);
    fs.rmSync(DATA, { recursive: true, force: true });
  });
  afterAll(() => {
    if (env === undefined) delete process.env.DISABLE_HMR; else process.env.DISABLE_HMR = env;
  });
  afterEach(() => {
    for (const host of hosts.splice(0).reverse()) host.stop();
    setP2PContactIdentityResolver(null);
  });

  it('releases expired polls and wakes every waiting window on stop', async () => {
    const service = new PeerHostService({
      core: async () => undefined, gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1', dataDir: path.join(DATA, 'polls'),
    });
    hosts.push(service);
    const poll = (waitMs: number) => service.handle({ name: 'peer.events', waitMs });
    const waiters = () => (service as any).waiters.size;
    await poll(5);
    expect(waiters()).toBe(0);
    const pending = Promise.all([poll(20_000), poll(20_000)]);
    await until(() => waiters() === 2);
    service.stop();
    expect(waiters()).toBe(0);
    expect(await pending).toEqual([
      expect.objectContaining({ events: [] }), expect.objectContaining({ events: [] }),
    ]);
  });

  it('tells the window once per person that their app is too old, and nothing after it stopped', async () => {
    const listeners: Array<(event: P2PVersionMismatchEvent) => void> = [];
    const stopped = jest.fn();
    const subscribe = jest.spyOn(p2pSessions, 'onP2PVersionMismatch').mockImplementation((listener) => {
      listeners.push(listener);
      return stopped;
    });
    try {
      const service = new PeerHostService({
        core: async () => undefined, gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1', dataDir: path.join(DATA, 'too-old'),
      });
      hosts.push(service);
      const refused = (otherUserId: string, direction: P2PVersionMismatchEvent['direction']) =>
        listeners[0]!({ conversationId: 'c', otherUserId, direction, localVersion: '1.0.505', remoteVersion: '1.0.395' });
      refused('tom', 'remote-too-old');
      refused('tom', 'remote-too-old');
      refused('ann', 'local-newer');
      refused('olga', 'remote-too-old');
      const { events } = await service.handle({ name: 'peer.events', waitMs: 0 }) as { events: Array<{ event?: PeerHostEvent } & PeerHostEvent> };
      expect(events.map((entry) => entry.event ?? entry).filter((event) => event.type === 'peer-too-old').map((event) => (event as { userId: string }).userId))
        .toEqual(['tom', 'olga']);
      service.retire();
      expect(stopped).toHaveBeenCalledTimes(1);
    } finally {
      subscribe.mockRestore();
    }
  });

  it('keeps a replacement host offline until the new identity permits the network', async () => {
    const network = jest.fn();
    const service = new PeerHostService({
      core: async () => undefined, gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1',
      dataDir: path.join(DATA, 'paused'), networkInitiallyPaused: true,
      activeNetwork: () => 'cellular', onNetwork: network,
    });
    try {
      await service.takeUnattended();
      await service.handle({ name: 'peer.events', waitMs: 0 });
      expect(network).not.toHaveBeenCalled();
      const identity = { userId: 'new', stageName: 'New', pair: await (SEA as any).pair() };
      const settings = { authoritativeDirectTalkDelivery: true, nearbyConfig: { ...NEARBY_V3_DEFAULTS }, networks: { cellular: false } };
      await service.handle({ name: 'peer.start', identity, settings });
      expect(service.state().networkPaused).toBe(true);
      expect(network).not.toHaveBeenCalled();
      // Stop at the network boundary before opening any real links.
      network.mockImplementationOnce(() => { service.retire(); });
      await expect(service.handle({ name: 'peer.start', identity,
        settings: { ...settings, networks: { cellular: true } } })).rejects.toThrow('retired');
      expect(network.mock.calls).toEqual([[true]]);
      expect(service.state().running).toBe(false);
    } finally {
      service.retire();
    }
  });

  it('keeps pending events for the next visible Android window without treating background polls as attendance', async () => {
    const service = new PeerHostService({
      core: async () => undefined, gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1', dataDir: path.join(DATA, 'foreground'),
    });
    try {
      const pending = service.handle({ name: 'peer.events', waitMs: 20_000 });
      await until(() => service.attended());
      service.setNativeForeground(false);
      expect(service.attended()).toBe(false);
      expect(await pending).toEqual(expect.objectContaining({ events: [], seq: 0 }));

      const notice = { type: 'link-opened', userId: 'someone' };
      (service as any).push(notice);
      expect(await service.handle({ name: 'peer.events', waitMs: 0 }))
        .toEqual(expect.objectContaining({ events: [], seq: 0 }));
      expect(service.attended()).toBe(false);
      service.setNativeForeground(true);
      expect(service.attended()).toBe(true);
      expect(await service.handle({ name: 'peer.events', waitMs: 0 }))
        .toEqual(expect.objectContaining({ events: [notice], seq: 1 }));
    } finally {
      service.retire();
    }
  });

  it('routes undelivered graph entries from the hidden host without a WebView update', async () => {
    const service = new PeerHostService({
      core: async () => undefined, gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1',
      dataDir: path.join(DATA, 'hidden-graph-owed'), nativeForeground: false,
    });
    const setGraphOwed = jest.fn();
    (service as any).host = { mesh: { setGraphOwed }, stop: jest.fn() };
    try {
      (service as any).push({ type: 'graph', event: { type: 'owed', peers: ['bob'] } });
      expect(setGraphOwed).toHaveBeenLastCalledWith(['bob']);
      await service.handle({ name: 'peer.call', call: { method: 'setGraphOwed', args: [[]] } });
      expect(setGraphOwed).toHaveBeenLastCalledWith(['bob']);
      (service as any).push({ type: 'graph', event: { type: 'owed', peers: [] } });
      expect(setGraphOwed).toHaveBeenLastCalledWith([]);
    } finally {
      service.retire();
    }
  });

  it('reconciles Node-owned Android links when a WebView reattaches', async () => {
    const service = new PeerHostService({
      core: async () => undefined, gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1',
      dataDir: path.join(DATA, 'reattach-mesh'), nativeForeground: true,
    });
    const resumeRoomConnections = jest.fn();
    const networkChanged = jest.fn();
    (service as any).host = { mesh: { resumeRoomConnections, networkChanged }, stop: jest.fn() };
    try {
      await service.handle({ name: 'peer.call', call: { method: 'resumeRoomConnections', args: [] } });
      expect(networkChanged).toHaveBeenCalledTimes(1);
      expect(resumeRoomConnections).not.toHaveBeenCalled();
    } finally {
      service.retire();
    }
  });

  // Owner, 2026-12-23: always looking for people, except at the times and places set in Settings.
  describe('with no window', () => {
    const point = { latitude: 32.7, longitude: -117.1, precisionMeters: 1_000 };
    const quiet = (action: 'blur' | 'hide', start: string, end: string) => ({
      settings: { version: 1, places: [], quietNow: false, quietNowAction: 'blur', schedule: { enabled: true, start, end, action } },
      residentFix: null, normal: { point, traveler: false }, blurred: { point: { ...point, precisionMeters: 50_000 }, traveler: false }, room: null,
    });
    const setup = (name: string) => {
      const service = new PeerHostService({
        core: async () => undefined, gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1',
        dataDir: path.join(DATA, name), nativeForeground: false,
      }) as any;
      const mesh = { joinRoom: jest.fn(async () => undefined), leaveRoom: jest.fn(), setGraphOwed: jest.fn(), getDiagnostics: () => ({}) };
      const made: Array<{ position: () => unknown; stopped: boolean; refresh: jest.Mock }> = [];
      service.identity = { userId: 'me', stageName: 'Me', pair: { pub: 'p', priv: 'p', epub: 'e', epriv: 'e' } };
      service.host = {
        mesh, stop: jest.fn(), releaseNearby: jest.fn(),
        createNearby: (options: { position: () => unknown }) => {
          const runtime = { position: options.position, stopped: false, start: () => undefined, refresh: jest.fn(), stop: () => { runtime.stopped = true; }, service: { refresh: jest.fn(async () => undefined), entries: () => [] } };
          made.push(runtime);
          return runtime;
        },
      };
      return { service, mesh, made };
    };
    const at = (clock: string) => jest.useFakeTimers({ now: new Date(`2026-12-23T${clock}:00`), doNotFake: ['setImmediate', 'nextTick'] });
    afterEach(() => jest.useRealTimers());

    it('hides and stops looking when the quiet hours begin, and looks for people again when they end', () => {
      at('21:59');
      const { service, mesh, made } = setup('quiet-hours');
      try {
        service.settings = { position: { point, traveler: false }, quiet: quiet('hide', '22:00', '07:00') };
        service.applySearch();
        expect(made).toHaveLength(1);
        jest.setSystemTime(new Date('2026-12-23T22:00:00'));
        service.applySearch();
        expect(made[0]!.stopped).toBe(true);
        expect(mesh.leaveRoom).toHaveBeenCalledTimes(1);
        jest.setSystemTime(new Date('2026-12-24T07:00:00'));
        service.applySearch();
        expect(made).toHaveLength(2);
        expect(made[1]!.position()).toEqual({ point, traveler: false });
      } finally { service.retire(); }
    });

    it('looks again in the morning although the window was closed while hidden', () => {
      at('23:00');
      const { service, made } = setup('quiet-closed');
      try {
        service.settings = { position: null, quiet: quiet('hide', '22:00', '07:00') };
        service.applySearch();
        expect(made).toHaveLength(0);
        jest.setSystemTime(new Date('2026-12-24T07:00:00'));
        service.applySearch();
        expect(made).toHaveLength(1);
      } finally { service.retire(); }
    });

    // Owner, 2026-12-23: the app is aware of location changes, records them and acts on them.
    describe('follows the phone', () => {
      const cafe = { latitude: 32.7, longitude: -117.1 };
      const home = { latitude: 32.8, longitude: -117.2 };
      const start = (name: string, location: Record<string, unknown>, action: 'blur' | 'hide' = 'hide') => {
        const made = setup(name);
        const radio = new NativeRadioLink();
        made.service.options.radio = radio;
        made.service.stopFixes = radio.onSnapshot((snapshot: any) => made.service.takeFix(snapshot.location));
        const core = jest.fn(async (_request: any) => undefined);
        made.service.options.core = core;
        let at = 0;
        const report = (more: Record<string, unknown> = {}) => radio.report({ epoch: '', waitMs: 0, snapshot: {
          at: ++at, enabled: true, generation: 0, capabilities: {}, readiness: {}, wifiDirect: {}, networkPath: {}, measurements: {}, ...more } as any });
        const quietAtHome = { ...quiet(action, '22:00', '22:00'), residentFix: cafe };
        quietAtHome.settings.schedule.enabled = false;
        quietAtHome.settings.places = [{ id: 'h', name: 'Home', ...home, radiusMeters: 500, action }] as any;
        made.service.settings = {
          position: { point, traveler: false }, quiet: quietAtHome,
          location: { fixAt: Date.now() - 9_000, moves: true, travelling: false, traveler: false, record: true, whileClosed: true, areaMode: 'close-nearby', square: null, ...location },
        };
        return { ...made, report, core };
      };
      const now = Date.now();
      const fixAt = (place: typeof cafe, timeMs: number) => ({ location: { ...place, accuracy: 20, timeMs: now - 10_000 + timeMs } });

      it('hides on arriving at a quiet place and is back, where the phone is, after leaving it', async () => {
        const { service, made, report, core } = start('follow-hide', {});
        try {
          await report();
          service.applySearch();
          expect((await report()).commands).toEqual([expect.objectContaining({ name: 'followLocation', args: ['places'] })]);
          expect(made).toHaveLength(1);
          await report(fixAt(home, 2_000));
          expect(made[0]!.stopped).toBe(true);
          expect(core).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'deviceGraph.setLocation', point: null, trackEnabled: true, trackPoint: expect.objectContaining(home) }));
          const away = { latitude: 33.5, longitude: -117.9 };
          await report(fixAt(away, 3_000));
          expect(made).toHaveLength(2);
          const shown = (made[1]!.position() as any).point;
          expect(Math.abs(shown.latitude - away.latitude)).toBeLessThan(0.1);
          expect(shown).not.toMatchObject(away);
        } finally { service.retire(); }
      });

      it('a tablet without GPS stays marked as a Traveler when the node moves its card', async () => {
        for (const traveler of [true, false]) {
          const { service, made, report } = start(`follow-mark-${traveler}`, { traveler });
          try {
            await report();
            service.applySearch();
            await report(fixAt({ latitude: 33.5, longitude: -117.9 }, 3_000));
            expect(made.at(-1)!.position()).toMatchObject({ traveler, point: expect.objectContaining({ precisionMeters: expect.any(Number) }) });
          } finally { service.retire(); }
        }
      });

      it('asks the phone for nothing while the app is closed, unless that is switched on', async () => {
        const { service, made, report } = start('follow-closed-off', { whileClosed: false });
        const last = async () => (await report()).commands.at(-1);
        try {
          await report();
          service.applySearch();
          expect((await report()).commands).toEqual([]);
          expect(made[0]!.refresh).not.toHaveBeenCalled();
          service.setNativeForeground(true); // the window opens: its daily track, and a look for people now
          expect(made[0]!.refresh).toHaveBeenCalledTimes(1);
          expect(await last()).toMatchObject({ name: 'followLocation', args: ['track'] });
          await report({ following: 'track' });
          service.setNativeForeground(false);
          expect(await last()).toMatchObject({ name: 'followLocation', args: [''] });
          service.settings.location.whileClosed = true;
          service.applySearch();
          expect(await last()).toMatchObject({ name: 'followLocation', args: ['places'] });
        } finally { service.retire(); }
      });

      it('shows only the wide area at a place set to blur', async () => {
        const { service, made, report } = start('follow-blur', {}, 'blur');
        try {
          await report();
          service.applySearch();
          await report(fixAt(home, 2_000));
          expect(made[0]!.position()).toMatchObject({ point: { precisionMeters: 50_000 } });
        } finally { service.retire(); }
      });

      it('records nothing without the daily track, and nothing at all at a travel point', async () => {
        const quietly = start('follow-no-track', { record: false });
        const travelling = start('follow-travelling', { moves: false, travelling: true });
        try {
          for (const { report, service } of [quietly, travelling]) { await report(); service.applySearch(); await report(fixAt({ latitude: 33, longitude: -117 }, 2_000)); }
          expect(quietly.core.mock.calls.map(([request]) => request.trackEnabled)).toEqual([false]);
          expect(quietly.core.mock.calls[0]![0]).not.toHaveProperty('trackPoint');
          expect(travelling.core).not.toHaveBeenCalled();
          expect(travelling.made[0]!.position()).toEqual({ point, traveler: false });
        } finally { quietly.service.retire(); travelling.service.retire(); }
      });

      it('never shows someone who chose Contacts only, and ignores a fix older than the window had', async () => {
        const { service, report } = start('follow-contacts-only', { areaMode: 'contacts-only' }, 'blur');
        try {
          await report(fixAt(home, 500));
          expect(service.position()).toEqual({ point, traveler: false });
          await report(fixAt(home, 2_000));
          expect(service.position()).toBeNull();
        } finally { service.retire(); }
      });

      describe('in a Place, entered while I was there (BUG-6)', () => {
        const MIN = 60_000;
        const far = { latitude: 33.5, longitude: -117.9 };
        const nearbyRoom = { roomId: 'nearby-v3' } as any;
        const place = { id: 'place_cafe', ...cafe, awayMs: 5 * MIN, nearbyRoom, here: cafe };
        const inPlace = (name: string, more: Record<string, unknown> = {}) => {
          jest.useFakeTimers({ now, doNotFake: ['setImmediate', 'nextTick', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
          const made = start(name, { moves: false, record: false, place, ...more });
          made.service.settings.quiet = undefined;
          made.service.settings.position = { point, traveler: false, scope: 'place:place_cafe' };
          made.service.settings.localSearch = { room: { roomId: 'place_cafe' } };
          return made;
        };
        const pass = (service: any, ms: number) => { jest.setSystemTime(Date.now() + ms); service.applySearch(); };
        const leftEvents = (service: any) => service.queue.filter((item: any) => item.event.type === 'place-left').map((item: any) => item.event.placeId);

        it('takes me back to Nearby once I have been away for five minutes, and tells the window', async () => {
          const { service, report } = inPlace('place-walk-away');
          try {
            await report();
            service.applySearch();
            expect((await report()).commands).toEqual([expect.objectContaining({ name: 'followLocation', args: ['places'] })]);
            await report(fixAt(far, 2_000));
            pass(service, 4 * MIN);
            expect(service.position()).toMatchObject({ scope: 'place:place_cafe' });
            pass(service, 2 * MIN);
            expect(service.position().scope).toBeUndefined();
            expect(Math.abs(service.position().point.latitude - far.latitude)).toBeLessThan(0.1);
            expect(service.localSearchSettings().room).toBe(nearbyRoom);
            pass(service, 10 * MIN);
            expect(leftEvents(service)).toEqual(['place_cafe']); // said once
          } finally { service.retire(); }
        });

        it('stays while I am there, also after a few minutes outside, and leaves the decision to an open window', async () => {
          const { service, report } = inPlace('place-stay');
          try {
            await report(fixAt(cafe, 2_000));
            pass(service, 60 * MIN);
            await report(fixAt(far, 60 * MIN));
            pass(service, 4 * MIN);
            await report(fixAt(cafe, 64 * MIN + 1));
            pass(service, 4 * MIN);
            await report(fixAt(far, 68 * MIN + 2));
            pass(service, 4 * MIN);
            service.setNativeForeground(true);
            pass(service, 4 * MIN);
            service.setNativeForeground(false);
            pass(service, 0);
            expect(leftEvents(service)).toEqual([]);
            expect(service.position()).toMatchObject({ scope: 'place:place_cafe' });
          } finally { service.retire(); }
        });

        // A page behind a closed app lives on for a while: it read the new place itself, and the phone,
        // standing still there, reported nothing newer to the node (native-app/54, 2026-12-26).
        it('goes by the page\'s own last look when that is the newest', async () => {
          const { service, report } = inPlace('place-page-saw-it');
          try {
            await report(fixAt(far, 2_000));
            service.settings = { ...service.settings, location: { ...service.settings.location, fixAt: now, place: { ...place, here: far } } };
            pass(service, 0);
            pass(service, 6 * MIN);
            expect(leftEvents(service)).toEqual(['place_cafe']);
            expect(Math.abs(service.position().point.latitude - far.latitude)).toBeLessThan(0.1);
          } finally { service.retire(); }
        });

        it('is still so after the phone restarted the node', async () => {
          const { service, report } = inPlace('place-restart');
          await report(fixAt(far, 2_000));
          pass(service, 0);
          pass(service, 6 * MIN);
          const { settings } = service;
          const { point: shown } = service.position();
          service.storage.flush();
          const next = new PeerHostService({ ...service.options, radio: undefined }) as any;
          try {
            next.applySearch(); // nobody has told it anything yet
            next.settings = settings;
            next.applySearch();
            expect(next.position()).toEqual({ point: shown, traveler: false });
          } finally { next.retire(); service.retire(); }
        });

        it('a fix too vague to tell does not take me out', async () => {
          const { service, report } = inPlace('place-vague');
          const nextStreet = { latitude: cafe.latitude + 0.012, longitude: cafe.longitude }; // 1.3 km away
          try {
            await report({ location: { ...nextStreet, accuracy: 3_000, timeMs: now - 8_000 } });
            pass(service, 0);
            pass(service, 60 * MIN);
            expect(leftEvents(service)).toEqual([]);
            await report({ location: { ...nextStreet, accuracy: 30, timeMs: now - 7_000 } });
            pass(service, 0);
            pass(service, 6 * MIN);
            expect(leftEvents(service)).toEqual(['place_cafe']);
          } finally { service.retire(); }
        });

        it('says it again to a window that starts in that Place, and shows me nowhere when the window says so', async () => {
          const { service, report } = inPlace('place-window-starts');
          try {
            await report(fixAt(far, 2_000));
            pass(service, 0);
            pass(service, 6 * MIN);
            const pair = { pub: 'p', priv: 'x', epub: 'e', epriv: 'y' };
            service.identity = { userId: 'me', stageName: 'Me', pair };
            service.host = { startGraphLinks: async () => undefined, stop: () => undefined, isRunning: () => true, mesh: {}, graph: { isRunning: () => true } };
            service.state = () => ({});
            service.queue.length = 0;
            await service.start(service.identity, { ...service.settings, position: null });
            expect(leftEvents(service)).toEqual(['place_cafe']);
            expect(service.position()).toBeNull(); // still starting, hidden, or Contacts only
            service.applySearch();
            await service.start(service.identity, { ...service.settings, position: null });
            expect(leftEvents(service)).toEqual(['place_cafe', 'place_cafe']);
            service.host = null;
          } finally { service.retire(); }
        });

        it('a visitor from afar is never taken out', async () => {
          const { service, report } = inPlace('place-visitor', { place: undefined });
          try {
            await report(fixAt(far, 2_000));
            pass(service, 60 * MIN);
            expect(service.position()).toMatchObject({ scope: 'place:place_cafe' });
            expect(leftEvents(service)).toEqual([]);
          } finally { service.retire(); }
        });

        it('the window that comes back leaves it too; entering the Place again later counts anew', async () => {
          const { service, report } = inPlace('place-back');
          try {
            await report(fixAt(far, 2_000));
            pass(service, 0);
            pass(service, 6 * MIN);
            expect(leftEvents(service)).toEqual(['place_cafe']);
            service.setNativeForeground(true);
            service.applySearch();
            expect(service.position().scope).toBeUndefined(); // still Nearby while the window finds out
            service.settings = { ...service.settings, position: { point, traveler: false }, location: { ...service.settings.location, place: undefined, moves: true } };
            service.applySearch();
            service.settings = { ...service.settings, position: { point, traveler: false, scope: 'place:place_cafe' }, location: { ...service.settings.location, place, moves: false } };
            service.applySearch();
            expect(service.position()).toMatchObject({ scope: 'place:place_cafe' });
          } finally { service.retire(); }
        });
      });

      it('leaves it to the window while one is open', async () => {
        const { service, report, core } = start('follow-window', { record: false });
        try {
          await report();
          service.setNativeForeground(true);
          await report(fixAt(home, 2_000));
          expect((await report()).commands).toEqual([]);
          expect(core).not.toHaveBeenCalled();
          expect(service.position()).toEqual({ point, traveler: false });
        } finally { service.retire(); }
      });

      it('records the daily track under an open window too, and tells its map', async () => {
        const { service, report, core } = start('follow-window-track', {});
        core.mockImplementation(async () => ({ ok: true, track: { recorded: true } }) as any);
        try {
          await report();
          service.setNativeForeground(true);
          expect((await report()).commands).toEqual([expect.objectContaining({ name: 'followLocation', args: ['track'] })]);
          await report(fixAt(cafe, 2_000));
          expect(core).toHaveBeenLastCalledWith(expect.objectContaining({ point: expect.objectContaining(cafe), trackEnabled: true }));
          await new Promise((resolve) => setImmediate(resolve));
          expect(service.queue.map((item: any) => item.event.type)).toContain('track-recorded');
          await report(fixAt(home, 3_000));
          expect(core).toHaveBeenLastCalledWith(expect.objectContaining({ point: null, trackEnabled: true })); // a place set to hide
        } finally { service.retire(); }
      });

      it('does not record an old fix as if I were there now', async () => {
        const { service, report, core } = start('follow-old-fix', { fixAt: 0 });
        try {
          await report();
          await report(fixAt(cafe, -3_600_000));
          expect(core).toHaveBeenLastCalledWith(expect.objectContaining({ trackEnabled: false }));
        } finally { service.retire(); }
      });
    });

    it('goes on looking, at the wide area only, when quiet means blur', () => {
      at('23:00');
      const { service, made } = setup('quiet-blur');
      try {
        service.settings = { position: { point, traveler: false }, quiet: quiet('blur', '22:00', '07:00') };
        service.applySearch();
        expect(made[0]!.position()).toMatchObject({ point: { precisionMeters: 50_000 } });
      } finally { service.retire(); }
    });

    it('keeps the matches made meanwhile for one alert, over a restart, until the app is opened', async () => {
      const { service } = setup('kept-matches');
      const heard = jest.fn();
      try {
        service.onWaitingQuestion(heard);
        expect(service.lastMatch()).toBeNull();
        service.keepMatch('t1', 'bob');
        service.keepMatch('t1', 'bob');
        service.keepMatch('t2', 'bob');
        expect(service.lastMatch()).toEqual({ userId: 'bob', talkId: 't2', people: 1 });
        service.keepMatch('t1', 'carol');
        expect(heard).toHaveBeenCalledTimes(3);
        expect(service.waiting()).toMatchObject({ count: 0, matches: 3 });
        await new Promise((resolve) => setTimeout(resolve, 350)); // the storage file is written behind
      } finally { service.stop(); clearInterval(service.unattendedTimer); }
      const { service: restarted } = setup('kept-matches');
      try {
        expect(restarted.waiting()).toMatchObject({ matches: 3 });
        expect(restarted.lastMatch()).toEqual({ userId: 'carol', talkId: 't1', people: 2 });
        restarted.clearWaiting();
        expect(restarted.waiting()).toMatchObject({ matches: 0, matchedAt: 0 });
      } finally { restarted.retire(); }
    });

    it('connects the people it lists by itself', () => {
      const { service, mesh } = setup('connect-listed');
      try {
        service.settings = { position: { point, traveler: false } };
        const bob = { userId: 'bob', stageName: 'Bob', pub: 'b', isTraveler: false };
        service.push({ type: 'nearby-roster', members: [bob], entries: [] });
        expect(mesh.joinRoom).toHaveBeenCalledWith('nearby-v3', [bob, { userId: 'me', stageName: 'Me' }], { personal: true, replace: true });
      } finally { service.retire(); }
    });
  });

  // 2026-12-22 (1,300 Talks on a C10 and an M10): 40 and 15 received Talks never reached the list.
  // One failed read made the look-up count as "none", and a window joining a running node got none.
  it('gives every window the arrivals nobody decided on, looking again when storage was busy', async () => {
    const row = (talkId: string) => ({ talkId, from: 'bob', when: 1, talk: { title: talkId } });
    let rows = [row('t1')];
    let fails = 1;
    const service = new PeerHostService({
      core: async (request) => {
        if (request.name !== 'graph.undecided') return undefined;
        if (fails > 0) { fails -= 1; throw new Error('storage did not answer'); }
        return rows.filter((r) => !request.exclude?.includes(`${r.talkId}|${r.from}|${r.when}`));
      },
      gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1', dataDir: path.join(DATA, 'undecided-window'),
      log: () => undefined,
    });
    Object.assign(service as any, { undecidedOfferMs: 20, undecidedRetryMs: 20 });
    let ack = 0;
    const got: string[] = [];
    const poll = async () => {
      const answer = await service.handle({ name: 'peer.events', ack, waitMs: 0 }) as any;
      ack = answer.seq;
      for (const e of answer.events) if (e.type === 'graph' && e.event.type === 'talk') got.push(e.event.talkId);
    };
    const identity = { userId: 'alice', stageName: 'Alice', pair: await (SEA as any).pair() };
    const start = () => service.handle({ name: 'peer.start', identity,
      settings: { authoritativeDirectTalkDelivery: true, nearbyConfig: { ...NEARBY_V3_DEFAULTS } } });
    try {
      await poll();
      await start();
      await until(async () => { await poll(); return got.length > 0; }, 5_000);
      expect(got).toEqual(['t1']);
      // The window died with t1 and t2 came meanwhile: a new one on the same running node gets both.
      rows = [row('t1'), row('t2')];
      ack = 0;
      await start();
      await until(async () => { await poll(); return got.length > 2; }, 5_000);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await poll();
      expect(got).toEqual(['t1', 't1', 't2']); // each once per window
    } finally {
      service.retire();
    }
  });

  // The look-up runs some seconds after the window joined. With the screen off just then it was skipped
  // for good: a question the node had kept was missing from the list until the next start (BUG-27).
  it('gives a window that was out of sight the undecided arrivals once it is back in front', async () => {
    const service = new PeerHostService({
      core: async (request) => request.name === 'graph.undecided' && !request.exclude?.length ? [{ talkId: 't1', from: 'bob', when: 1, talk: { title: 't1' } }] : undefined,
      gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1', dataDir: path.join(DATA, 'undecided-hidden'), nativeForeground: true,
      log: () => undefined,
    });
    Object.assign(service as any, { undecidedOfferMs: 20, undecidedRetryMs: 20 });
    jest.spyOn((service as any).unattended, 'handle').mockResolvedValue('kept');
    let ack = 0;
    const got: string[] = [];
    const poll = async () => {
      const answer = await service.handle({ name: 'peer.events', ack, waitMs: 0 }) as any;
      ack = answer.seq || ack;
      for (const e of answer.events) if (e.type === 'graph' && e.event.type === 'talk') got.push(e.event.talkId);
    };
    const identity = { userId: 'alice', stageName: 'Alice', pair: await (SEA as any).pair() };
    const start = () => service.handle({ name: 'peer.start', identity,
      settings: { authoritativeDirectTalkDelivery: true, nearbyConfig: { ...NEARBY_V3_DEFAULTS } } });
    try {
      await start();
      await until(async () => { await poll(); return got.length > 0; }, 5_000);
      await poll(); // this window has it
      await start(); // a new window on the running node …
      service.setNativeForeground(false); // … and the screen goes off at once
      await new Promise((resolve) => setTimeout(resolve, 150));
      await poll();
      expect(got).toEqual(['t1']);
      service.setNativeForeground(true);
      await until(async () => { await poll(); return got.length > 1; }, 2_000);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await poll();
      expect(got).toEqual(['t1', 't1']); // once more, for this window
    } finally {
      service.retire();
    }
  });

  it('leaves a recovered offer from another room for the visible window to decide', async () => {
    const offer = { talkId: 'talk', from: 'bob', talk: { title: 'Question' }, context: { roomId: 'place_previous' } };
    const logged: string[] = [];
    const service = new PeerHostService({
      core: async (request) => request.name === 'graph.undecided' ? [offer] : undefined,
      gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1',
      dataDir: path.join(DATA, 'hidden-previous-room'), nativeForeground: false,
      log: (line) => { logged.push(line); },
    });
    (service as any).host = { mesh: { getDiagnostics: () => ({ roomId: 'nearby-v3' }) }, stop: jest.fn() };
    const handle = jest.spyOn((service as any).unattended, 'handle');
    try {
      await service.takeUnattended();
      expect(handle).not.toHaveBeenCalled();
      expect(service.waiting()).toMatchObject({ count: 0, latestAt: 0 });
      // The log says why no notification follows, once however often it is checked.
      (service as any).undecidedCheckedAt = 0;
      await service.takeUnattended();
      expect(logged.filter((line) => line.includes('left for the window'))).toEqual([
        '[unattended] left for the window: talk is for room place_previous, this phone is in nearby-v3',
      ]);
    } finally {
      service.retire();
    }
  });

  it('keeps which questions wait for the user across a restart, so the phone alerts once (D10)', async () => {
    const dataDir = path.join(DATA, 'waiting-restart');
    const row = (talkId: string, title: string, when: number) => ({ talkId, from: 'bob', when, talk: { title, questions: [{ id: 'q', text: title }] } });
    let rows = [row('t1', 'One', 1)];
    const deleted = new Set<string>();
    const asked: Array<string[] | undefined> = [];
    const open = () => {
      const service = new PeerHostService({
        core: async (request) => {
          if (request.name === 'graph.undecided') {
            asked.push(request.exclude);
            return rows.filter((r) => !request.exclude?.includes(`${r.talkId}|${r.from}|${r.when}`));
          }
          if (request.name === 'graph.deletedAt') return deleted.has(request.talkId) ? 5 : null;
          return undefined;
        },
        gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1', dataDir, nativeForeground: false, log: () => undefined,
      });
      const inner = service as any;
      inner.host = { mesh: { getDiagnostics: () => ({ roomId: 'nearby-v3' }), setGraphOwed: jest.fn() }, stop: jest.fn() };
      inner.identity = { userId: 'alice', stageName: 'Alice', pair: {} };
      inner.settings = { unattended: { chatbotEnabled: false, intakeFilters: { allowedLanguages: ['en'], allowedTalkTypes: ['flow'] }, knownContactIds: [], travelerIds: [], ageVerified: false, locationConsent: false } };
      jest.spyOn(inner.unattended.ports, 'blocked').mockResolvedValue(false);
      jest.spyOn(inner.unattended, 'take').mockResolvedValue('kept');
      const check = async () => { inner.undecidedCheckedAt = 0; await service.takeUnattended(); };
      return { service, inner, check };
    };
    const first = open();
    await first.check();
    const before = first.service.waiting();
    expect(before.count).toBe(1);
    // What was looked at is not read again, so older arrivals get their turn.
    await first.check();
    expect(asked.at(-1)).toEqual(['t1|bob|1']);
    clearInterval(first.inner.unattendedTimer); // killed right after the phone heard of the question

    const second = open();
    expect(second.service.waiting()).toEqual(before); // at once, before anything is looked up
    await second.check();
    expect(second.service.waiting()).toEqual(before); // the same question: no newer time, no second alert

    rows = [row('t1', 'One, edited', 2)];
    await second.check();
    const edited = second.service.waiting();
    expect(edited.count).toBe(1);
    expect(edited.latestAt).toBeGreaterThan(before.latestAt); // a new version is a new question

    deleted.add('t1');
    rows = [];
    await second.check();
    expect(second.service.waiting()).toMatchObject({ count: 0, latestAt: 0 }); // its author took it back
    second.service.retire();
  });

  it('carries a graph message between two node-owned devices, and tells each GUI', async () => {
    const signal = memoryPubSub();
    const pairs = new Map<string, SeaPair>();
    const device = async (userId: string) => {
      const pair = (await (SEA as any).pair()) as SeaPair;
      pairs.set(userId, pair);
      const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
      gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
      const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
      const graph = createDeviceGraph(store, { randomBytes: (n) => new Uint8Array(randomBytes(n)) });
      const core = createGraphHost({ gun, store, graph, crypto });
      hosts.push({ stop: () => core.sync()?.wakePull() });
      const service = new PeerHostService({
        core: (request) => core.handle(request as any),
        gun: signal,
        apiBase: 'http://127.0.0.1:1',
        dataDir: path.join(DATA, userId),
        publicUser: async (id) => (pairs.get(id) ? { pub: pairs.get(id)!.pub, epub: pairs.get(id)!.epub } : null),
        log: () => undefined,
      });
      hosts.push(service);
      const events: PeerHostEvent[] = [];
      const gui = new RemotePeerHost({
        core: (request) => service.handle(request as any),
        identity: () => ({ userId, stageName: userId, pair: pair as any }),
        settings: () => ({ authoritativeDirectTalkDelivery: true, nearbyConfig: { ...NEARBY_V3_DEFAULTS } }),
        emit: (event) => events.push(event),
        log: () => undefined,
      });
      hosts.push(gui);
      expect(await gui.startGraphLinks()).toBe(true);
      return { userId, pair, core, gui, events };
    };
    const alice = await device('alice-node');
    const bob = await device('bob-node');
    expect(PeerHostService.capability).toBe(PEER_HOST_CAPABILITY);

    const room = 'nearby-v3';
    await Promise.all([
      alice.gui.mesh.joinRoom(room, [{ userId: alice.userId, pub: alice.pair.pub }, { userId: bob.userId, pub: bob.pair.pub }], { replace: true }),
      bob.gui.mesh.joinRoom(room, [{ userId: bob.userId, pub: bob.pair.pub }, { userId: alice.userId, pub: alice.pair.pub }], { replace: true }),
    ]);
    // The GUI learns of the link from the node's events, and reads it from the mirrored state.
    await until(() => alice.gui.graph.isOpen(bob.userId) && bob.gui.graph.isOpen(alice.userId));
    expect(alice.events.some((event) => event.type === 'neighbor-connected' && event.userId === bob.userId)).toBe(true);
    expect(alice.gui.mesh.neighborPub(bob.userId)).toBe(bob.pair.pub);

    const sent = await alice.core.handle({ name: 'graph.sendMessage', peerUserId: bob.userId, conv: 'c-node', text: 'from a node, no page' } as any) as { eventId: string };
    expect(typeof sent.eventId).toBe('string');
    await until(async () => {
      const messages = await bob.core.handle({ name: 'graph.conversationMessages', conversationId: 'c-node' } as any) as Array<Record<string, unknown>>;
      return messages.some((message) => message.text === 'from a node, no page' && message.direction === 'received');
    });
  });

  it('a node restarted with no window resumes the last host from the custody pair, for that identity only', async () => {
    const userId = 'resume-node';
    const pair = (await (SEA as any).pair()) as SeaPair;
    const other = (await (SEA as any).pair()) as SeaPair;
    const dataDir = path.join(DATA, userId);
    const node = () => {
      const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
      gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
      const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
      const core = createGraphHost({ gun, store, graph: createDeviceGraph(store, { randomBytes: (n) => new Uint8Array(randomBytes(n)) }), crypto });
      hosts.push({ stop: () => core.sync()?.wakePull() });
      const service = new PeerHostService({ core: (request) => core.handle(request as any), gun: memoryPubSub(), apiBase: 'http://127.0.0.1:1', dataDir, log: () => undefined });
      hosts.push(service);
      return service;
    };
    const resumeFile = path.join(dataDir, 'peer-host-resume.json');
    // Only me in the room: no link to open, so nothing keeps dialling after the test.
    const members = [{ userId, pub: pair.pub }];

    // The window starts the host and joins a room.
    const first = node();
    const gui = new RemotePeerHost({
      core: (request) => first.handle(request as any),
      identity: () => ({ userId, stageName: 'Resumer', pair: pair as any }),
      settings: () => ({ authoritativeDirectTalkDelivery: true, nearbyConfig: { ...NEARBY_V3_DEFAULTS } }),
      emit: () => undefined,
      log: () => undefined,
    });
    hosts.push(gui);
    expect(await gui.startGraphLinks()).toBe(true);
    await gui.mesh.joinRoom('nearby-v3', members, { replace: true });
    await until(() => fs.existsSync(resumeFile) && JSON.parse(fs.readFileSync(resumeFile, 'utf8')).room?.[0] === 'nearby-v3');
    const saved = fs.readFileSync(resumeFile, 'utf8');
    expect(saved).not.toContain(String(pair.priv));
    expect(saved).not.toContain(String(pair.epriv));

    // The process restarts; no window comes back.
    first.stop();
    const restarted = node();
    const state = async () => ((await restarted.handle({ name: 'peer.events', waitMs: 0 } as any)) as { state: { running: boolean } }).state;
    expect((await state()).running).toBe(false);
    expect(await restarted.handle({ name: 'peer.resume', pair: other } as any)).toEqual({ resumed: false, reason: 'other-identity' });
    expect(await restarted.handle({ name: 'peer.resume', pair } as any)).toEqual({ resumed: true });
    await until(async () => (await state()).running);
    const mesh = await restarted.handle({ name: 'peer.call', call: { method: 'testMeshDiagnostics', args: [] } } as any) as { roomId?: string };
    expect(mesh.roomId).toBe('nearby-v3'); // the room the window had joined
    // Already running: nothing more to do.
    expect(await restarted.handle({ name: 'peer.resume', pair } as any)).toEqual({ resumed: false, reason: 'running' });

    // The user stops the host: nothing to resume after that.
    await restarted.handle({ name: 'peer.stop' } as any);
    expect(fs.existsSync(resumeFile)).toBe(false);
    expect(await node().handle({ name: 'peer.resume', pair } as any)).toEqual({ resumed: false, reason: 'nothing-to-resume' });
  });
});
