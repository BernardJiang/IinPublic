import { MAX_CLOCK_LEAD_MS, nextMessageTime } from '../../shared/message-time';

const now = Date.parse('2026-12-26T10:00:00.000Z');
const at = (ms: number) => ({ timestamp: new Date(now + ms) });

describe('the time of a new message', () => {
  it('is now in an empty chat, and after older messages', () => {
    expect(nextMessageTime([], now).getTime()).toBe(now);
    expect(nextMessageTime([at(-5_000), at(-1)], now).getTime()).toBe(now);
  });

  it('comes after the message it answers when the other phone\'s clock runs ahead (BUG-9)', () => {
    expect(nextMessageTime([at(-5_000), at(1_400), at(200)], now).getTime()).toBe(now + 1_401);
    expect(nextMessageTime([{ timestamp: new Date(now).toISOString() }], now).getTime()).toBe(now + 1);
  });

  it('does not follow a clock that is simply wrong', () => {
    expect(nextMessageTime([at(MAX_CLOCK_LEAD_MS + 1)], now).getTime()).toBe(now);
    expect(nextMessageTime([at(MAX_CLOCK_LEAD_MS + 1), at(30)], now).getTime()).toBe(now + 31);
    expect(nextMessageTime([{ timestamp: 'not a time' }], now).getTime()).toBe(now);
  });
});
