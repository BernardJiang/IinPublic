import { TalkValidator } from '../../shared/talk-engine';
import {
  STARTER_CONTACTS_DISABLED_KEY,
  claimStarterTalkSeeding,
  isStarterContactEligible,
  recordSeededStarterTalks,
  seededStarterTalkIds,
  starterSeedsFor,
  starterTalkDrafts,
} from '../../web/ui/starter-talk-seeds';

/** Starter Talks (owner, 2026-12-15): complete Talks in My Talks, Broadcast Off; no demo bots. */
describe('starter Talks', () => {
  beforeEach(() => localStorage.clear());
  const empty = { myTalks: {}, conversations: {}, knownPeople: [] };

  it('are the e2e scenarios as complete, valid Talks with sample facts and no starter mark', () => {
    for (const locale of ['en', 'zh'] as const) {
      const drafts = starterTalkDrafts(locale);
      expect(drafts.map((talk) => talk.type)).toEqual(['flow', 'flow', 'flow', 'flow', 'route', 'route', 'route', 'route', 'survey', 'survey']);
      for (const draft of drafts) {
        expect(() => TalkValidator.validateTalk({ ...draft, id: 'x', authorId: 'u1', createdAt: new Date(), usageCount: 0 })).not.toThrow();
        expect(draft.authorId).toBeUndefined();
        expect(draft.starterContactId).toBeUndefined();
        expect(draft.language).toBe(locale);
        // No blank: every question has words, every built-in a sample value (owner's choice).
        for (const question of draft.questions) {
          expect(question.text.trim()).not.toBe('');
          if (question.builtIn?.kind === 'ageRange') expect(question.builtIn.ageRange).toEqual({ age: 28, acceptableRange: { min: 21, max: 45 } });
          if (question.builtIn?.kind === 'priceRange') expect(question.builtIn.priceRange.min).toBeLessThan(question.builtIn.priceRange.max);
        }
      }
    }
  });

  it('name public places only, never where someone lives, and carry no position', () => {
    for (const locale of ['en', 'zh'] as const) {
      for (const draft of starterTalkDrafts(locale)) {
        expect(draft.authorLocation).toBeUndefined();
        expect(draft.locationRadiusMiles).toBeUndefined();
        const words = [draft.title, ...draft.questions.flatMap((q: any) => [q.text, ...q.answers.map((a: any) => a.text)])].join(' | ');
        expect(words).not.toMatch(/\b(live|lives|home|address|neighbou?r)\b|住在|住址|家里|地址/i);
      }
    }
    const en = JSON.stringify(starterTalkDrafts('en'));
    for (const place of ['city park public courts', 'trailhead parking lot', 'café downtown', 'dog park']) expect(en).toContain(place);
  });

  it('cover the expected uses, in the UI language', () => {
    expect(starterTalkDrafts('en').map((talk) => talk.title)).toEqual([
      'Tennis partner', 'Hiking buddy', 'Meet for coffee?', 'Dog lovers', 'Dating',
      'Buying a used dining table', 'Selling a used bike', 'Hiring: looking for a job?',
      'Restaurant survey', 'Customer satisfaction: our café',
    ]);
    expect(starterTalkDrafts('zh')[0].title).toBe('找网球搭档');
    // Dating stays an adult Talk; the deals pair "buy" with "sell".
    expect(starterTalkDrafts('en').find((talk) => talk.title === 'Dating').isAdult).toBe(true);
    const roots = starterTalkDrafts('en').filter((talk) => /dining table|bike/.test(talk.title)).map((talk) => talk.questions[0]);
    expect(roots.map((root: any) => [root.text, root.answers[0].text])).toEqual([['sell', 'buy'], ['buy', 'sell']]);
  });

  it('are made once per new identity, never for an established one, never in the E2E harness', () => {
    expect(claimStarterTalkSeeding('old', false)).toBeNull();
    expect(claimStarterTalkSeeding('new', true)).toBe(0);
    expect(claimStarterTalkSeeding('new', true)).toBeNull(); // a second redraw does not start again
    recordSeededStarterTalks('new', ['a', 'b']);
    expect(claimStarterTalkSeeding('new', true, localStorage, new Set())).toBeNull(); // a deleted starter Talk never comes back
    localStorage.setItem(STARTER_CONTACTS_DISABLED_KEY, 'true');
    expect(claimStarterTalkSeeding('other', true)).toBeNull();
  });

  // The M10's page went away after 5 of the 10 were made; the rest never came (native-app/48, 2026-12-24).
  it('go on at the next start when the app was closed while they were being made', () => {
    const nextStart = () => new Set<string>();
    expect(claimStarterTalkSeeding('cut', true, localStorage, nextStart())).toBe(0);
    recordSeededStarterTalks('cut', ['s1', 's2'], { unfinished: true });
    // Also when the identity looks established by now: they were promised already.
    expect(claimStarterTalkSeeding('cut', false, localStorage, nextStart())).toBe(2);
    recordSeededStarterTalks('cut', ['s1', 's2', 's3']);
    expect(claimStarterTalkSeeding('cut', true, localStorage, nextStart())).toBeNull();
    expect(seededStarterTalkIds('cut')).toEqual(['s1', 's2', 's3']);
  });

  it('wait until the stored Talks and conversations are read', () => {
    expect(starterSeedsFor('u1', 'en', { ...empty, storedDataLoaded: false }).seedStarterTalks).toBeNull();
    expect(starterSeedsFor('u1', 'en', { ...empty, storedDataLoaded: true }).seedStarterTalks).toEqual({ made: [], drafts: starterTalkDrafts('en') });
    expect(starterSeedsFor('u1', 'en', { ...empty, storedDataLoaded: true }).seedStarterTalks).toBeNull();
  });

  it('do not make the identity look established; a Talk of its own does', () => {
    recordSeededStarterTalks('u1', ['s1', 's2']);
    expect(seededStarterTalkIds('u1')).toEqual(['s1', 's2']);
    const starters = { s1: {} as any, s2: {} as any };
    expect(isStarterContactEligible(starters, {}, [], ['s1', 's2'])).toBe(true);
    expect(isStarterContactEligible({ ...starters, mine: {} as any }, {}, [], ['s1', 's2'])).toBe(false);
    // So the starter interest tags still come for a user who has only the starter Talks.
    expect(starterSeedsFor('u1', 'en', { ...empty, myTalks: starters }).clusters.length).toBeGreaterThan(0);
  });

  it('the incoming list has only the starter interest tags: no demo bot Talks', () => {
    const { clusters } = starterSeedsFor('u1', 'en', empty);
    expect(clusters.length).toBeGreaterThan(0);
    expect(clusters.every((cluster) => cluster.type === 'tag' && cluster.starterTagId)).toBe(true);
  });
});
