/** A person's record and blocks on their way app → phone node → hub, each with the real services and HTTP. */
import SEA from 'gun/sea';
import Gun from 'gun';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import { EmbeddedHubRelayClient } from '../../node-app/embedded-hub-relay-client';
import { HubOutbox } from '../../node-app/hub-outbox';
import { registerUserRoutes } from '../../server/routes/user-routes';
import { GunService } from '../../server/services/gun-service';
import { UserKeyRegistry } from '../../server/services/user-key-registry';
import { UserService } from '../../server/services/user-service';
import { signOwnWord, type OwnWordPair } from '../../shared/own-word';
import { userIdForKeys } from '../../shared/user-key-id';

/* eslint-disable @typescript-eslint/no-explicit-any */

const services = (remember: boolean) => new UserService(
  new GunService((Gun as any)({ peers: [], axe: false, multicast: false, radisk: false, localStorage: false, stats: false, web: undefined })),
  new UserKeyRegistry({ dir: null, remember }),
);

describe('a signed word on its way through a phone\'s node', () => {
  let hub: Server;
  let node: express.Application;
  let bob: OwnWordPair;
  let stranger: OwnWordPair;
  let BOB = '';

  beforeEach(async () => {
    bob = await (SEA as any).pair();
    stranger = await (SEA as any).pair();
    BOB = userIdForKeys(bob);
    const hubApp = express().use(express.json());
    registerUserRoutes(hubApp, { userService: services(true) });
    await new Promise<void>((resolve) => { hub = hubApp.listen(0, '127.0.0.1', resolve); });
    node = express().use(express.json());
    const hubRelayClient = new EmbeddedHubRelayClient({ upstreamHubBaseUrl: `http://127.0.0.1:${(hub.address() as AddressInfo).port}` });
    registerUserRoutes(node, { userService: services(false), hubRelayClient, hubOutbox: new HubOutbox(hubRelayClient) });
  });
  afterEach(() => new Promise((resolve) => { hub.close(resolve); }));

  const record = (stageName: string) => ({ stageName, languages: ['en'], profile: [], interests: [] });
  const say = async (stageName: string, pair = bob, at = Date.now()) => ({ id: BOB, signed: await signOwnWord('record', BOB, record(stageName), pair, at) });
  const nameAtHub = async () => (await request(hub).get(`/api/users/${BOB}`)).body.stageName;

  it('the record arrives as signed; nobody else\'s does, at the node or at the hub', async () => {
    await request(node).post('/api/users').send(await say('Bob')).expect(200);
    expect(await nameAtHub()).toBe('Bob');
    for (const server of [node, hub]) {
      await request(server).post('/api/users').send({ id: BOB, ...record('Evil'), pub: bob.pub, epub: bob.epub }).expect(401);
      await request(server).post('/api/users').send(await say('Evil', stranger)).expect(409);
      await request(server).post(`/api/users/${BOB}/public-profile-foundation`).send({ headshot: 'evil.png' }).expect(401);
    }
    expect(await nameAtHub()).toBe('Bob');
  });

  it('plain fields beside a signed record do not count', async () => {
    for (const server of [node, hub]) {
      await request(server).post('/api/users').send({ ...record('Evil'), pub: stranger.pub, ...await say('Bob') }).expect(200);
    }
    expect((await request(hub).get(`/api/users/${BOB}`)).body).toMatchObject({ stageName: 'Bob', pub: bob.pub, epub: bob.epub });
  });

  it('a hub from before 1.0.519, which reads only plain fields, gets the name and the keys through the node', async () => {
    const old: any[] = [];
    const oldHub = express().use(express.json());
    oldHub.post('/api/users', (req, res) => { old.push(req.body); res.json(req.body); });
    const server = await new Promise<Server>((resolve) => { const s: Server = oldHub.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
      const phone = express().use(express.json());
      const hubRelayClient = new EmbeddedHubRelayClient({ upstreamHubBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
      registerUserRoutes(phone, { userService: services(false), hubRelayClient, hubOutbox: new HubOutbox(hubRelayClient) });
      await request(phone).post('/api/users').send(await say('Bob')).expect(200);
      expect(old).toEqual([expect.objectContaining({ id: BOB, stageName: 'Bob', pub: bob.pub, epub: bob.epub, signed: expect.any(String) })]);
    } finally {
      await new Promise((resolve) => { server.close(resolve); });
    }
  });

  it('the app hears from the hub, through the node, that there is a newer word', async () => {
    const later = Date.now() + 3_600_000;
    await request(hub).post('/api/users').send(await say('Bob', bob, later)).expect(200);
    const refused = await request(node).post('/api/users').send(await say('Robert')).expect(409);
    expect(refused.body.newest).toBe(later);
    await request(node).post('/api/users').send(await say('Robert', bob, later + 1)).expect(200);
    expect(await nameAtHub()).toBe('Robert');
  });

  it('a block and its end arrive; a stranger can neither block for Bob nor lift his block', async () => {
    const word = (blocked: boolean, pair = bob) => signOwnWord('block', BOB, { about: 'carol', blocked }, pair);
    const blockedAtHub = async () => (await request(hub).get(`/api/users/${BOB}/block-status/carol`)).body.blocked;
    // The node answers the app at once and tells the hub behind it.
    const becomes = async (blocked: boolean) => {
      for (let i = 0; i < 40 && await blockedAtHub() !== blocked; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(await blockedAtHub()).toBe(blocked);
    };
    await request(hub).post(`/api/users/${BOB}/blocks`).send({ targetId: 'carol' }).expect(401);
    await request(node).post(`/api/users/${BOB}/blocks`).send({ targetId: 'carol', signed: await word(true) }).expect(200);
    await becomes(true);
    await request(hub).delete(`/api/users/${BOB}/blocks/carol`).expect(401);
    await request(hub).delete(`/api/users/${BOB}/blocks/carol`).send({ signed: await word(false, stranger) }).expect(409);
    expect(await blockedAtHub()).toBe(true);
    await request(node).delete(`/api/users/${BOB}/blocks/carol`).send({ signed: await word(false) }).expect(200);
    await becomes(false);
  }, 20_000);
});
