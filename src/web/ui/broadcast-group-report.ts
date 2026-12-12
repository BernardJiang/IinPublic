import type { TalkOfferReport } from '../../core/talk-broadcast-effects';
import type { UiTranslationKey } from './ui-translations';

export type { TalkOfferReport };

/** The toast after "Send Talk to group": how many were offered and why the rest were not. */
export function formatGroupOfferReport(
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string,
  t: (key: UiTranslationKey) => string,
  offered: number,
  selected: number,
  report?: TalkOfferReport,
): string {
  const parts = [tf('broadcastGroupSent', { offered, selected })];
  if (report?.alreadyKnown) parts.push(tf('broadcastGroupAlreadyKnown', { count: report.alreadyKnown }));
  if (report?.needsLink) parts.push(tf('broadcastGroupNeedsLink', { count: report.needsLink }));
  if (report?.limited) parts.push(tf('broadcastGroupLimited', { count: report.limited }));
  if (report?.ineligible) parts.push(tf('broadcastGroupIneligible', { count: report.ineligible }));
  if (report?.other) parts.push(tf('broadcastGroupOther', { count: report.other }));
  if (report && (report.needsLink > 0 || report.other > 0)) parts.push(t('broadcastGroupRetryReview'));
  return parts.join(' · ');
}
