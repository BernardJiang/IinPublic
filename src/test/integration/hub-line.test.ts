/**
 * A hub and a phone's node with real HTTP between them: everything an idle phone waits for comes over
 * one open request (FEAT-12). Before, contact requests cost one every 20 s and "is the hub there" one
 * every 30 s, two thirds of what two phones sent in a night.
 */
import SEA from 'gun/sea';
import express from 'express';
import * as http from 'http';
import * as net from 'net';
import type { AddressInfo } from 'net';
import { EmbeddedHubRelayClient } from '../../node-app/embedded-hub-relay-client';
import { HubLine } from '../../node-app/hub-line';
import { quietGet } from '../../node-app/quiet-get';
import { registerLocalLinkRoutes } from '../../server/routes/local-link-routes';
import { registerMailboxRoutes } from '../../server/routes/mailbox-routes';
import { hubNearbyV3Config, registerNearbyV3Routes } from '../../server/routes/nearby-v3-routes';
import { MailboxStore } from '../../server/services/mailbox-store';
import { NearbyKnockMailbox } from '../../server/services/nearby-knock-mailbox';
import { NearbyV3Hub } from '../../server/services/nearby-v3-hub';
import { createNearbyKnock, nearbyKnockChannel } from '../../shared/nearby-v3-knock';
import type { SeaSigningPair } from '../../shared/p2p-runtime';

const until = async (check: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 300; i += 1) { if (check()) return; await new Promise((ok) => setTimeout(ok, 10)); }
  throw new Error(`never: ${what}`);
};

describe('one open request at the hub', () => {
  const servers: http.Server[] = [];
  const asked: string[] = [];
  let hubUrl = '';
  let phoneUrl = '';
  let line: HubLine;
  let alice: SeaSigningPair;
  let bob: SeaSigningPair;
  const env = process.env.IINPUBLIC_HUB_GUN_URL;

  const listen = async (app: express.Application): Promise<string> => {
    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((ok) => { server.listen(0, '127.0.0.1', ok); });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const count = (path: string) => asked.filter((entry) => entry.includes(path)).length;

  beforeAll(async () => { [alice, bob] = [await SEA.pair() as SeaSigningPair, await SEA.pair() as SeaSigningPair]; });
  beforeEach(async () => {
    asked.length = 0;
    const hub = express();
    hub.use(express.json());
    hub.use((req, _res, next) => { asked.push(`${req.method} ${req.url}`); next(); });
    const hubKnocks = new NearbyKnockMailbox();
    hub.get('/health', (_req, res) => { res.json({ ok: true }); });
    registerMailboxRoutes(hub, { mailboxStore: new MailboxStore(), knocks: hubKnocks, nodeEnv: 'test' });
    registerNearbyV3Routes(hub, { hub: new NearbyV3Hub(hubNearbyV3Config()), knocks: hubKnocks, relay: async () => false });
    hubUrl = await listen(hub);

    process.env.IINPUBLIC_HUB_GUN_URL = `${hubUrl}/gun`;
    const client = new EmbeddedHubRelayClient({ upstreamHubBaseUrl: hubUrl, quiet: quietGet });
    const phoneKnocks = new NearbyKnockMailbox();
    line = new HubLine(phoneKnocks);
    client.onNoAnswer = () => line.doubted();
    const phone = express();
    phone.use(express.json());
    registerMailboxRoutes(phone, { mailboxStore: new MailboxStore(), hubRelayClient: client, knocks: phoneKnocks, hubLine: line, nodeEnv: 'test' });
    registerNearbyV3Routes(phone, {
      hub: new NearbyV3Hub(hubNearbyV3Config()), knocks: phoneKnocks, line,
      relay: async (res, path, method, body, timeoutMs) => {
        try { const answer = await client.forwardHubApi(path, method, body, timeoutMs); res.status(answer.status).json(answer.body); }
        catch (error) { res.status(503).json({ error: String(error) }); }
        return true;
      },
    });
    registerLocalLinkRoutes(phone, undefined, line);
    phoneUrl = await listen(phone);
  });
  afterEach(async () => {
    if (env === undefined) delete process.env.IINPUBLIC_HUB_GUN_URL; else process.env.IINPUBLIC_HUB_GUN_URL = env;
    for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise((ok) => server.close(ok)); }
  });

  const waitForMail = (signal?: AbortSignal) => fetch(`${phoneUrl}/api/mailbox/alice/wait?since=${encodeURIComponent(new Date().toISOString())}&timeoutMs=60000`, signal ? { signal } : {})
    .then(async (response) => await response.json() as { changed: boolean; ids: string[] });
  const waitForKnocks = async () => (await (await fetch(`${phoneUrl}/api/nearby/v3/knocks/${nearbyKnockChannel(alice.pub)}?after=0&waitMs=5000`)).json() as { knocks: unknown[] }).knocks;
  const hubReachable = async (query = '?line=1') => (await (await fetch(`${phoneUrl}/api/local-link/hub-status${query}`)).json() as { reachable: boolean; line?: boolean });

  it('brings mail and contact requests, and answers for the hub, without another request', async () => {
    const leave = new AbortController();
    const mail = waitForMail(leave.signal);
    await until(() => line.up, 'the hub holds the request');
    // Nearby starts later than the mail wait: the line is asked for again, now with the channel.
    line.listen(nearbyKnockChannel(alice.pub));
    await until(() => line.up && count(`knocks=${nearbyKnockChannel(alice.pub)}`) === 1, 'the line brings contact requests');
    await until(() => line.listen(nearbyKnockChannel(alice.pub)), 'the hub holds the new one');
    asked.length = 0;

    const knocked = waitForKnocks();
    expect(await hubReachable()).toMatchObject({ reachable: true, line: true });
    const knock = await createNearbyKnock({ fromUserId: 'bob', pair: bob, toPub: alice.pub, card: null });
    expect((await fetch(`${hubUrl}/api/nearby/v3/knocks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ knock }) })).status).toBe(200);
    expect(await knocked).toEqual([knock]);
    // Nothing else went to the hub: no wait for contact requests, no /health.
    expect(count('/health')).toBe(0);
    expect(asked.filter((entry) => entry.startsWith('GET /api/nearby/v3/knocks'))).toEqual([]);

    // The same wait goes on after it, and the mail comes over it.
    await until(() => count('/wait') >= 1, 'asked again after the contact request');
    await fetch(`${hubUrl}/api/mailbox/alice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'letter', ciphertext: 'SEA{"ct":"x"}' }) });
    expect(await mail).toMatchObject({ changed: true, ids: ['letter'] });
    leave.abort();
  });

  it('asks the hub itself on screen, and as soon as something speaks against the line', async () => {
    const leave = new AbortController();
    void waitForMail(leave.signal).catch(() => undefined);
    await until(() => line.up, 'the hub holds the request');
    expect((await hubReachable('')).line).toBeUndefined();
    expect(count('/health')).toBe(1);
    line.doubted();
    // Within 10 s of the last look its answer is kept; the point is that the line is not trusted.
    expect(await hubReachable()).toEqual({ reachable: true, checkedAt: expect.any(String) });
    leave.abort();
  });

  it('says that the hub is gone when it is', async () => {
    const leave = new AbortController();
    void waitForMail(leave.signal).catch(() => undefined);
    await until(() => line.up, 'the hub holds the request');
    const hub = servers[0]!;
    hub.closeAllConnections();
    await new Promise((ok) => hub.close(ok));
    await until(() => !line.up, 'the line is down');
    expect((await hubReachable()).reachable).toBe(false);
    leave.abort();
  });

  it('ends when its time is up by the clock, although no timer ran while the phone slept (BUG-54)', async () => {
    const wait = fetch(`${phoneUrl}/api/mailbox/bob/wait?since=&timeoutMs=${60 * 60_000}`).then((answer) => answer.json());
    await until(() => line.up || count('/wait') === 1, 'the hub should have the request');
    const now = Date.now;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now() + 61 * 60_000);
    try {
      line.renew(); // what it waited for is over, as at the end of each quiet round
      const answer = await Promise.race([wait, new Promise((ok) => setTimeout(() => ok('still waiting'), 2_500))]);
      expect(answer).toMatchObject({ changed: false });
      // Before, the hub was asked to wait for one millisecond, every second, until the timers had caught up.
      expect(count('/wait')).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('never pings the quiet line: each ping would wake a sleeping phone', async () => {
    const pings = jest.spyOn(net.Socket.prototype, 'setKeepAlive');
    const leave = new AbortController();
    const mail = waitForMail(leave.signal);
    await until(() => line.up, 'the hub holds the request');
    const ownPort = Number(new URL(hubUrl).port);
    const toHub = pings.mock.contexts.filter((socket) => (socket as net.Socket).remotePort === ownPort);
    expect(toHub).toEqual([]);
    pings.mockRestore();
    leave.abort();
    await mail.catch(() => undefined);
  });
});
