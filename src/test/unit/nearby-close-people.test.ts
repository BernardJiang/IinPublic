/**
 * NEAR-1: who is close by. Two phones next to each other swap their signed Nearby cards directly,
 * over a real HTTP connection here, and answer nobody they should not.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { NearbyClosePeople, LOCAL_CARD_PATH, type NearbyClosePeoplePorts } from '../../node-app/nearby-close-people';
import { createNearbyCard, type NearbyCard } from '../../shared/nearby-v3-card';
import { NEARBY_V3_DEFAULTS } from '../../shared/nearby-v3-config';
import { snapPublicLocation } from '../../shared/public-location';
import type { SeaSigningPair } from '../../shared/p2p-runtime';
import SEA from 'gun/sea';

const PARK = snapPublicLocation({ latitude: 37.7694, longitude: -122.4862 }, 3_000);
const CHICAGO = snapPublicLocation({ latitude: 41.8781, longitude: -87.6298 }, 3_000);
const LAN = '192.168.10.7';
const URL_B = 'http://192.168.10.8:8088/gun';

type Phone = { close: NearbyClosePeople; card: NearbyCard | null; got: string[]; changes: number; now: { ms: number }; allowed: Set<string> };

const cardOf = async (name: string, point = PARK, scope: NearbyCard['scope'] = 'nearby') => createNearbyCard({
  userId: `user-${name}`, pair: await SEA.pair() as SeaSigningPair, stageName: name, point, scope, lifetimeMs: NEARBY_V3_DEFAULTS.cardLifetimeMs,
});

function phone(card: NearbyCard | null, ports: Partial<NearbyClosePeoplePorts> = {}): Phone {
  const made: Phone = { close: undefined as never, card, got: [], changes: 0, now: { ms: Date.now() }, allowed: new Set(['lan', 'wifi-direct']) };
  made.close = new NearbyClosePeople({
    ownCard: () => made.card,
    maxLifetimeMs: () => NEARBY_V3_DEFAULTS.cardLifetimeMs,
    open: (via) => made.allowed.has(via),
    needsCard: () => true,
    onCard: (heard) => { made.got.push(heard.userId); },
    changed: () => { made.changes += 1; },
    log: () => undefined,
    now: () => made.now.ms,
    ...ports,
  });
  return made;
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
};

describe('NearbyClosePeople', () => {
  const servers: http.Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); })));
  });

  /** `to`'s node: what a visit to its private address reaches. */
  async function serve(to: Phone, from = LAN, answer?: (res: http.ServerResponse) => void): Promise<{ fetch: typeof fetch; visits: string[] }> {
    const visits: string[] = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        visits.push(String(req.url));
        if (answer) { answer(res); return; }
        void to.close.answer(JSON.parse(body), `::ffff:${from}`).then((reply) => {
          res.statusCode = reply ? 200 : 404;
          res.end(reply ? JSON.stringify(reply) : '');
        });
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { visits, fetch: ((url: string, init: RequestInit) => fetch(`${base}${new URL(url).pathname}`, init)) as typeof fetch };
  }

  it('two phones next to each other know each other after one visit, however far apart their points are', async () => {
    const bob = phone(await cardOf('bob', CHICAGO));
    const net = await serve(bob);
    const alice = phone(await cardOf('alice'), { fetch: net.fetch });
    alice.close.heard({ pubs: [], phones: [{ url: URL_B }] });
    await until(() => alice.got.length === 1);
    expect(net.visits).toEqual([LOCAL_CARD_PATH]);
    expect(alice.got).toEqual(['user-bob']);
    expect(bob.got).toEqual(['user-alice']);
    expect(alice.close.pubs()).toEqual([bob.card!.pub]);
    expect(bob.close.pubs()).toEqual([alice.card!.pub]);
  });

  it('both calling at once is one meeting', async () => {
    const [bob, alice] = [phone(await cardOf('bob')), phone(await cardOf('alice'))];
    await Promise.all([1, 2, 3].map(() => bob.close.answer({ card: alice.card }, LAN)));
    expect(bob.got).toEqual(['user-alice']);
  });

  it('visits again only after four minutes, and forgets somebody who went away', async () => {
    const bob = phone(await cardOf('bob'));
    const net = await serve(bob);
    const alice = phone(await cardOf('alice'), { fetch: net.fetch });
    const look = () => alice.close.heard({ pubs: [], phones: [{ url: URL_B }] });
    look();
    await until(() => alice.got.length === 1);
    for (let i = 0; i < 7; i += 1) { alice.now.ms += 30_000; look(); }
    expect(net.visits).toHaveLength(1);
    alice.now.ms += 30_000;
    bob.card = await cardOf('bob'); // reissued meanwhile (somebody else here, by key)
    look();
    await until(() => alice.got.length === 2);
    alice.now.ms += 5 * 60_000;
    expect(alice.close.pubs()).toEqual([bob.card.pub]);
    alice.now.ms += 2 * 60_000;
    expect(alice.close.pubs()).toEqual([]);
  });

  it('calls nobody it can name already, and only phones on a private network', async () => {
    const net = await serve(phone(await cardOf('bob')));
    const alice = phone(await cardOf('alice'), { fetch: net.fetch, needsCard: (pub) => pub !== 'known' });
    alice.close.heard({ pubs: ['known'], phones: [{ url: URL_B, pub: 'known' }, { url: 'http://8.8.8.8:8088/gun' }, { url: 'https://192.168.10.8/gun' }, { url: 'nonsense' }] });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(net.visits).toEqual([]);
    expect(alice.close.pubs()).toEqual(['known']);
    expect(alice.changes).toBe(1);
  });

  it('a phone that does not answer is asked less and less often', async () => {
    const bob = phone(null);
    const net = await serve(bob);
    const alice = phone(await cardOf('alice'), { fetch: net.fetch });
    const asked: number[] = [];
    for (let second = 0; second <= 20 * 60; second += 30) {
      const before = net.visits.length;
      alice.close.heard({ pubs: [], phones: [{ url: URL_B }] });
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (net.visits.length > before) asked.push(second);
      alice.now.ms += 30_000;
    }
    expect(asked).toEqual([0, 30, 90, 210, 450, 750, 1050]);
    expect(alice.close.pubs()).toEqual([]);
  });

  it('tells nothing while hidden, switched off, in another room, or to anybody outside the private network', async () => {
    const own = await cardOf('bob');
    const bob = phone(own);
    const ask = async (from = LAN, value?: unknown) => bob.close.answer(value === undefined ? { card: await cardOf('eve') } : value, from);
    bob.card = null;
    expect(await ask()).toBeNull();
    bob.card = own;
    bob.allowed.delete('lan');
    expect(await ask()).toBeNull();
    expect(await ask('192.168.49.12')).toEqual({ card: own });
    bob.allowed = new Set(['lan']);
    expect(await ask('192.168.49.12')).toBeNull();
    for (const address of ['127.0.0.1', '8.8.8.8', '::1', 'fe80::1', '']) expect(await ask(address)).toBeNull();
    expect(await ask(LAN, { card: await cardOf('eve', PARK, 'place:cafe') })).toBeNull();
    expect(await ask(LAN, { card: own })).toBeNull();
    for (const value of [null, {}, 'x', { card: 'x' }]) expect(await ask('192.168.10.9', value)).toBeNull();
    expect(bob.got).toEqual(['user-eve']);
  });

  it('takes only a card its owner signed, and no more than six visits a minute from one phone', async () => {
    const bob = phone(await cardOf('bob'));
    const eve = await cardOf('eve');
    expect(await bob.close.answer({ card: { ...eve, stageName: 'Alice' } }, LAN)).toBeNull();
    expect(await bob.close.answer({ card: { ...eve, point: CHICAGO } }, LAN)).toBeNull();
    expect(bob.close.pubs()).toEqual([]);
    for (let i = 0; i < 4; i += 1) expect(await bob.close.answer({ card: eve }, LAN)).not.toBeNull();
    expect(await bob.close.answer({ card: eve }, LAN)).toBeNull();
    expect(await bob.close.answer({ card: eve }, '192.168.10.99')).not.toBeNull();
    bob.now.ms += 60_000;
    expect(await bob.close.answer({ card: eve }, LAN)).not.toBeNull();
  });

  it('does not swallow an endless or foreign answer', async () => {
    const bob = phone(await cardOf('bob'));
    for (const answer of [
      (res: http.ServerResponse) => { res.end(`{"card":"${'x'.repeat(200_000)}"}`); },
      (res: http.ServerResponse) => { res.end('<html>a printer</html>'); },
      (res: http.ServerResponse) => { res.writeHead(302, { location: 'http://192.168.10.1/' }); res.end(); },
    ]) {
      const net = await serve(bob, LAN, answer);
      const alice = phone(await cardOf('alice'), { fetch: net.fetch });
      alice.close.heard({ pubs: [], phones: [{ url: URL_B }] });
      await until(() => net.visits.length === 1);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(alice.got).toEqual([]);
    }
  });

  it('nobody is close by once the search stopped, also when a visit is still under way', async () => {
    const bob = phone(await cardOf('bob'));
    let finish: () => void = () => undefined;
    const net = await serve(bob, LAN, (res) => { finish = () => { res.end(JSON.stringify({ card: bob.card })); }; });
    const alice = phone(await cardOf('alice'), { fetch: net.fetch });
    alice.close.heard({ pubs: ['carol'], phones: [{ url: URL_B }] });
    await until(() => net.visits.length === 1);
    alice.close.clear();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(alice.close.pubs()).toEqual([]);
    expect(alice.got).toEqual([]);
    expect(alice.changes).toBe(2);
  });
});
