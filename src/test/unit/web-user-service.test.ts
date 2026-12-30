import { generateKeyPairSync } from 'node:crypto';
import { PeerKeyBook } from '../../core/peer-key-book';
import { isKeyedUserId, userIdForKeys } from '../../shared/user-key-id';
import { WebUserService } from '../../web/services/web-user-service';
import type { GunPair } from '../../web/services/gun-bridge';
import type { User } from '../../shared/types';
import { getDefaultTalkIntakeFilters } from '../../shared/talk-intake-filters';
import { publicLocationFor } from '../../shared/public-location';
import { ownWordTime, readOwnWord } from '../../shared/own-word';

// A real signing key: what the app says about its user goes out signed.
const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
const pair: GunPair = {
  pub: `${jwk.x}.${jwk.y}`,
  priv: jwk.d!,
  epub: 'epub-key',
  epriv: 'epriv-key',
};

/** The record in a request to the hub: signed, or plain from an app that has no keys. */
const recordIn = (init?: RequestInit): any => {
  const body = JSON.parse(String(init?.body ?? '{}'));
  return body.signed ? JSON.parse(JSON.parse(body.signed).content) : body;
};

describe('WebUserService', () => {
  it('persists each answer with its explicitly selected reuse mode', async () => {
    const service = new WebUserService({} as any);
    const persist = jest.spyOn(service, 'persistQuestionAnswer').mockResolvedValue();
    await service.syncQuestionAnswersFromTalkCompletion(
      { questions: [{ id: 'q1', text: 'Coffee?' }, { id: 'q2', text: 'Tea?' }, { id: 'q3', text: 'Water?' }] },
      [
        { questionId: 'q1', answerId: 'a', answerText: 'Yes', mode: 'manual' },
        { questionId: 'q2', answerId: 'b', answerText: 'Yes', mode: 'whenever' },
        { questionId: 'q3', answerId: 'c', answerText: 'Yes' },
      ],
      { 'coffee?': { mode: 'auto' }, 'water?': { mode: 'manual' } }, pair,
    );
    expect(persist.mock.calls.map((call) => call[1].isAuto)).toEqual([false, true, false]);
  });
  it('reads handshake pins privately without hydrating the public profile, and sees changed pins', async () => {
    const gunService = {
      getPrivate: jest.fn().mockResolvedValue({ knownPeople: [{ userId: 'peer', identityPub: 'first-key' }] }),
      get: jest.fn(() => new Promise(() => {})),
    };
    const service = new WebUserService(gunService as any);
    await expect(service.getPinnedIdentityPub('peer')).resolves.toBe('first-key');
    gunService.getPrivate.mockResolvedValue({ knownPeople: [{ userId: 'peer', identityPub: 'new-key' }] });
    await expect(service.getPinnedIdentityPub('peer')).resolves.toBe('new-key');
    await expect(service.getPinnedIdentityPub('stranger')).resolves.toBeUndefined();
    expect(gunService.get).not.toHaveBeenCalled();
    expect(gunService.getPrivate).toHaveBeenCalledWith('profile');
    gunService.getPrivate.mockRejectedValue(new Error('private store unavailable'));
    await expect(service.getPinnedIdentityPub('peer')).rejects.toThrow('private store unavailable');
  });

  it('leaves my lists out when neither the profile nor the private data answers, never a storage reference', async () => {
    const link = (list: string) => ({ '#': `users/user-1/${list}` });
    const gunService = {
      get: jest.fn(async (path: string) => (path === 'users/user-1'
        ? { stageName: 'Ann', pub: pair.pub, languages: link('languages'), profile: link('profile'), interests: link('interests') } : null)),
      getStoredPair: () => pair,
      getPrivate: jest.fn().mockRejectedValue(new Error('Device core bridge is closed')),
    };
    const user = await new WebUserService(gunService as any).getUser('user-1');
    expect(user.stageName).toBe('Ann');
    for (const list of ['languages', 'profile', 'interests'] as const) expect(user[list]).toBeUndefined();
  });

  it('publishes only the public square and leaves room selection to the Nearby service', async () => {
    const gunService = { put: jest.fn().mockResolvedValue(undefined) };
    const service = new WebUserService(gunService as any);

    await service.updateUserLocation('user-1', publicLocationFor({
      latitude: 32.7157, longitude: -117.1611, accuracy: 10,
    }, 'neighborhood'));

    expect(gunService.put).toHaveBeenCalledTimes(1);
    expect(gunService.put).not.toHaveBeenCalledWith(
      'user-public-profile/user-1/chatroomAffinity',
      expect.anything(),
    );
    const publicLocation = gunService.put.mock.calls[0][1];
    expect(publicLocation).toEqual({ region: expect.stringMatching(/^cell_32\.\d+_-117\.\d+_1000$/), chatrooms: [] });
    expect(JSON.stringify(publicLocation)).not.toContain('latitude');
    expect(JSON.stringify(publicLocation)).not.toContain('longitude');
  });

  it('a new user\'s ID is made from their keys; without keys, or with an ID, it is not', async () => {
    const gunService = { put: jest.fn().mockResolvedValue(undefined), putPrivate: jest.fn().mockResolvedValue(undefined), getStoredPair: jest.fn(() => pair) };
    const service = new WebUserService(gunService as any);
    expect((await service.createUser({ pub: pair.pub, epub: pair.epub })).id).toBe(userIdForKeys(pair));
    expect((await service.createUser({ id: 'kept', pub: pair.pub, epub: pair.epub })).id).toBe('kept');
    expect(isKeyedUserId((await service.createUser({})).id)).toBe(false);
  });

  it('a record with other keys than the known ones is read without them, so my own contacts are still found', async () => {
    const gunService = {
      get: jest.fn(async (path: string) => (path === 'users/me' ? { stageName: 'Ann', pub: 'other.pub', epub: 'other.epub' } : null)),
      getStoredPair: () => pair,
      getPrivate: jest.fn().mockResolvedValue({ knownPeople: [{ userId: 'friend-1', labels: ['friend'] }] }),
      peerKeys: new PeerKeyBook({ pinned: (id) => (id === 'me' ? pair : undefined) }),
    };
    const me = await new WebUserService(gunService as any).getUser('me');
    expect([me.stageName, me.pub, me.epub]).toEqual(['Ann', pair.pub, pair.epub]);
    expect(me.knownPeople?.map((person) => person.userId)).toEqual(['friend-1']);
  });

  it('creates a public user record and stores owner-only fields privately', async () => {
    const gunService = {
      put: jest.fn().mockResolvedValue(undefined),
      putPrivate: jest.fn().mockResolvedValue(undefined),
      getStoredPair: jest.fn(() => pair),
    };

    const service = new WebUserService(gunService as any);
    const user = await service.createUser({
      stageName: 'Alice',
      headshot: 'data:image/png;base64,abc',
      profile: [
        {
          id: 'qa1',
          question: 'Coffee?',
          answer: 'Yes',
          isAuto: false,
          answeredAt: new Date('2026-04-21T10:00:00.000Z'),
        },
      ],
      languages: ['en', 'fr'],
      interests: [{ id: 'coffee', name: 'Coffee', category: 'other', popularity: 1 }],
      knownPeople: [
        {
          userId: 'friend-1',
          labels: ['friend'],
          addedAt: new Date('2026-04-21T11:00:00.000Z'),
        },
      ],
      location: {
        region: 'region_40.71_-74.01',
        chatrooms: [],
        trueLocation: { latitude: 40.7128, longitude: -74.006, accuracy: 10 },
      } as any,
      pub: pair.pub,
      epub: pair.epub,
    });

    // users, user-public-profile, user-talk-filters, user-tags, tag-index/<tag>
    expect(gunService.put).toHaveBeenCalledTimes(5);
    const publicRecord = gunService.put.mock.calls[0][1] as User;
    expect(publicRecord.stageName).toBe('Alice');
    expect(publicRecord.pub).toBe(pair.pub);
    expect(publicRecord.epub).toBe(pair.epub);
    expect(publicRecord.profile).toEqual(user.profile);
    expect(publicRecord.languages).toEqual(['en', 'fr']);
    expect(publicRecord.interests).toEqual([{ id: 'coffee', name: 'Coffee', category: 'other', popularity: 1 }]);
    expect(publicRecord.knownPeople).toEqual([]);
    expect(publicRecord.location).toEqual({ region: 'region_40.71_-74.01', chatrooms: [] });
    expect(JSON.stringify(publicRecord.location)).not.toContain('trueLocation');
    expect(publicRecord.headshot).toBe('data:image/png;base64,abc');
    const createdUserId = publicRecord.id;
    expect(gunService.put).toHaveBeenCalledWith(
      `user-public-profile/${createdUserId}`,
      expect.objectContaining({
        headshot: 'data:image/png;base64,abc',
        languagesJson: JSON.stringify(['en', 'fr']),
        profileJson: JSON.stringify(user.profile),
      }),
    );
    expect(gunService.put).toHaveBeenCalledWith(
      `user-talk-filters/${createdUserId}`,
      expect.objectContaining({
        filtersJson: JSON.stringify({
          ...getDefaultTalkIntakeFilters(['en', 'fr']),
          contactsOnlyTalks: undefined,
        }),
      }),
    );
    expect(gunService.put).toHaveBeenCalledWith(
      `user-tags/${createdUserId}`,
      expect.objectContaining({
        version: 1,
        hash: expect.any(String),
        tags: { Coffee: 1 },
      }),
    );
    // Inverted index (spec §22.4.1): the new user is registered under each tag.
    expect(gunService.put).toHaveBeenCalledWith(
      `tag-index/Coffee`,
      { [createdUserId]: true },
    );

    expect(gunService.putPrivate).toHaveBeenCalledWith(
      'profile',
      expect.objectContaining({
        headshot: 'data:image/png;base64,abc',
        profile: user.profile,
        languages: ['en', 'fr'],
        knownPeople: user.knownPeople,
        blockedUserIds: [],
      }),
    );
  });

  it('merges private user data back into the current user record', async () => {
    const publicUser: User = {
      id: 'user-1',
      stageName: 'Alice',
      profile: [],
      reputation: {
        questionsAnswered: 0,
        talksSent: 0,
        matchesFound: 0,
        friendsCount: 0,
        mutualFriendsCount: 0,
        likedCount: 0,
        dislikedCount: 0,
        starRating: 3,
        reviewCount: 0,
        ageVerified: false,
        ageVerificationVotes: 0,
        blockCount: 0,
        isHidden: false,
      },
      location: { region: 'region-1', chatrooms: [] },
      languages: ['en'],
      interests: [],
      createdAt: new Date('2026-04-21T10:00:00.000Z'),
      lastActive: new Date('2026-04-21T10:00:00.000Z'),
      knownPeople: [],
      pub: pair.pub,
      epub: pair.epub,
    };
    const gunService = {
      get: jest.fn(async (path: string) => path === 'user-public-profile/user-1' ? null : publicUser),
      getPrivate: jest.fn().mockResolvedValue({
        headshot: 'data:image/png;base64,private',
        profile: [
          {
            id: 'qa1',
            question: 'Coffee?',
            answer: 'Yes',
            isAuto: false,
            answeredAt: new Date('2026-04-21T12:00:00.000Z'),
          },
        ],
        languages: ['en', 'fr'],
        interests: [{ id: 'coffee', name: 'Coffee', category: 'other', popularity: 1 }],
        knownPeople: [
          {
            userId: 'friend-1',
            label: 'friend',
            addedAt: new Date('2026-04-21T11:00:00.000Z'),
          },
        ],
        blockedUserIds: ['blocked-1'],
        receivedBlockSignals: { 'target-1': ['sig-a', 'sig-b'] },
        sharedBlockSignals: { 'target-2': { groupId: 'coworker', signalId: 'sig-c', sharedAt: '2026-04-21T12:00:00.000Z' } },
        talkFilters: {
          allowedLanguages: ['en', 'zh'],
          requireGoodGrammar: true,
          blockDirtyWords: true,
          allowedTalkTypes: ['tag', 'flow'],
        },
      }),
      getStoredPair: jest.fn(() => pair),
    };

    const service = new WebUserService(gunService as any);
    const user = await service.getUser('user-1');

    expect(gunService.getPrivate).toHaveBeenCalledWith('profile');
    expect(user.headshot).toBe('data:image/png;base64,private');
    expect(user.languages).toEqual(['en', 'fr']);
    expect(user.profile).toHaveLength(1);
    expect(user.knownPeople).toHaveLength(1);
    // Backward-compat: a legacy single-`label` record (predating multi-group support)
    // normalizes to `labels` on read so it isn't silently dropped from its group.
    expect(user.knownPeople?.[0].labels).toEqual(['friend']);
    expect(user.blockedUserIds).toEqual(['blocked-1']);
    // Regression coverage: these two were added to buildPrivateUserData (the write side) but
    // initially missed here in mergePrivateUserData (the read side) — getUser() silently
    // dropped them on every fresh read despite the private blob genuinely containing them.
    expect(user.receivedBlockSignals).toEqual({ 'target-1': ['sig-a', 'sig-b'] });
    expect(user.sharedBlockSignals).toEqual({ 'target-2': { groupId: 'coworker', signalId: 'sig-c', sharedAt: '2026-04-21T12:00:00.000Z' } });
    expect(user.talkFilters?.allowedLanguages).toEqual(['en', 'zh']);
  });

  it('returns a partial local record with its id set and without Gun metadata', async () => {
    // Offline the local graph can hold a users/<id> node that never synced id/stageName; the
    // app crashed at boot after caching one (C10 tablet). getUser must at least carry the id.
    const partial = { _: { '#': 'users/user-1', '>': { languages: 1 } }, languages: ['en'], profile: [] };
    const gunService = {
      get: jest.fn(async (path: string) => (path === 'users/user-1' ? partial : undefined)),
      getPrivate: jest.fn().mockResolvedValue(undefined),
      getStoredPair: jest.fn(() => pair),
    };

    const user = await new WebUserService(gunService as any).getUser('user-1');

    expect(user.id).toBe('user-1');
    expect((user as unknown as { _?: unknown })._).toBeUndefined();
    expect(user.stageName).toBeUndefined();
  });

  it('loads the public profile headshot marker over stale graph and private values', async () => {
    const publicUser = {
      id: 'user-1',
      stageName: 'Alice',
      headshot: '🙂',
      profile: [],
      languages: ['en'],
      interests: [],
      knownPeople: [],
      pub: pair.pub,
      reputation: {} as User['reputation'],
      location: { region: '', chatrooms: [] },
      createdAt: new Date(),
      lastActive: new Date(),
    } as User;
    const gunService = {
      get: jest.fn(async (path: string) => path === 'user-public-profile/user-1'
        ? { headshot: 'data:image/png;base64,new', languagesJson: '["en"]', profileJson: '[]', interestsJson: '[]' }
        : publicUser),
      getPrivate: jest.fn().mockResolvedValue({ ...publicUser, headshot: 'data:image/png;base64,stale' }),
      getStoredPair: jest.fn(() => pair),
    };

    const user = await new WebUserService(gunService as any).getUser('user-1');

    expect(user.headshot).toBe('data:image/png;base64,new');
  });

  it('keeps a cleared public profile headshot removed after reload', async () => {
    const publicUser = {
      id: 'user-1',
      stageName: 'Alice',
      headshot: 'data:image/png;base64,old',
      profile: [],
      languages: ['en'],
      interests: [],
      knownPeople: [],
      pub: pair.pub,
      reputation: {} as User['reputation'],
      location: { region: '', chatrooms: [] },
      createdAt: new Date(),
      lastActive: new Date(),
    } as User;
    const gunService = {
      get: jest.fn(async (path: string) => path === 'user-public-profile/user-1'
        ? { headshot: '', languagesJson: '["en"]', profileJson: '[]', interestsJson: '[]' }
        : publicUser),
      getPrivate: jest.fn().mockResolvedValue({ ...publicUser, headshot: 'data:image/png;base64,old' }),
      getStoredPair: jest.fn(() => pair),
    };

    const user = await new WebUserService(gunService as any).getUser('user-1');

    expect(user.headshot).toBeUndefined();
  });

  it('publishes identity keys without rewriting private user fields', async () => {
    const gunService = {
      put: jest.fn().mockResolvedValue(undefined),
    };

    const service = new WebUserService(gunService as any);
    await service.publishIdentityKeys('user-1', pair);

    expect(gunService.put).toHaveBeenCalledWith('users/user-1', {
      pub: pair.pub,
      epub: pair.epub,
    });
  });

  it('updates profile foundation fields in both public and private storage', async () => {
    const currentUser: User = {
      id: 'user-1',
      stageName: 'Alice',
      headshot: '🙂',
      profile: [],
      reputation: {
        questionsAnswered: 0,
        talksSent: 0,
        matchesFound: 0,
        friendsCount: 0,
        mutualFriendsCount: 0,
        likedCount: 0,
        dislikedCount: 0,
        starRating: 3,
        reviewCount: 0,
        ageVerified: false,
        ageVerificationVotes: 0,
        blockCount: 0,
        isHidden: false,
      },
      location: { region: 'region-1', chatrooms: [] },
      languages: ['en'],
      interests: [],
      createdAt: new Date('2026-04-21T10:00:00.000Z'),
      lastActive: new Date('2026-04-21T10:00:00.000Z'),
      knownPeople: [],
      pub: pair.pub,
      epub: pair.epub,
    };
    const gunService = {
      get: jest.fn().mockResolvedValue(currentUser),
      getPrivate: jest.fn().mockResolvedValue(null),
      put: jest.fn().mockResolvedValue(undefined),
      putPrivate: jest.fn().mockResolvedValue(undefined),
      getStoredPair: jest.fn(() => pair),
    };

    const service = new WebUserService(gunService as any);
    const updated = await service.updateProfileFoundation('user-1', {
      headshot: '😎',
      languages: ['en', 'zh'],
      profile: [
        {
          id: 'profile_1',
          question: 'Favorite drink',
          answer: 'Coffee',
          isAuto: false,
          answeredAt: new Date('2026-04-21T10:00:00.000Z'),
        },
      ],
      interests: [{ id: 'int_tennis', name: 'Tennis', category: 'other', popularity: 1 }],
    });

    expect(updated.headshot).toBe('😎');
    expect(updated.languages).toEqual(['en', 'zh']);
    expect(updated.profile).toHaveLength(1);
    expect(updated.interests).toEqual([{ id: 'int_tennis', name: 'Tennis', category: 'other', popularity: 1 }]);
    expect(gunService.put).toHaveBeenCalledWith(
      'users/user-1',
      expect.objectContaining({
        headshot: '😎',
        languages: ['en', 'zh'],
        profile: updated.profile,
        interests: updated.interests,
      }),
    );
    expect(gunService.put).toHaveBeenCalledWith(
      'user-public-profile/user-1',
      expect.objectContaining({
        headshot: '😎',
        languagesJson: JSON.stringify(['en', 'zh']),
        profileJson: JSON.stringify(updated.profile),
        interestsJson: JSON.stringify(updated.interests),
      }),
    );
    expect(gunService.put).toHaveBeenCalledWith(
      'user-tags/user-1',
      expect.objectContaining({
        version: 1,
        hash: expect.any(String),
        tags: { Tennis: 1 },
      }),
    );
    expect(gunService.putPrivate).toHaveBeenCalledWith(
      'profile',
      expect.objectContaining({
        headshot: '😎',
        languages: ['en', 'zh'],
        profile: updated.profile,
        interests: updated.interests,
      }),
    );
  });

  it('writes clear markers when a public headshot is removed', async () => {
    const currentUser: User = {
      id: 'user-1',
      stageName: 'Alice',
      headshot: 'data:image/png;base64,old',
      profile: [],
      reputation: {
        questionsAnswered: 0, talksSent: 0, matchesFound: 0, friendsCount: 0, mutualFriendsCount: 0,
        likedCount: 0, dislikedCount: 0, starRating: 3, reviewCount: 0, ageVerified: false,
        ageVerificationVotes: 0, blockCount: 0, isHidden: false,
      },
      location: { region: 'region-1', chatrooms: [] },
      languages: ['en'],
      interests: [],
      createdAt: new Date('2026-04-21T10:00:00.000Z'),
      lastActive: new Date('2026-04-21T10:00:00.000Z'),
      knownPeople: [],
      pub: pair.pub,
      epub: pair.epub,
    };
    const gunService = {
      get: jest.fn().mockResolvedValue(currentUser),
      getPrivate: jest.fn().mockResolvedValue(null),
      put: jest.fn().mockResolvedValue(undefined),
      putPrivate: jest.fn().mockResolvedValue(undefined),
      getStoredPair: jest.fn(() => pair),
    };

    const service = new WebUserService(gunService as any);
    const updated = await service.updateProfileFoundation('user-1', {
      languages: ['en'],
      profile: [],
      interests: [],
    });

    expect(updated.headshot).toBeUndefined();
    expect(gunService.put).toHaveBeenCalledWith('users/user-1', expect.objectContaining({ headshot: '' }));
    expect(gunService.put).toHaveBeenCalledWith('user-public-profile/user-1', expect.objectContaining({ headshot: '' }));
    expect(gunService.putPrivate).toHaveBeenCalledWith('profile', expect.objectContaining({ headshot: '' }));
  });

  it('keeps a filter change and a contact that are saved at the same moment as the profile', async () => {
    const pair = { pub: 'pub-1', priv: 'priv-1', epub: 'epub-1', epriv: 'epriv-1' };
    const onScreen = { id: 'user-1', stageName: 'Alice', pub: 'pub-1', epub: 'epub-1', profile: [], languages: ['en'], interests: [], knownPeople: [], location: { region: '', chatrooms: [] }, createdAt: new Date(), lastActive: new Date() } as unknown as User;
    let stored: any = { languages: ['en'], profile: [], interests: [], knownPeople: [], talkFilters: { allowedLanguages: ['en'] } };
    const later = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 1));
    const gunService = {
      get: jest.fn().mockResolvedValue(onScreen),
      getPrivate: jest.fn(() => later(stored)),
      put: jest.fn(() => later(undefined)),
      putPrivate: jest.fn(async (_key: string, value: unknown) => { await later(undefined); stored = JSON.parse(JSON.stringify(value)); }),
      getStoredPair: jest.fn(() => pair),
    };
    const service = new WebUserService(gunService as any);
    service.setCurrentUserProvider(() => onScreen);
    const change = (languages: string[]) => service.updateProfileFoundation('user-1', { languages, profile: [], interests: [] }, onScreen);
    await Promise.all([
      service.addKnownPerson('user-1', 'bob', ['friend']),
      change(['en', 'zh']),
      service.updateTalkFilters('user-1', { ...getDefaultTalkIntakeFilters(['zh']) }),
      change(['zh', 'en']),
    ]);
    expect(stored.languages).toEqual(['zh', 'en']);
    expect(stored.talkFilters.allowedLanguages).toEqual(['zh']);
    expect(stored.knownPeople.map((person: any) => person.userId)).toEqual(['bob']);
  });

  it('updates talk filters in both public mirror and private storage', async () => {
    const currentUser: User = {
      id: 'user-1',
      stageName: 'Alice',
      profile: [],
      reputation: {
        questionsAnswered: 0,
        talksSent: 0,
        matchesFound: 0,
        friendsCount: 0,
        mutualFriendsCount: 0,
        likedCount: 0,
        dislikedCount: 0,
        starRating: 3,
        reviewCount: 0,
        ageVerified: false,
        ageVerificationVotes: 0,
        blockCount: 0,
        isHidden: false,
      },
      location: { region: 'region-1', chatrooms: [] },
      languages: ['en'],
      interests: [],
      createdAt: new Date('2026-04-21T10:00:00.000Z'),
      lastActive: new Date('2026-04-21T10:00:00.000Z'),
      knownPeople: [],
      pub: pair.pub,
      epub: pair.epub,
      talkFilters: {
        allowedLanguages: ['en'],
        requireGoodGrammar: false,
        blockDirtyWords: false,
        allowedTalkTypes: ['flow', 'survey', 'tag', 'route'],
      },
    };
    const gunService = {
      get: jest.fn().mockResolvedValue(currentUser),
      getPrivate: jest.fn().mockResolvedValue(null),
      put: jest.fn().mockResolvedValue(undefined),
      putPrivate: jest.fn().mockResolvedValue(undefined),
      getStoredPair: jest.fn(() => pair),
    };
    const service = new WebUserService(gunService as any);

    await service.updateTalkFilters('user-1', {
      contactsOnlyTalks: true,
      allowedLanguages: ['zh'],
      requireGoodGrammar: true,
      blockDirtyWords: true,
      allowedTalkTypes: ['tag'],
      residentsOnlyTalks: true,
    });

    expect(gunService.put).toHaveBeenCalledWith(
      'user-talk-filters/user-1',
      expect.objectContaining({
        filtersJson: JSON.stringify({
          allowedLanguages: ['zh'],
          requireGoodGrammar: true,
          blockDirtyWords: true,
          allowedTalkTypes: ['tag'],
        }),
      }),
    );
    expect(gunService.putPrivate).toHaveBeenCalledWith(
      'profile',
      expect.objectContaining({
        talkFilters: expect.objectContaining({
          contactsOnlyTalks: true,
          allowedLanguages: ['zh'],
          requireGoodGrammar: true,
          blockDirtyWords: true,
          allowedTalkTypes: ['tag'],
          residentsOnlyTalks: true,
        }),
      }),
    );
  });

  // Five-phone starter tags (2026-11-21): a rename reached Gun but not the API, or a slow first
  // sync landed after it, so other phones' Contacts flipped between the new and generated names.
  it('a rename updates the API record too, after any sync still in flight', async () => {
    const realFetch = global.fetch;
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    const previousWindow = g.window;
    g.window = { location: { protocol: 'http:', hostname: '127.0.0.1', port: '3001' } };
    const posted: string[] = [];
    let releaseFirst: () => void = () => {};
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      posted.push(recordIn(init).stageName);
      // The first sync (the generated name) is slow; later ones answer at once.
      if (posted.length === 1) return new Promise((resolve) => { releaseFirst = () => resolve({ ok: true } as Response); });
      return Promise.resolve({ ok: true } as Response);
    }) as unknown as typeof fetch;
    try {
      const user = { id: 'user-1', stageName: 'Userabc', knownPeople: [], pub: pair.pub, epub: pair.epub };
      const gunService = { put: jest.fn().mockResolvedValue(undefined), getStoredPair: jest.fn(() => pair) };
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const service = new WebUserService(gunService as any);
      let current: any = user;
      service.setCurrentUserProvider(() => current);
      (service as any).syncPublicUserToApiBestEffort(user);
      while (!posted.length) await new Promise((resolve) => setTimeout(resolve, 1)); // on its way before the rename
      current = { ...user, stageName: 'Ben Starter' };
      await service.updateStageName('user-1', 'Ben Starter');
      expect(posted).toEqual(['Userabc']); // the rename waits for the sync in flight
      releaseFirst();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(posted).toEqual(['Userabc', 'Ben Starter']);
    } finally {
      global.fetch = realFetch;
      if (hadWindow) g.window = previousWindow;
      else delete g.window;
    }
  });

  // BUG-36: the hub's copy of an account kept the 1 km square of its first start, whatever size was chosen since.
  it('every copy of my record carries the square published last, never an older or finer one', async () => {
    const realFetch = global.fetch;
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    const previousWindow = g.window;
    g.window = { location: { protocol: 'http:', hostname: '127.0.0.1', port: '3001' } };
    const posted: string[] = [];
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      posted.push(recordIn(init).location.region);
      return Promise.resolve({ ok: true } as Response);
    }) as unknown as typeof fetch;
    try {
      const service = new WebUserService({ put: jest.fn().mockResolvedValue(undefined) } as any);
      const user = { id: 'user-1', stageName: 'Userabc', knownPeople: [], location: { region: 'region_32.71_-117.17', chatrooms: [] } } as any;
      service.setCurrentUserProvider(() => user);
      const here = { latitude: 32.7157, longitude: -117.1611, accuracy: 10 };
      const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
      await service.syncPublicUserForRelay(user);
      expect(posted).toEqual(['']);
      // The start does both at once: one record, with the square.
      const wide = publicLocationFor(here, 'regional');
      void service.updateUserLocation('user-1', wide);
      await service.syncPublicUserForRelay(user);
      expect(posted.slice(1)).toEqual([expect.stringMatching(/^cell_.*_50000$/)]);
      // The same square again needs no request; hidden at a quiet place it is taken back.
      await service.updateUserLocation('user-1', wide);
      await service.updateUserLocation('user-1', null);
      await settled();
      expect(posted.slice(2)).toEqual(['']);
    } finally {
      global.fetch = realFetch;
      if (hadWindow) g.window = previousWindow;
      else delete g.window;
    }
  });

  // 2026-12-03: the API update waited for the Gun write's ~1 s acknowledgement, and was skipped
  // when the in-memory user had no keys on it; the hub had a new name only 2.2 s after a rename.
  it('a rename is sent to the API beside the Gun write, with the stored keys', async () => {
    const realFetch = global.fetch;
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    const previousWindow = g.window;
    g.window = { location: { protocol: 'http:', hostname: '127.0.0.1', port: '3001' } };
    const posted: Array<{ stageName: string; pub?: string }> = [];
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      posted.push(recordIn(init));
      return Promise.resolve({ ok: true } as Response);
    }) as unknown as typeof fetch;
    try {
      const gunWrites: Array<() => void> = [];
      const ackGunWrite = () => gunWrites.forEach((ack) => ack());
      const gunService = {
        put: jest.fn(() => new Promise<void>((resolve) => { gunWrites.push(resolve); })),
        getStoredPair: jest.fn(() => pair),
      };
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const service = new WebUserService(gunService as any);
      service.setCurrentUserProvider(() => ({ id: 'user-1', stageName: 'Userabc', knownPeople: [] }) as any);
      const renaming = service.updateStageName('user-1', 'Ben Starter');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(posted.map((body) => [body.stageName, body.pub])).toEqual([['Ben Starter', pair.pub]]);
      ackGunWrite();
      await renaming;
    } finally {
      global.fetch = realFetch;
      if (hadWindow) g.window = previousWindow;
      else delete g.window;
    }
  });

  describe('what I say about myself goes out signed (own-word.ts)', () => {
    const me = () => ({
      id: 'user-1', stageName: 'Alice', knownPeople: [], profile: [], languages: ['en'], interests: [], headshot: 'old.png',
      reputation: { blockCount: 0, isHidden: false },
    }) as any;
    let realFetch: typeof fetch;
    let previousWindow: unknown;
    let sent: Array<{ url: string; method?: string | undefined; body: any }>;
    let answers: Array<{ ok: boolean; body: unknown }>;
    const settled = () => new Promise((resolve) => setTimeout(resolve, 30));
    beforeEach(() => {
      realFetch = global.fetch;
      previousWindow = (globalThis as any).window;
      (globalThis as any).window = { location: { protocol: 'http:', hostname: '127.0.0.1', port: '3001' } };
      sent = [];
      answers = [];
      global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
        if (init?.method) sent.push({ url: String(url), method: init.method, body: JSON.parse(String(init.body ?? '{}')) });
        const answer = answers.shift() ?? { ok: true, body: {} };
        return { ok: answer.ok, status: answer.ok ? 200 : 409, json: async () => answer.body } as Response;
      }) as unknown as typeof fetch;
    });
    afterEach(() => {
      global.fetch = realFetch;
      if (previousWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = previousWindow;
    });
    const serviceFor = (user: any, options: { node?: boolean } = {}) => {
      const gunService = {
        put: jest.fn().mockResolvedValue(undefined), putPrivate: jest.fn().mockResolvedValue(undefined), get: jest.fn().mockResolvedValue(null),
        getPrivate: jest.fn().mockResolvedValue(null), getStoredPair: (): typeof pair | null => pair, isNativeNode: () => Boolean(options.node),
      };
      const service = new WebUserService(gunService as any);
      service.setCurrentUserProvider(() => user);
      return { service, gunService };
    };

    it('the record, whole, and a copy of it for the shared graph; a phone leaves that to its node', async () => {
      for (const node of [false, true]) {
        sent.length = 0;
        const mine = { ...me(), pub: pair.pub, epub: pair.epub };
        const { service, gunService } = serviceFor(mine, { node });
        await service.syncPublicUserForRelay(mine);
        expect(sent).toHaveLength(1);
        // Beside it in plain, for a hub that does not know signed records yet.
        expect(sent[0]!.body).toMatchObject({ id: 'user-1', stageName: 'Alice', pub: pair.pub, epub: pair.epub });
        const said = await readOwnWord<any>('record', 'user-1', sent[0]!.body.signed);
        expect(said).toMatchObject({ content: { stageName: 'Alice', headshot: 'old.png' }, keys: { pub: pair.pub, epub: pair.epub } });
        const copies = gunService.put.mock.calls.filter(([, value]) => value.signed);
        expect(copies).toEqual(node ? [] : [['users/user-1', { signed: sent[0]!.body.signed }]]);
      }
    });

    it('never somebody else\'s record with my keys', async () => {
      const { service } = serviceFor(me());
      await service.syncPublicUserForRelay({ ...me(), id: 'user-2', stageName: 'Bob' });
      await service.syncPublicUserForRelay({ ...me(), pub: 'other.pub' });
      expect(sent.map(({ body }) => body.signed)).toEqual([undefined, undefined]);
    });

    it('signs again with a later time when the hub has a word from "later" (my clock was ahead once)', async () => {
      const newest = Date.now() + 3_600_000;
      answers = [{ ok: false, body: { error: 'newer', newest } }];
      const { service } = serviceFor(me());
      await service.syncPublicUserForRelay(me());
      expect(sent).toHaveLength(2);
      expect(ownWordTime(sent[1]!.body.signed)).toBe(newest + 1);
    });

    it('a new profile and a removed picture are in it, with the name I have by now', async () => {
      const { service } = serviceFor({ ...me(), stageName: 'Alice Newname' });
      const profile = [{ id: 'q', question: 'Tea?', answer: 'Yes', isAuto: false, answeredAt: new Date(), visibility: 'public' }] as any;
      await service.updateProfileFoundation('user-1', { languages: ['fr'], profile, interests: [] }, me());
      await settled();
      expect(sent).toHaveLength(1);
      expect(recordIn({ body: JSON.stringify(sent[0]!.body) })).toMatchObject({
        stageName: 'Alice Newname', languages: ['fr'], headshot: '', profile: [{ answer: 'Yes' }],
      });
    });

    it('"hide my credit" reaches the hub', async () => {
      const { service } = serviceFor(me());
      await service.updateReputationVisibility('user-1', true);
      await settled();
      expect(sent.map(({ body }) => recordIn({ body: JSON.stringify(body) }).reputation.isHidden)).toEqual([true]);
    });

    it('a block and an unblock say about whom', async () => {
      const { service } = serviceFor({ ...me(), pub: pair.pub });
      await service.blockUser('user-1', 'user-2');
      await settled();
      await service.unblockUser('user-1', 'user-2');
      await settled();
      const words = sent.filter(({ url }) => url.includes('/blocks'));
      expect(words.map(({ method }) => method)).toEqual(['POST', 'DELETE']);
      expect(await Promise.all(words.map(async ({ body }) => (await readOwnWord('block', 'user-1', body.signed))?.content)))
        .toEqual([{ about: 'user-2', blocked: true }, { about: 'user-2', blocked: false }]);
    });

    it('a block never goes out unsigned: it waits until my keys are there', async () => {
      const { service, gunService } = serviceFor({ ...me(), pub: pair.pub });
      gunService.getStoredPair = () => null;
      await service.blockUser('user-1', 'user-2');
      await settled();
      expect(sent.filter(({ url }) => url.includes('/blocks'))).toEqual([]);
      gunService.getStoredPair = () => pair;
      service.resumeHubBlocks();
      await settled();
      expect(sent.filter(({ url }) => url.includes('/blocks')).map(({ body }) => Boolean(body.signed))).toEqual([true]);
    });

    it('an unblock counts although my clock was ahead when I blocked', async () => {
      const newest = Date.now() + 3_600_000;
      answers = [{ ok: false, body: { error: 'newer', newest } }];
      const { service } = serviceFor({ ...me(), pub: pair.pub });
      await service.unblockUser('user-1', 'user-2');
      await settled();
      expect(sent.filter(({ url }) => url.includes('/blocks')).map(({ body }) => ownWordTime(body.signed)! > newest)).toEqual([false, true]);
    });
  });

  // F5 (docs/testing/gui-responsiveness-audit.md): a block must hold on this device even when the
  // hub never answers; the hub is told in the background.
  it('saves a block to private data without waiting for a hung hub', async () => {
    const realFetch = global.fetch;
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    const previousWindow = g.window;
    g.window = { location: { protocol: 'http:', hostname: '127.0.0.1', port: '3001' } };
    // The block request hangs; every other hub read fails fast (F17 covers a hung read).
    const fetchSpy = jest.fn((url: string) => (String(url).includes('/blocks')
      ? new Promise(() => undefined)
      : Promise.reject(new Error('offline'))));
    global.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const user = { id: 'user-1', stageName: 'Alice', blockedUserIds: [] as string[], knownPeople: [], pub: pair.pub, epub: pair.epub };
      const gunNode = (): Record<string, jest.Mock> => ({
        get: jest.fn(() => gunNode()),
        put: jest.fn((_data: unknown, cb?: (ack: { ok: boolean }) => void) => cb?.({ ok: true })),
        once: jest.fn((cb?: (data: unknown) => void) => cb?.(null)),
        on: jest.fn(),
        off: jest.fn(),
        map: jest.fn(() => gunNode()),
      });
      const gunService = {
        get: jest.fn().mockResolvedValue(user),
        getPrivate: jest.fn().mockResolvedValue(null),
        put: jest.fn().mockResolvedValue(undefined),
        putPrivate: jest.fn().mockResolvedValue(undefined),
        getStoredPair: jest.fn(() => pair),
        getGun: jest.fn(() => gunNode()),
      };
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const service = new WebUserService(gunService as any);
      service.setCurrentUserProvider(() => user as unknown as User);
      await expect(service.blockUser('user-1', 'user-2')).resolves.toEqual(['user-2']);
      await new Promise((resolve) => setTimeout(resolve, 100)); // signed, then sent
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/users/user-1/blocks'),
        expect.objectContaining({ method: 'POST' }),
      );
    } finally {
      global.fetch = realFetch;
      if (hadWindow) g.window = previousWindow;
      else delete g.window;
    }
  });

  // F17: getUser() read the public profile from the hub with no timeout, inside the private-data
  // lock, so one hung request stalled every later private write. Bounded at 3 s now.
  it('getUser settles when every hub request hangs', async () => {
    const realFetch = global.fetch;
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    const previousWindow = g.window;
    g.window = { location: { protocol: 'http:', hostname: '127.0.0.1', port: '3001' } };
    global.fetch = jest.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })) as unknown as typeof fetch;
    try {
      const user = { id: 'user-1', stageName: 'Alice', blockedUserIds: [] as string[], knownPeople: [], pub: pair.pub, epub: pair.epub };
      const gunNode = (): Record<string, jest.Mock> => ({
        get: jest.fn(() => gunNode()),
        put: jest.fn((_data: unknown, cb?: (ack: { ok: boolean }) => void) => cb?.({ ok: true })),
        once: jest.fn((cb?: (data: unknown) => void) => cb?.(null)),
        on: jest.fn(),
        off: jest.fn(),
        map: jest.fn(() => gunNode()),
      });
      const gunService = {
        get: jest.fn().mockResolvedValue(user),
        getPrivate: jest.fn().mockResolvedValue(null),
        put: jest.fn().mockResolvedValue(undefined),
        putPrivate: jest.fn().mockResolvedValue(undefined),
        getStoredPair: jest.fn(() => pair),
        getGun: jest.fn(() => gunNode()),
      };
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const service = new WebUserService(gunService as any);
      const started = Date.now();
      await expect(service.getUser('user-1')).resolves.toMatchObject({ id: 'user-1' });
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      global.fetch = realFetch;
      if (hadWindow) g.window = previousWindow;
      else delete g.window;
    }
  }, 10_000);

  // F5/F17: offline, this device's own public record can be unreadable (the read throws after
  // 8 s) — a block must still be saved, from the app's in-memory user, without that read.
  it('saves a block offline when its own public record cannot be read', async () => {
    const me = { id: 'user-1', stageName: 'Alice', blockedUserIds: ['old'], knownPeople: [], pub: pair.pub, epub: pair.epub } as unknown as User;
    const putPrivate = jest.fn().mockResolvedValue(undefined);
    const gunNode = (): Record<string, jest.Mock> => ({
      get: jest.fn(() => gunNode()),
      put: jest.fn((_data: unknown, cb?: (ack: { ok: boolean }) => void) => cb?.({ ok: true })),
      once: jest.fn((cb?: (data: unknown) => void) => cb?.(null)),
    });
    const gunService = {
      get: jest.fn().mockRejectedValue(new Error('No data found for key: users/user-1')),
      getPrivate: jest.fn().mockResolvedValue({ blockedUserIds: ['old'], knownPeople: [{ userId: 'friend', labels: ['friend'] }] }),
      put: jest.fn().mockResolvedValue(undefined),
      putPrivate,
      getStoredPair: jest.fn(() => pair),
      getGun: jest.fn(() => gunNode()),
    };
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const service = new WebUserService(gunService as any);
    service.setCurrentUserProvider(() => me);
    await expect(service.blockUser('user-1', 'user-2')).resolves.toEqual(['old', 'user-2']);
    expect(gunService.get).not.toHaveBeenCalledWith('users/user-1');
    const saved = putPrivate.mock.calls[0][1];
    expect(saved.blockedUserIds).toEqual(['old', 'user-2']);
    // Private fields the app's copy did not carry are kept, not wiped.
    expect(JSON.stringify(saved.knownPeople)).toContain('friend');
  });

  it('persists block and unblock state in the public mirror and private profile data', async () => {
    const currentUser: User = {
      id: 'user-1',
      stageName: 'Alice',
      profile: [],
      reputation: {
        questionsAnswered: 0,
        talksSent: 0,
        matchesFound: 0,
        friendsCount: 0,
        mutualFriendsCount: 0,
        likedCount: 0,
        dislikedCount: 0,
        starRating: 3,
        reviewCount: 0,
        ageVerified: false,
        ageVerificationVotes: 0,
        blockCount: 0,
        isHidden: false,
      },
      location: { region: 'region-1', chatrooms: [] },
      languages: ['en'],
      interests: [],
      createdAt: new Date('2026-04-21T10:00:00.000Z'),
      lastActive: new Date('2026-04-21T10:00:00.000Z'),
      knownPeople: [],
      blockedUserIds: [],
      pub: pair.pub,
      epub: pair.epub,
    };
    // Mock Gun graph: gun.get(segment).get(segment).put(data, cb) -> cb({ok:true}).
    // Each .get() call returns a NEW chainable node carrying its own path-so-far, so an
    // unrelated .get() probe elsewhere (e.g. readReputationSubNode's feature-detection call)
    // can't pollute the path recorded for a later, different .get() chain's .put().
    const capturedPutPaths: string[][] = [];
    function makeGunNode(pathSoFar: string[]): { get: jest.Mock; put: jest.Mock; once: jest.Mock } {
      const node = {
        get: jest.fn((segment: string) => makeGunNode([...pathSoFar, segment])),
        put: jest.fn((_data: unknown, _cb?: (ack: { ok: boolean }) => void) => {
          capturedPutPaths.push(pathSoFar);
          return _cb && _cb({ ok: true });
        }),
        once: jest.fn((cb?: (data: unknown) => void) => {
          cb && cb(null);
        }),
      };
      return node;
    }
    const mockGun = makeGunNode([]);
    const gunService = {
      get: jest.fn().mockResolvedValue(currentUser),
      getPrivate: jest.fn().mockResolvedValue(null),
      put: jest.fn().mockResolvedValue(undefined),
      putPrivate: jest.fn().mockResolvedValue(undefined),
      getStoredPair: jest.fn(() => pair),
      getGun: jest.fn(() => mockGun),
    };
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const service = new WebUserService(gunService as any);

    const blocked = await service.blockUser('user-1', 'user-2');
    expect(blocked).toEqual(['user-2']);
    // putNested uses getGun() directly, not gunService.put
    // but put() IS used for updating target's reputation blockCount
    const putCalls = (gunService.put as any).mock.calls;
    expect(putCalls.length).toBeGreaterThanOrEqual(1);
    const hasReputationUpdate = putCalls.some(
      (call: [string, any]) => call[0]?.startsWith('users/user-2/reputation')
    );
    expect(hasReputationUpdate).toBe(true);
    // A single non-enumerable block-pairs/<hash> node now holds the whole relationship (see
    // src/shared/block-pair.ts) — one write, not two separate plaintext edges.
    expect(capturedPutPaths).toHaveLength(1);
    expect(capturedPutPaths[0]).toEqual(['block-pairs', expect.any(String)]);

    gunService.get.mockResolvedValue({ ...currentUser, blockedUserIds: ['user-2'] });
    const unblocked = await service.unblockUser('user-1', 'user-2');
    expect(unblocked).toEqual([]);
    // unblock also calls putNested once (null) and put() for reputation
    expect(capturedPutPaths).toHaveLength(2);
    expect(capturedPutPaths[1]).toEqual(capturedPutPaths[0]); // same pair hash, symmetric key
  });
});
