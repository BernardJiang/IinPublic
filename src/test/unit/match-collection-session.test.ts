/** @jest-environment jsdom */

import {
  endMatchCollectionSession,
  getActiveMatchCollectionSession,
  getLatestMatchCollectionSession,
  getMatchCollectionReviewPeople,
  getMatchCollectionSession,
  summarizeMatchCollectionSession,
  listMatchCollectionSessions,
  MATCH_COLLECTION_STORE_KEY,
  recordMatchCollectionDelivery,
  recordMatchCollectionExchange,
  recordMatchCollectionExchangeForSession,
  recordMatchCollectionOffer,
  recordMatchCollectionTalkAuthored,
  startMatchCollectionSession,
  updateMatchCollectionPeerReview,
} from '../../web/services/match-collection-session';

describe('match collection sessions', () => {
  beforeEach(() => localStorage.clear());

  it('persists one active outing with its Talk and blurred location snapshot', () => {
    const started = startMatchCollectionSession({
      label: 'Westfield',
      scopeId: 'nearby-v3',
      talkIds: ['talk-a', 'talk-a', 'talk-b'],
      point: { latitude: 32.7, longitude: -117.1, precisionMeters: 1_000 },
    }, new Date('2026-10-20T10:00:00Z'), () => 0.25);

    expect(started.id).toBe('collection_mvgii4g0_hra0hs');
    expect(started.talkIds).toEqual(['talk-a', 'talk-b']);
    expect(getActiveMatchCollectionSession()).toEqual(started);
  });

  it('links intended delivery pairs and keeps a late result under an ended outing', () => {
    const started = startMatchCollectionSession({ label: 'Subway', scopeId: 'nearby-v3' }, new Date('2026-10-20T10:00:00Z'));
    recordMatchCollectionDelivery({
      talkIds: ['talk-a', 'talk-b'],
      peerIds: ['alice', 'bob'],
      talkReceiverIds: { 'talk-a': ['alice'], 'talk-b': ['alice', 'bob'] },
    }, new Date('2026-10-20T10:01:00Z'));
    endMatchCollectionSession(new Date('2026-10-20T10:30:00Z'));

    expect(recordMatchCollectionExchange('bob', 'talk-b', 'match', new Date('2026-10-20T11:00:00Z'))).toEqual({
      collectionSessionId: started.id,
      collectionLabel: 'Subway',
      collectionStartedAt: '2026-10-20T10:00:00.000Z',
    });
    expect(listMatchCollectionSessions()[0]).toMatchObject({
      endedAt: '2026-10-20T10:30:00.000Z',
      talkIds: ['talk-a', 'talk-b'],
      reachedPeerIds: ['alice', 'bob'],
      results: [{ peerId: 'bob', talkId: 'talk-b', outcome: 'match', capturedAt: '2026-10-20T11:00:00.000Z' }],
    });
    expect(summarizeMatchCollectionSession(started.id, new Date('2026-10-20T12:00:00Z'))).toEqual({
      reached: 2,
      deliveries: 3,
      replies: 1,
      pending: 2,
      matches: 1,
      mismatches: 0,
      ignored: 0,
      late: 1,
      elapsedMs: 30 * 60_000,
    });
    expect(getLatestMatchCollectionSession()?.id).toBe(started.id);
  });

  it('preserves repeated outcomes while pending counts distinct peer and Talk pairs', () => {
    const session = startMatchCollectionSession({ label: 'Mall', scopeId: 'nearby-v3' });
    recordMatchCollectionDelivery({ talkIds: ['talk-a'], peerIds: ['alice'] });
    recordMatchCollectionExchange('alice', 'talk-a', 'mismatch', new Date('2026-10-20T10:00:00Z'));
    recordMatchCollectionExchange('alice', 'talk-a', 'match', new Date('2026-10-20T10:05:00Z'));

    expect(listMatchCollectionSessions()[0]?.results.map((row) => row.outcome)).toEqual(['mismatch', 'match']);
    expect(summarizeMatchCollectionSession(session.id)).toMatchObject({ replies: 1, pending: 0, matches: 1, mismatches: 0 });
    expect(getMatchCollectionReviewPeople(session.id)[0]).toMatchObject({
      peerId: 'alice',
      pending: 0,
      latestOutcomes: [{ talkId: 'talk-a', outcome: 'match' }],
    });

    updateMatchCollectionPeerReview(session.id, 'alice', { pinned: true, note: 'Met by the fountain' });
    expect(getMatchCollectionReviewPeople(session.id)[0]).toMatchObject({
      pinned: true,
      dismissed: false,
      note: 'Met by the fountain',
    });
  });

  it('stores only blurred send-time area samples and marks movement between public cells', () => {
    const session = startMatchCollectionSession({ label: 'Subway', scopeId: 'nearby-v3' });
    recordMatchCollectionDelivery({
      talkIds: ['talk-a'],
      peerIds: ['alice'],
      location: { source: 'gps', point: { latitude: 32.7, longitude: -117.1, precisionMeters: 1_000 } },
      peerPoints: { alice: { latitude: 32.71, longitude: -117.1, precisionMeters: 1_000 } },
    }, new Date('2026-10-20T10:00:00Z'));
    recordMatchCollectionDelivery({
      talkIds: ['talk-b'],
      peerIds: ['alice'],
      location: { source: 'unavailable' },
    }, new Date('2026-10-20T10:05:00Z'));
    recordMatchCollectionDelivery({
      talkIds: ['talk-c'],
      peerIds: ['bob'],
      location: { source: 'gps', point: { latitude: 32.8, longitude: -117.1, precisionMeters: 10_000 } },
    }, new Date('2026-10-20T10:10:00Z'));

    expect(getLatestMatchCollectionSession()?.locationSamples).toEqual([
      expect.objectContaining({ source: 'gps', point: { latitude: 32.7, longitude: -117.1, precisionMeters: 1_000 } }),
      expect.objectContaining({ source: 'unavailable' }),
      expect.objectContaining({ source: 'gps', areaChanged: true, point: { latitude: 32.8, longitude: -117.1, precisionMeters: 10_000 } }),
    ]);
    expect(getMatchCollectionReviewPeople(session.id).find((person) => person.peerId === 'alice')?.encounterDistancesMeters[0])
      .toBeGreaterThan(1_000);
  });

  it('preserves an older pending pair while ordinary and native replies bind to the right outing', () => {
    const first = startMatchCollectionSession({ label: 'Mall', scopeId: 'nearby-v3' }, new Date('2026-10-20T10:00:00Z'));
    recordMatchCollectionDelivery({ talkIds: ['talk-a'], peerIds: ['alice'] });
    endMatchCollectionSession(new Date('2026-10-20T10:30:00Z'));
    const second = startMatchCollectionSession({ label: 'Train', scopeId: 'nearby-v3' }, new Date('2026-10-21T10:00:00Z'));
    recordMatchCollectionDelivery({ talkIds: ['talk-a'], peerIds: ['alice'] });

    expect(summarizeMatchCollectionSession(first.id)).toMatchObject({ deliveries: 1, replies: 0, pending: 1 });
    expect(recordMatchCollectionExchange('alice', 'talk-a', 'mismatch')?.collectionSessionId).toBe(second.id);
    expect(recordMatchCollectionExchangeForSession(
      first.id,
      'alice',
      'talk-a',
      'match',
      new Date('2026-10-21T11:00:00Z'),
    )?.collectionSessionId).toBe(first.id);
    expect(summarizeMatchCollectionSession(first.id)).toMatchObject({ deliveries: 1, replies: 1, pending: 0, matches: 1 });
    expect(summarizeMatchCollectionSession(second.id)).toMatchObject({ deliveries: 1, replies: 1, pending: 0, mismatches: 1 });
  });

  // OPEN-81 walk, 2026-12-13: Tag Talks sent themselves on save, so the outing recorded no send to
  // the people who got them; their replies and the late reply were dropped, and a phone that only
  // received never appeared among the people reached.
  it('keeps a Talk written during the outing and every reply to it, even with no recorded send', () => {
    const walk = startMatchCollectionSession({ label: 'Walk', scopeId: 'nearby-v3' }, new Date('2026-12-13T12:53:00Z'));
    expect(recordMatchCollectionTalkAuthored('tea')?.talkIds).toEqual(['tea']);
    expect(recordMatchCollectionExchange('v3', 'tea', 'match', new Date('2026-12-13T13:24:00Z'))?.collectionSessionId).toBe(walk.id);
    expect(recordMatchCollectionExchange('m10', 'tea', 'mismatch', new Date('2026-12-13T13:25:00Z'))?.collectionSessionId).toBe(walk.id);
    expect(recordMatchCollectionExchange('v3', 'never-in-an-outing', 'match')).toBeNull();
    expect(getActiveMatchCollectionSession()).toMatchObject({ talkIds: ['tea'], reachedPeerIds: ['v3', 'm10'] });
    expect(summarizeMatchCollectionSession(walk.id)).toMatchObject({ reached: 2, deliveries: 2, replies: 2, pending: 0 });
  });

  it('counts a late reply to a Talk written just before the outing ended', () => {
    const walk = startMatchCollectionSession({ label: 'Walk', scopeId: 'nearby-v3' }, new Date('2026-12-13T13:00:00Z'));
    recordMatchCollectionTalkAuthored('cats');
    endMatchCollectionSession(new Date('2026-12-13T13:59:28Z'));
    expect(recordMatchCollectionTalkAuthored('after-the-end')).toBeNull();

    expect(recordMatchCollectionExchange('v3', 'cats', 'match', new Date('2026-12-13T13:59:45Z'))?.collectionSessionId).toBe(walk.id);
    expect(summarizeMatchCollectionSession(walk.id)).toMatchObject({ reached: 1, replies: 1, late: 1 });
    // A native background reply naming the outing binds the same way.
    expect(recordMatchCollectionExchangeForSession(walk.id, 'm10', 'cats', 'match')?.collectionSessionId).toBe(walk.id);
    expect(recordMatchCollectionExchangeForSession(walk.id, 'm10', 'after-the-end', 'match')).toBeNull();
  });

  it('lists everyone a Talk was offered to, replied or not, in the outing of the send', () => {
    const walk = startMatchCollectionSession({ label: 'Walk', scopeId: 'nearby-v3' }, new Date('2026-12-13T13:00:00Z'));
    recordMatchCollectionTalkAuthored('dogs');
    recordMatchCollectionOffer('c10', 'dogs');
    recordMatchCollectionOffer('c10', 'dogs');
    recordMatchCollectionOffer('v3', 'dogs');
    expect(getMatchCollectionReviewPeople(walk.id).map((person) => [person.peerId, person.pending])).toEqual([['c10', 1], ['v3', 1]]);

    // Sent after the outing ended, with none running: still that outing's Talk.
    endMatchCollectionSession(new Date('2026-12-13T14:00:00Z'));
    recordMatchCollectionOffer('m10', 'dogs');
    expect(getMatchCollectionSession(walk.id)?.reachedPeerIds).toEqual(['c10', 'v3', 'm10']);
    expect(recordMatchCollectionOffer('m10', 'unknown-talk')).toBeNull();

    // A new outing is running: sending the old Talk again is an encounter of the new outing.
    const train = startMatchCollectionSession({ label: 'Train', scopeId: 'nearby-v3' }, new Date('2026-12-14T08:00:00Z'));
    recordMatchCollectionOffer('stranger', 'dogs');
    expect(getMatchCollectionSession(train.id)).toMatchObject({ talkIds: ['dogs'], reachedPeerIds: ['stranger'] });
    expect(recordMatchCollectionExchange('stranger', 'dogs', 'match')?.collectionSessionId).toBe(train.id);
    expect(recordMatchCollectionExchange('v3', 'dogs', 'match')?.collectionSessionId).toBe(walk.id);
  });

  it('ends an earlier active outing when a new one starts and ignores corrupt storage', () => {
    const first = startMatchCollectionSession({ label: 'Mall', scopeId: 'nearby-v3' }, new Date('2026-10-20T10:00:00Z'));
    startMatchCollectionSession({ label: 'Station', scopeId: 'place:station' }, new Date('2026-10-20T11:00:00Z'));
    expect(listMatchCollectionSessions().find((session) => session.id === first.id)?.endedAt).toBe('2026-10-20T11:00:00.000Z');

    localStorage.setItem(MATCH_COLLECTION_STORE_KEY, 'not json');
    expect(getActiveMatchCollectionSession()).toBeNull();
    expect(listMatchCollectionSessions()).toEqual([]);
  });
});
