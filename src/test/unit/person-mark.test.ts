import SEA from 'gun/sea';
import { createSignedPersonMark, creditFromPersonMarks, verifySignedPersonMark } from '../../shared/person-mark';

const mark = async (about: 'review' | 'adult', value: number) => {
  const [pair, target] = await Promise.all([SEA.pair(), SEA.pair()]);
  return createSignedPersonMark({ about, value, markerUserId: 'alice', targetUserId: 'bob', targetPub: target.pub, pair });
};

describe('signed person marks', () => {
  it('verifies what was signed and refuses a changed value or target', async () => {
    const signed = await mark('review', 4);
    await expect(verifySignedPersonMark(signed)).resolves.toMatchObject({ ok: true });
    await expect(verifySignedPersonMark({ ...signed, value: 5 })).resolves.toMatchObject({ ok: false });
    await expect(verifySignedPersonMark({ ...signed, targetUserId: 'carol' })).resolves.toMatchObject({ ok: false });
  });

  it('refuses values out of range and a word about oneself', async () => {
    await expect(mark('review', 6)).rejects.toThrow('malformed');
    await expect(mark('review', 2.5)).rejects.toThrow('malformed');
    await expect(mark('adult', 2)).rejects.toThrow('malformed');
    const pair = await SEA.pair();
    await expect(createSignedPersonMark({ about: 'review', value: 5, markerUserId: 'alice', targetUserId: 'alice', targetPub: pair.pub, pair }))
      .rejects.toThrow('malformed');
  });

  it('adds up to the credit numbers; 0 counts as nothing', () => {
    const at = { updatedAt: '2026-12-25T00:00:00.000Z' };
    expect(creditFromPersonMarks([
      { about: 'review', value: 5, ...at }, { about: 'review', value: 3, ...at }, { about: 'review', value: 1, ...at },
      { about: 'review', value: 0, ...at }, { about: 'adult', value: 1, ...at }, { about: 'adult', value: 1, ...at },
    ], 3)).toEqual({ reviewCount: 3, starRating: 3, likedCount: 1, dislikedCount: 1, ageVerificationVotes: 2, ageVerified: false });
  });
});
