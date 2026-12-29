/** @jest-environment jsdom */
/** ✈ and 🤖 on a person's avatar (owner, 2026-12-28). */
import type { ExchangeRecord } from '../../core/exchanges';

let exchanges: Partial<ExchangeRecord>[] = [];
jest.mock('../../web/services/exchange-view', () => ({ readExchanges: () => exchanges }));

import { answeredByChatbot, avatarMarksHtml, setTravelers, smallAvatarHtml } from '../../web/ui/avatar-marks';

const text = (key: string): string => key;
const marks = (html: string): string[] => {
  const box = document.createElement('div');
  box.innerHTML = html;
  return [...box.querySelectorAll('.avatar-badge')].map((mark) => `${mark.textContent}:${mark.getAttribute('aria-label')}`);
};
const answer = (peerId: string, talkId: string, answerMode: 'auto' | 'manual', respondedAt = '2026-12-02T10:00:00Z', more: Partial<ExchangeRecord> = {}) => ({
  peerId, talkId, answerMode, respondedAt, date: respondedAt, direction: 'sent' as const, answers: [{ questionId: 'q', answerId: 'a', answerText: 'Yes' }], ...more,
});
const byChatbot = (...talkIds: string[]): string[] => [...answeredByChatbot(talkIds)];

describe('marks on a person\'s avatar', () => {
  beforeEach(() => { exchanges = []; setTravelers(new Set()); });

  it('🤖 belongs to the answer to one Talk, not to the person', () => {
    exchanges = [answer('bob', 'jazz', 'auto'), answer('bob', 'walk', 'manual'), answer('cat', 'jazz', 'manual')];
    expect(byChatbot('jazz')).toEqual(['bob']);
    expect(byChatbot('walk')).toEqual([]);
    expect(byChatbot()).toEqual([]);
    expect(marks(avatarMarksHtml('bob', text))).toEqual([]); // Nearby, Contacts, the person's page
    expect(marks(avatarMarksHtml('bob', text, { chatbot: true }))).toEqual(['🤖:answeredByTheirChatbot']);
  });

  it('several Talks behind one question: the latest answer counts', () => {
    exchanges = [answer('bob', 'one', 'auto', '2026-12-02T10:00:00Z'), answer('bob', 'two', 'manual', '2026-12-03T10:00:00Z')];
    expect(byChatbot('one', 'two')).toEqual([]);
    exchanges = [answer('bob', 'one', 'manual', '2026-12-02T10:00:00Z'), answer('bob', 'two', 'auto', '2026-12-03T10:00:00Z')];
    expect(byChatbot('one', 'two')).toEqual(['bob']);
  });

  it('my own chatbot\'s answer to their Talk is not theirs, no answer says nothing, and a survey names nobody', () => {
    exchanges = [answer('bob', 't', 'auto', undefined, { direction: 'received' }), answer('cat', 't', 'auto', undefined, { answers: [] }), answer('dan', 't', 'auto', undefined, { type: 'survey' })];
    expect(byChatbot('t')).toEqual([]);
  });

  it('✈ comes from my room, or from the person\'s own card where the caller has it; both marks fit on one avatar', () => {
    setTravelers(new Set(['bob']));
    expect(marks(smallAvatarHtml('bob', avatarMarksHtml('bob', text, { chatbot: true })))).toEqual(['✈:chatroomTraveler', '🤖:answeredByTheirChatbot']);
    expect(marks(avatarMarksHtml('bob', text, { traveler: false }))).toEqual([]);
    expect(marks(avatarMarksHtml('cat', text, { traveler: true }))).toEqual(['✈:chatroomTraveler']);
  });

  it('a name cannot bring markup into the avatar', () => {
    const box = document.createElement('div');
    box.innerHTML = smallAvatarHtml('<img src=x>', '');
    expect(box.querySelector('img')).toBeNull();
    expect(box.textContent).toBe('<');
  });
});
