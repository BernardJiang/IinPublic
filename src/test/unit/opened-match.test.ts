/** @jest-environment jsdom */
import { registerOpenedMatch } from '../../web/app/opened-match';

describe('a tap on the match alert', () => {
  let tapped: string;
  let conversations: Record<string, { otherUserId?: string }>;
  let ready: boolean;
  const openConversation = jest.fn();
  const openContacts = jest.fn();
  const resume = () => window.dispatchEvent(new Event('iinpublic-native-resume'));

  beforeAll(() => {
    jest.useFakeTimers();
    tapped = '';
    (window as any).IinPublicNearby = { takeOpenedMatch: () => { const given = tapped; tapped = ''; return given; } };
    registerOpenedMatch({ ready: () => ready, conversations: () => conversations, openConversation, openContacts });
  });
  beforeEach(() => { tapped = ''; conversations = {}; ready = true; jest.clearAllMocks(); });
  afterEach(() => { window.dispatchEvent(new Event('pointerdown')); });
  afterAll(() => { jest.useRealTimers(); delete (window as any).IinPublicNearby; });

  it('opens that person\'s conversation once the starting window has it, once', () => {
    tapped = JSON.stringify({ userId: 'bob', talkId: 't1', people: 1 });
    ready = false;
    resume();
    jest.advanceTimersByTime(1_000);
    ready = true;
    jest.advanceTimersByTime(1_000);
    expect(openConversation).not.toHaveBeenCalled();
    conversations = { c0: { otherUserId: 'carol' }, c1: { otherUserId: 'bob' } };
    jest.advanceTimersByTime(1_000);
    resume();
    jest.advanceTimersByTime(60_000);
    expect(openConversation.mock.calls).toEqual([['c1', 't1']]);
    expect(openContacts).not.toHaveBeenCalled();
  });

  it('opens Contacts for matches with several people, or when the conversation never comes', () => {
    conversations = { c1: { otherUserId: 'bob' } };
    tapped = JSON.stringify({ userId: 'bob', talkId: 't1', people: 2 });
    resume();
    expect(openContacts).toHaveBeenCalledTimes(1);
    tapped = JSON.stringify({ userId: 'gone', talkId: 't1', people: 1 });
    resume();
    jest.advanceTimersByTime(31_000);
    expect(openContacts).toHaveBeenCalledTimes(2);
    expect(openConversation).not.toHaveBeenCalled();
  });

  it('leaves someone alone who has gone on by themself, and an ordinary opening', () => {
    tapped = JSON.stringify({ userId: 'bob', talkId: 't1', people: 1 });
    resume();
    window.dispatchEvent(new Event('pointerdown'));
    conversations = { c1: { otherUserId: 'bob' } };
    jest.advanceTimersByTime(60_000);
    tapped = 'not json';
    resume();
    resume();
    jest.advanceTimersByTime(60_000);
    expect(openConversation).not.toHaveBeenCalled();
    expect(openContacts).not.toHaveBeenCalled();
  });
});
