import { formatShortWhen } from '../../web/ui/short-when';

const now = new Date(2026, 11, 24, 18, 0).getTime();
const short = (...date: [number, number, number, number?, number?]): string =>
  formatShortWhen(new Date(...(date as [number, number, number])).getTime(), 'en', now).replace(/\u202f/g, ' ');

it('today: the time; this week: the day; else the date, with the year when it is another one', () => {
  expect(short(2026, 11, 24, 17, 54)).toBe('5:54 PM');
  expect(short(2026, 11, 23, 23, 59)).toBe('Wed');
  expect(short(2026, 11, 18, 1, 0)).toBe('Fri');
  expect(short(2026, 11, 17, 23, 0)).toBe('Dec 17');
  expect(short(2025, 11, 3)).toBe('Dec 3, 2025');
});

it('an unknown time is empty, a clock slightly ahead is today', () => {
  expect(formatShortWhen(0, 'en', now)).toBe('');
  expect(formatShortWhen(Number.NaN, 'en', now)).toBe('');
  expect(formatShortWhen(now + 60_000, 'en', now)).toMatch(/6:01/);
});
