/** @jest-environment jsdom */
import { personRowSummaries } from '../../web/ui/person-row-data';
import { deriveLocalPeers } from '../../web/services/local-peer-derivation';

jest.mock('../../web/services/local-peer-derivation', () => ({ deriveLocalPeers: jest.fn() }));
jest.mock('../../web/services/contacts-prune', () => ({ getPrunedPeerIds: () => new Set() }));

it('leaves an unavailable graph name unset while preserving explicit nicknames', () => {
  jest.mocked(deriveLocalPeers).mockReturnValue([{
    peerId: 'alice', stageName: 'Unknown', lastInteractionAt: '',
    stats: { totalTalks: 1, mutualMatchedTalks: 0, mutualTagCount: 0, sent: { talks: 1, matches: 0 }, received: { talks: 0, matches: 0 } },
  }]);
  const base = { currentUserId: 'me', conversations: {}, text: (key: any) => key };
  expect(personRowSummaries({ ...base, knownPeople: [] }).get('alice')?.displayName).toBeUndefined();
  expect(personRowSummaries({ ...base, knownPeople: [{ userId: 'alice', nickname: 'Unknown' } as any] }).get('alice')?.displayName).toBe('Unknown');
});
