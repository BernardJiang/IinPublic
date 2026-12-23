import { sameTalkIndex, threadTalkIds } from '../../web/services/same-talk';

describe('one Talk under several ids', () => {
  const myTalks = {
    qa_ramen: { title: 'Ramen', fullTalk: { graphTalkId: 'mine-1' } },
    'mine-bike': { title: 'Used road bike' },
  };
  const incoming = [
    { identityKey: 'qa_ramen', title: 'Ramen', talkIds: { 'leo-1': '2026-12-23' }, latestTalkId: 'leo-1' },
    { identityKey: 'qa_dinner', title: 'Dinner tonight', type: 'route', talkIds: { 'leo-2': '2026-12-23' }, latestTalkId: 'leo-2' },
  ];

  it('knows the content id, my copy and the id it arrived under as the same Talk', () => {
    const same = sameTalkIndex(myTalks, incoming);
    expect(['qa_ramen', 'mine-1', 'leo-1'].map(same.keyOf)).toEqual(['qa_ramen', 'qa_ramen', 'qa_ramen']);
    expect(same.titleOf('leo-1')).toBe('Ramen');
    expect(same.titleOf('leo-2')).toBe('Dinner tonight');
    expect(same.typeOf('leo-2')).toBe('route');
    expect(same.keyOf('unknown')).toBe('unknown');
    expect(same.titleOf('unknown')).toBe('');
  });

  it('lists each matched Talk once, and never hides an id that holds messages', () => {
    const same = sameTalkIndex(myTalks, incoming);
    const ids = ['leo-1', 'mine-1', 'qa_ramen', 'mine-bike'];
    expect(threadTalkIds(ids, same, () => false)).toEqual(['leo-1', 'mine-bike']);
    expect(threadTalkIds(ids, same, (id) => id === 'mine-1')).toEqual(['mine-1', 'mine-bike']);
    expect(threadTalkIds(ids, same, (id) => id !== 'qa_ramen')).toEqual(['leo-1', 'mine-1', 'mine-bike']);
  });
});
