import express from 'express';
import request from 'supertest';
import { registerUserRoutes } from '../../server/routes/user-routes';
import { HubOutbox } from '../../node-app/hub-outbox';
import type { EmbeddedHubRelayClientLike } from '../../node-app/embedded-hub-relay-client';

function buildHubRelayClient(overrides: Partial<EmbeddedHubRelayClientLike> = {}): EmbeddedHubRelayClientLike {
  return {
    listMembers: jest.fn().mockResolvedValue([]),
    addMember: jest.fn().mockResolvedValue(undefined),
    touchMember: jest.fn().mockResolvedValue(undefined),
    removeMember: jest.fn().mockResolvedValue(undefined),
    listSignalingFrames: jest.fn().mockResolvedValue([]),
    postSignalingFrame: jest.fn().mockResolvedValue(undefined),
    getPublicUser: jest.fn().mockResolvedValue(null),
    upsertPublicUser: jest.fn().mockResolvedValue(undefined),
    getTurnCredentials: jest.fn().mockResolvedValue({ username: '', credential: '', ttl: 0, urls: [] }),
    listSupportMessages: jest.fn().mockResolvedValue([]),
    postSupportMessage: jest.fn().mockResolvedValue(undefined),
    postDelegateRequest: jest.fn().mockResolvedValue(undefined),
    listDelegateGrants: jest.fn().mockResolvedValue([]),
    getFaqBundle: jest.fn().mockResolvedValue(null),
    postFaqBundle: jest.fn().mockResolvedValue(undefined),
    postMailboxEnvelope: jest.fn().mockResolvedValue(undefined),
    listMailboxEnvelopes: jest.fn().mockResolvedValue([]),
      getGraphBlob: jest.fn().mockResolvedValue(null),
      putGraphBlob: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('user routes', () => {
  it('acknowledges a phone public-key publish only after the hub accepts it', async () => {
    const app = express();
    app.use(express.json());
    const user = { id: 'alice', stageName: 'Alice', pub: 'pub_alice', epub: 'epub_alice', profile: [] };
    const upsertPublicUser = jest.fn().mockResolvedValue(user);
    const hubPublish = jest.fn()
      .mockRejectedValueOnce(new Error('hub unavailable'))
      .mockResolvedValueOnce(undefined);
    registerUserRoutes(app, {
      userService: { upsertPublicUser } as any,
      hubRelayClient: buildHubRelayClient({ upsertPublicUser: hubPublish }),
    });

    await request(app).post('/api/users').send(user).expect(503);
    await request(app).post('/api/users').send(user).expect(200);
    expect(hubPublish).toHaveBeenCalledTimes(2);
    expect(hubPublish).toHaveBeenLastCalledWith(user);
  });

  it('retires unauthenticated contact CRUD without touching the public graph', async () => {
    const app = express();
    app.use(express.json());
    const userService = { addKnownPerson: jest.fn(), removeKnownPerson: jest.fn(), listKnownPeople: jest.fn() };
    registerUserRoutes(app, { userService: userService as any });
    await request(app).post('/api/users/owner/known-people').send({ targetId: 'friend', label: 'friend', notes: 'private' }).expect(410);
    await request(app).get('/api/users/owner/known-people').expect(410);
    await request(app).delete('/api/users/owner/known-people/friend').expect(410);
    expect(userService.addKnownPerson).not.toHaveBeenCalled();
    expect(userService.removeKnownPerson).not.toHaveBeenCalled();
    expect(userService.listKnownPeople).not.toHaveBeenCalled();
  });

  it('does not trust a claimed viewer identity or accept private profile rows on the public API', async () => {
    const app = express();
    app.use(express.json());
    const userService = {
      getUser: jest.fn().mockResolvedValue({
        id: 'owner', stageName: 'Owner', pub: 'pub', epub: 'epub',
        profile: [{ id: 'public', visibility: 'public' }, { id: 'private', visibility: 'private' }],
        knownPeople: [{ userId: 'friend' }], blockedUserIds: ['blocked'],
      }),
      updatePublicProfileFoundation: jest.fn().mockResolvedValue(undefined),
      isBlocked: jest.fn().mockResolvedValue(false),
    };
    registerUserRoutes(app, { userService: userService as any });
    const ownerClaim = await request(app).get('/api/users/owner?viewerId=owner').expect(200);
    expect(userService.getUser).toHaveBeenCalledWith('owner', { viewerId: null });
    expect(ownerClaim.body.profile).toEqual([{ id: 'public', visibility: 'public' }]);
    expect(ownerClaim.body.knownPeople).toEqual([]);
    expect(ownerClaim.body.blockedUserIds).toBeUndefined();

    const publicRow = { id: 'public', question: 'Public', answer: 'yes', visibility: 'public' };
    const privateRow = { id: 'private', question: 'Private', answer: 'secret', visibility: 'private' };
    await request(app).post('/api/users/owner/public-profile-foundation')
      .send({ profile: [publicRow, privateRow] }).expect(200);
    expect(userService.updatePublicProfileFoundation).toHaveBeenCalledWith('owner', expect.objectContaining({ profile: [publicRow] }));
  });

  it('falls back to the explicit hub relay when local user data lacks public keys', async () => {
    const app = express();
    app.use(express.json());
    const userService = {
      getUser: jest.fn().mockResolvedValue({
        conversations: { '#': 'users/browser_1/conversations' },
      }),
      isBlocked: jest.fn(),
      upsertPublicUser: jest.fn(),
    };
    const hubRelayClient = buildHubRelayClient({
      getPublicUser: jest.fn().mockResolvedValue({
        id: 'browser_1',
        stageName: 'Browser',
        pub: 'pub_browser',
        epub: 'epub_browser',
        profile: [{ id: 'secret', visibility: 'private', answer: 'hidden' }],
        knownPeople: [{ userId: 'contact', nickname: 'hidden' }],
      }),
    });
    registerUserRoutes(app, { userService: userService as any, hubRelayClient });

    const res = await request(app).get('/api/users/browser_1');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 'browser_1',
      stageName: 'Browser',
      pub: 'pub_browser',
      epub: 'epub_browser',
      profile: [],
      knownPeople: [],
    });
    expect(hubRelayClient.getPublicUser).toHaveBeenCalledWith('browser_1');
  });

  describe('blocks on a phone node (phone-path 04, 2026-10-14)', () => {
    const build = (hub: Partial<EmbeddedHubRelayClientLike>, local = { blocked: false, blockedBy: false }) => {
      const app = express();
      app.use(express.json());
      const userService = {
        blockUser: jest.fn().mockResolvedValue({ changed: true }),
        unblockUser: jest.fn().mockResolvedValue({ changed: true }),
        getBlockStatus: jest.fn().mockResolvedValue({ ...local, eitherBlocked: local.blocked || local.blockedBy }),
      };
      const hubRelayClient = buildHubRelayClient(hub);
      const hubOutbox = new HubOutbox(hubRelayClient);
      registerUserRoutes(app, { userService: userService as any, hubRelayClient, hubOutbox });
      return { app, hubRelayClient, hubOutbox };
    };

    it('forwards a block and an unblock to the hub', async () => {
      const setBlock = jest.fn().mockResolvedValue(undefined);
      const { app } = build({ setBlock });
      await request(app).post('/api/users/bob/blocks').send({ targetId: 'alice' }).expect(200);
      await request(app).delete('/api/users/bob/blocks/alice').expect(200);
      expect(setBlock).toHaveBeenNthCalledWith(1, 'bob', 'alice', true);
      expect(setBlock).toHaveBeenNthCalledWith(2, 'bob', 'alice', false);
    });

    it('without a network the block waits, and the hub gets it later; its old word about me does not count meanwhile (BUG-15)', async () => {
      let online = false;
      const setBlock = jest.fn(async () => { if (!online) throw new TypeError('fetch failed'); });
      const getBlockStatus = jest.fn().mockResolvedValue({ blocked: true, blockedBy: false });
      const { app, hubOutbox } = build({ setBlock, getBlockStatus });
      await request(app).delete('/api/users/bob/blocks/alice').expect(200);
      expect(hubOutbox.waiting()).toBe(1);
      expect((await request(app).get('/api/users/bob/block-status/alice').expect(200)).body.blocked).toBe(false);
      online = true;
      hubOutbox.hubAnswered();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(setBlock).toHaveBeenLastCalledWith('bob', 'alice', false);
      expect(hubOutbox.waiting()).toBe(0);
      expect((await request(app).get('/api/users/bob/block-status/alice').expect(200)).body.blocked).toBe(true);
    });

    it('reports a block made on another device, which only the hub knows', async () => {
      const getBlockStatus = jest.fn().mockResolvedValue({ blocked: false, blockedBy: true });
      const { app } = build({ getBlockStatus });
      const res = await request(app).get('/api/users/alice/block-status/bob').expect(200);
      expect(res.body).toEqual({ blocked: false, blockedBy: true, eitherBlocked: true });
    });

    it('keeps its own answer when the hub cannot be reached', async () => {
      const getBlockStatus = jest.fn().mockRejectedValue(new Error('offline'));
      const { app } = build({ getBlockStatus }, { blocked: true, blockedBy: false });
      const res = await request(app).get('/api/users/bob/block-status/alice').expect(200);
      expect(res.body).toEqual({ blocked: true, blockedBy: false, eitherBlocked: true });
    });
  });

  it('uses the hub as the Friend-mark authority and mirrors locally on a phone node', async () => {
    const app = express();
    app.use(express.json());
    const mark = { markerUserId: 'alice', targetUserId: 'bob', active: true, proof: { signature: 'signed' } };
    const userService = {
      setFriendMark: jest.fn().mockResolvedValue({ changed: true, friendsCount: 12 }),
    };
    const setFriendMark = jest.fn().mockResolvedValue({ changed: true, friendsCount: 12 });
    registerUserRoutes(app, {
      userService: userService as any,
      hubRelayClient: buildHubRelayClient({ setFriendMark }),
    });

    const response = await request(app).put('/api/users/alice/friend-marks/bob').send(mark).expect(200);
    expect(response.body).toMatchObject({ ok: true, changed: true, friendsCount: 12 });
    expect(userService.setFriendMark).toHaveBeenCalledWith(mark);
    expect(setFriendMark).toHaveBeenCalledWith('alice', 'bob', mark);
  });

  it('does not reject a hub-accepted Friend mark when the phone lacks the target profile', async () => {
    const app = express();
    app.use(express.json());
    const mark = { markerUserId: 'alice', targetUserId: 'bob', active: true, proof: { signature: 'signed' } };
    const userService = {
      setFriendMark: jest.fn().mockRejectedValue(new Error('target not cached locally')),
    };
    const setFriendMark = jest.fn().mockResolvedValue({ changed: true, friendsCount: 4 });
    registerUserRoutes(app, {
      userService: userService as any,
      hubRelayClient: buildHubRelayClient({ setFriendMark }),
    });

    const response = await request(app).put('/api/users/alice/friend-marks/bob').send(mark).expect(200);
    expect(response.body).toMatchObject({ ok: true, changed: true, friendsCount: 4 });
    expect(setFriendMark).toHaveBeenCalledWith('alice', 'bob', mark);
  });

  it('asks the hub for credit and sends ratings there from a phone node', async () => {
    const app = express();
    app.use(express.json());
    const mark = { markerUserId: 'alice', targetUserId: 'bob', about: 'review', value: 5 };
    const setPersonMark = jest.fn().mockResolvedValue({ status: 200, body: { ok: true } });
    const getCredit = jest.fn().mockResolvedValue({ status: 403, body: { blockedBy: true } });
    registerUserRoutes(app, { userService: {} as any, hubRelayClient: buildHubRelayClient({ setPersonMark, getCredit }) });

    await request(app).put('/api/users/alice/person-marks/bob').send(mark).expect(200);
    expect(setPersonMark).toHaveBeenCalledWith('alice', 'bob', mark);
    await request(app).put('/api/users/mallory/person-marks/bob').send(mark).expect(400);
    expect((await request(app).get('/api/users/bob/credit?viewerId=alice').expect(403)).body).toEqual({ blockedBy: true });
  });

  it('counts an unsigned 18+ vote on a test hub only', async () => {
    const vouchAgeVerified = jest.fn().mockResolvedValue(undefined);
    const vote = (flag: string | undefined) => {
      const before = process.env.E2E_GUN_MEMORY_ONLY;
      if (flag === undefined) delete process.env.E2E_GUN_MEMORY_ONLY; else process.env.E2E_GUN_MEMORY_ONLY = flag;
      const app = express();
      registerUserRoutes(app, { userService: { vouchAgeVerified } as any });
      if (before === undefined) delete process.env.E2E_GUN_MEMORY_ONLY; else process.env.E2E_GUN_MEMORY_ONLY = before;
      return request(app).post('/api/users/bob/age-verify');
    };
    await vote(undefined).expect(404);
    expect(vouchAgeVerified).not.toHaveBeenCalled();
    await vote('1').expect(200);
  });

  it('shows hidden credit to its owner only', async () => {
    const app = express();
    const reputation = { reviewCount: 2, isHidden: true };
    registerUserRoutes(app, { userService: { getUser: jest.fn().mockResolvedValue({ reputation }), isBlocked: jest.fn().mockResolvedValue(false) } as any });
    expect((await request(app).get('/api/users/bob/credit?viewerId=alice').expect(200)).body).toEqual({ isHidden: true });
    expect((await request(app).get('/api/users/bob/credit?viewerId=bob').expect(200)).body).toEqual(reputation);
  });
});
