import { settingsStorage } from '../services/core-storage';

/**
 * A time as short as it can be and still be clear (UI-14): "5:54 PM" today, "Tue" within a week,
 * then "Dec 3", and with the year when it is not this one. '' for an unknown time.
 */
export function formatShortWhen(when: number, language: string, now: number = Date.now()): string {
  if (!Number.isFinite(when) || when <= 0) return '';
  const date = new Date(when);
  const today = new Date(now);
  const midnight = (day: Date): number => new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const days = Math.round((midnight(today) - midnight(date)) / 86_400_000);
  if (days <= 0) return date.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' });
  if (days < 7) return date.toLocaleDateString(language, { weekday: 'short' });
  return date.toLocaleDateString(language, {
    month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** The same in the app's language. */
export function shortWhen(when: number): string {
  return formatShortWhen(when, settingsStorage.getItem('iinpublic_ui_language') === 'zh' ? 'zh' : 'en');
}
