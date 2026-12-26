import SEA from 'gun/sea';
import type { GunService } from '../../server/services/gun-service';
import { UserService } from '../../server/services/user-service';
import { createSignedFriendMark } from '../../shared/friend-mark';
import { createSignedPersonMark } from '../../shared/person-mark';
import type { Reputation } from '../../shared/types';
import { CONFIG } from '../../shared/config';
import { ROOM_CREATE_MIN_FRIEND_MARKS } from '../../shared/room-creation-credit';

class MemoryUserGun {
  private readonly nested: Record<string, any> = {};
  private readonly flat = new Map<string, any>();

  async getOptional(path: string): Promise<any> {
    return this.flat.get(path) ?? null;
  }

  async getPath(path: string[]): Promise<any> {
    return path.reduce<any>((value, segment) => value?.[segment], this.nested);
  }

  async putPath(path: string[], value: any): Promise<void> {
    let target = this.nested;
    for (const segment of path.slice(0, -1)) {
      target[segment] ??= {};
      target = target[segment];
    }
    target[path[path.length - 1]] = value;
  }

  putFast(path: string, value: any): void {
    this.flat.set(path, value);
  }

  getGun(): any {
    const makeRef = (path: string[]): any => ({
      get: (segment: string) => makeRef([...path, segment]),
      put: (value: any) => {
        void this.putPath(path, value);
      },
    });
    return makeRef([]);
  }
}

const reputation = (blockCount = 0): Reputation => ({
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
  blockCount,
  isHidden: false,
});

describe('UserService incoming Friend statistics', () => {
  // The product threshold (12), whatever the environment: test:all exports DISABLE_HMR=true,
  // which lowers CONFIG's default to 0 for the E2E servers.
  const config = CONFIG as { PLACE_CREATE_MIN_FRIEND_MARKS: number };
  const savedMinFriendMarks = config.PLACE_CREATE_MIN_FRIEND_MARKS;
  beforeAll(() => { config.PLACE_CREATE_MIN_FRIEND_MARKS = ROOM_CREATE_MIN_FRIEND_MARKS; });
  afterAll(() => { config.PLACE_CREATE_MIN_FRIEND_MARKS = savedMinFriendMarks; });

  it('checks creation credit without hydrating the full public profile', async () => {
    const gun = new MemoryUserGun();
    const service = new UserService(gun as unknown as GunService);
    const targetPair = await SEA.pair();
    await service.upsertPublicUser({ id: 'target-fast', pub: targetPair.pub, reputation: reputation(1) });
    jest.spyOn(service, 'getUser').mockRejectedValue(new Error('full profile hydration is not needed'));

    await expect(service.getRoomCreationCredit('target-fast', targetPair.pub)).resolves.toMatchObject({
      friendMarks: 0,
      blockCount: 1,
    });
  });

  it('counts each signed marker once, removes an unmark, and unlocks at 12', async () => {
    const gun = new MemoryUserGun();
    const service = new UserService(gun as unknown as GunService);
    const targetPair = await SEA.pair();
    await service.upsertPublicUser({ id: 'target', pub: targetPair.pub, reputation: reputation(2) });

    const markerPairs = await Promise.all(Array.from({ length: 12 }, () => SEA.pair()));
    for (let i = 0; i < markerPairs.length; i += 1) {
      const pair = markerPairs[i];
      const markerUserId = `marker-${i}`;
      await service.upsertPublicUser({ id: markerUserId, pub: pair.pub, reputation: reputation() });
      const mark = await createSignedFriendMark({
        markerUserId,
        targetUserId: 'target',
        targetPub: targetPair.pub,
        active: true,
        pair,
      });
      await service.setFriendMark(mark);
      if (i === 0) await service.setFriendMark(mark); // exact replay is idempotent
    }

    await expect(service.getRoomCreationCredit('target', targetPair.pub)).resolves.toMatchObject({
      friendMarks: 12,
      blockCount: 2,
      eligible: true,
    });

    await service.setFriendMark(await createSignedFriendMark({
      markerUserId: 'marker-0',
      targetUserId: 'target',
      targetPub: targetPair.pub,
      active: false,
      pair: markerPairs[0],
    }));
    await expect(service.getRoomCreationCredit('target', targetPair.pub)).resolves.toMatchObject({
      friendMarks: 11,
      eligible: false,
    });
  });

  it('keeps ratings, vouches, Friend marks and blocks apart, one word for each person', async () => {
    const service = new UserService(new MemoryUserGun() as unknown as GunService);
    const [target, ...others] = await Promise.all(Array.from({ length: 4 }, () => SEA.pair()));
    // The owner hides their credit; what the hub counts must not undo it.
    await service.upsertPublicUser({ id: 'target', pub: target.pub, reputation: { ...reputation(), isHidden: true } });
    await Promise.all(others.map((pair, i) => service.upsertPublicUser({ id: `other-${i}`, pub: pair.pub, reputation: reputation() })));
    const say = (i: number, about: 'review' | 'adult', value: number) => createSignedPersonMark({
      about, value, markerUserId: `other-${i}`, targetUserId: 'target', targetPub: target.pub, pair: others[i],
    }).then((mark) => service.setPersonMark(mark));

    await say(0, 'review', 5);
    await service.setFriendMark(await createSignedFriendMark({
      markerUserId: 'other-0', targetUserId: 'target', targetPub: target.pub, active: true, pair: others[0],
    }));
    await service.blockUser('other-1', 'target');
    // One person may change their mind, and vouch as often as they like: it counts once.
    await say(1, 'review', 5);
    await say(1, 'review', 2);
    for (let i = 0; i < 3; i += 1) await say(0, 'adult', 1);
    const { reputation: credit } = await service.getUser('target', { viewerId: null });
    expect(credit).toMatchObject({
      reviewCount: 2, starRating: 3.5, likedCount: 1, dislikedCount: 1, friendsCount: 1, blockCount: 1,
      ageVerificationVotes: 1, ageVerified: false, isHidden: true,
    });

    await say(1, 'adult', 1);
    await say(2, 'adult', 1);
    expect((await service.getUser('target', { viewerId: null })).reputation).toMatchObject({ ageVerificationVotes: 3, ageVerified: true });
  });

  it('refuses a mark made with another key than the one on record', async () => {
    const service = new UserService(new MemoryUserGun() as unknown as GunService);
    const [target, real, forged] = await Promise.all([SEA.pair(), SEA.pair(), SEA.pair()]);
    await service.upsertPublicUser({ id: 'target', pub: target.pub, reputation: reputation() });
    await service.upsertPublicUser({ id: 'other', pub: real.pub, reputation: reputation() });
    await expect(service.setPersonMark(await createSignedPersonMark({
      about: 'review', value: 1, markerUserId: 'other', targetUserId: 'target', targetPub: target.pub, pair: forged,
    }))).rejects.toThrow('identity binding');
  });
});
