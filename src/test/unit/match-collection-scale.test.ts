/** @jest-environment jsdom */

import {
  getMatchCollectionReviewPeople,
  MATCH_COLLECTION_STORE_KEY,
  recordMatchCollectionDelivery,
  recordMatchCollectionExchange,
  recordMatchCollectionOffer,
  startMatchCollectionSession,
  summarizeMatchCollectionSession,
} from '../../web/services/match-collection-session';
import { simulateMatchCollectionOuting } from '../support/match-collection-outing-model';
import { appStorage } from '../../web/services/core-storage';
import { rankMatchCollectionPeople } from '../../shared/match-collection-ranking';

describe('match collection qualification models', () => {
  afterEach(() => localStorage.removeItem(MATCH_COLLECTION_STORE_KEY));

  it('keeps the full deterministic 498-person audience reviewable within storage bounds', () => {
    const session = startMatchCollectionSession({ label: 'Crowd', scopeId: 'nearby-v3' });
    const peers = Array.from({ length: 498 }, (_, index) => `peer-${index}`);
    recordMatchCollectionDelivery({ talkIds: ['must-have'], peerIds: peers });
    for (let index = 0; index < peers.length; index += 3) {
      recordMatchCollectionExchange(peers[index]!, 'must-have', index % 2 ? 'match' : 'mismatch');
    }

    expect(summarizeMatchCollectionSession(session.id)).toMatchObject({
      reached: 498,
      deliveries: 498,
      replies: 166,
      pending: 332,
    });
    expect(getMatchCollectionReviewPeople(session.id)).toHaveLength(498);
    expect(JSON.parse(appStorage.getItem(MATCH_COLLECTION_STORE_KEY) || '{}').associations).toHaveLength(498);
  });

  it('notes a Talk offered to a whole crowd in one write (BUG-63)', () => {
    const session = startMatchCollectionSession({ label: 'Crowd', scopeId: 'nearby-v3' });
    const peers = Array.from({ length: 400 }, (_, index) => `peer-${index}`);
    const write = jest.spyOn(appStorage, 'setItem');
    try {
      recordMatchCollectionOffer(peers, 'first');
      recordMatchCollectionOffer([...peers, 'late', 'late'], 'second');
      expect(write).toHaveBeenCalledTimes(2);
    } finally { write.mockRestore(); }
    expect(summarizeMatchCollectionSession(session.id)).toMatchObject({ reached: 401, deliveries: 801, pending: 801 });
    // Offered again: still once per person and Talk.
    recordMatchCollectionOffer(peers, 'first');
    expect(summarizeMatchCollectionSession(session.id)).toMatchObject({ reached: 401, deliveries: 801 });
  });

  it('models a 16-client moving outing with pending, delayed, and repeated encounters', () => {
    const model = simulateMatchCollectionOuting({
      people: 16,
      talkIds: ['must-have', 'important', 'ordinary'],
      delayedModulo: 4,
      repeatedModulo: 5,
      coldStartModulo: 4,
    });

    expect(model.deliveredPairs).toBe(48);
    expect(model.pendingPairs).toBeGreaterThan(0);
    expect(model.delayedPeople).toBe(4);
    expect(model.repeatedPeople).toBe(4);
    expect(model.coldStartPeople).toBe(4);
    expect(model.coldStartPendingPairs).toBe(12);
    expect(model.pendingPairs).toBeGreaterThanOrEqual(model.coldStartPendingPairs);
    expect(model.ranked).toHaveLength(16);
    expect(model.ranked[0]?.pinned).toBe(true);
    expect(model.ranked.at(-1)?.dismissed).toBe(true);
  });

  it('ranks 498 people using each person’s own first exchange for question-level requirements', () => {
    const people = Array.from({ length: 498 }, (_, i) => ({
      peerId: `peer-${String(i).padStart(3, '0')}`,
      pinned: false, dismissed: false, encounterDistancesMeters: [],
      latestOutcomes: [{ talkId: 'talk', outcome: 'match' as const, capturedAt: '2026-10-20T10:00:00Z' }],
    }));
    const exchanges = people.map((person, i) => ({
      peerId: person.peerId, talkId: 'talk',
      answers: [{ questionId: 'must', answerId: i % 2 === 0 ? 'yes' : 'no' }],
    }));
    exchanges.push({ peerId: 'peer-000', talkId: 'talk', answers: [{ questionId: 'must', answerId: 'no' }] });
    const ranked = rankMatchCollectionPeople({
      people, exchanges,
      talks: { talk: { questions: [{ id: 'must', collectionImportance: 'must-have', answers: [
        { id: 'yes', isMatch: true }, { id: 'no', isIgnore: true },
      ] }] } },
      now: new Date('2026-10-20T11:00:00Z'),
    });
    expect(ranked).toHaveLength(498);
    expect(ranked.slice(0, 249).every((person) => person.mustHaveFailures === 0)).toBe(true);
    expect(ranked.slice(249).every((person) => person.mustHaveFailures === 1)).toBe(true);
    expect(ranked.find((person) => person.peerId === 'peer-000')?.mustHaveFailures).toBe(0);
  });
});
