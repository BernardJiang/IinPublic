/** @jest-environment jsdom */
/** ✈ and 🤖 on a person's avatar (owner, 2026-12-28). */
import type { ExchangeRecord } from '../../core/exchanges';

let exchanges: Partial<ExchangeRecord>[] = [];
let revision = 0;
jest.mock('../../web/services/exchange-view', () => ({
  readExchanges: () => exchanges,
  exchangesRevision: () => revision,
}));

import { avatarMarksHtml, setTravelers, smallAvatarHtml } from '../../web/ui/avatar-marks';

const text = (key: string): string => key;
const marks = (html: string): string[] => {
  const box = document.createElement('div');
  box.innerHTML = html;
  return [...box.querySelectorAll('.avatar-badge')].map((mark) => `${mark.textContent}:${mark.getAttribute('aria-label')}`);
};
const answer = (peerId: string, answerMode: 'auto' | 'manual', respondedAt: string, direction: 'sent' | 'received' = 'sent') => ({
  peerId, answerMode, respondedAt, date: respondedAt, direction, talkId: `${peerId}-${respondedAt}`, answers: [{ questionId: 'q', answerId: 'a', answerText: 'Yes' }],
});
const set = (rows: Partial<ExchangeRecord>[]): void => { exchanges = rows; revision += 1; };

describe('marks on a person\'s avatar', () => {
  beforeEach(() => { set([]); setTravelers(new Set()); });

  it('🤖 follows the latest answer to a Talk of mine', () => {
    expect(marks(avatarMarksHtml('bob', text))).toEqual([]);
    set([answer('bob', 'manual', '2026-12-01T10:00:00Z'), answer('bob', 'auto', '2026-12-02T10:00:00Z')]);
    expect(marks(avatarMarksHtml('bob', text))).toEqual(['🤖:answeredByTheirChatbot']);
    set([answer('bob', 'auto', '2026-12-02T10:00:00Z'), answer('bob', 'manual', '2026-12-03T10:00:00Z')]);
    expect(marks(avatarMarksHtml('bob', text))).toEqual([]);
  });

  it('my own chatbot\'s answer to their Talk is not theirs, and a Talk without an answer says nothing', () => {
    set([answer('bob', 'auto', '2026-12-02T10:00:00Z', 'received'), { ...answer('cat', 'auto', '2026-12-02T10:00:00Z'), answers: [] }]);
    expect(marks(avatarMarksHtml('bob', text))).toEqual([]);
    expect(marks(avatarMarksHtml('cat', text))).toEqual([]);
  });

  it('✈ comes from my room, or from the person\'s own card where the caller has it; both marks fit on one avatar', () => {
    setTravelers(new Set(['bob']));
    set([answer('bob', 'auto', '2026-12-02T10:00:00Z')]);
    expect(marks(smallAvatarHtml('bob', avatarMarksHtml('bob', text)))).toEqual(['✈:chatroomTraveler', '🤖:answeredByTheirChatbot']);
    expect(marks(avatarMarksHtml('bob', text, { traveler: false, chatbot: false }))).toEqual([]);
    expect(marks(avatarMarksHtml('cat', text, { traveler: true }))).toEqual(['✈:chatroomTraveler']);
  });

  it('a name cannot bring markup into the avatar', () => {
    const box = document.createElement('div');
    box.innerHTML = smallAvatarHtml('<img src=x>', '');
    expect(box.querySelector('img')).toBeNull();
    expect(box.textContent).toBe('<');
  });
});
