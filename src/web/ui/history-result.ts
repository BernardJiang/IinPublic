import type { TalkHistoryItem } from '../../shared/peer-summary-types';
import type { UiTranslationKey } from './ui-translations';

/** What the person page can say about an exchanged Talk, best first. */
export const HISTORY_RESULTS = ['match', 'mismatch', 'answered', 'sent', 'pending'] as const;
export type HistoryResult = (typeof HISTORY_RESULTS)[number];

/**
 * A survey has no match or mismatch. One I received is answered or still waiting; one I sent stays
 * "Sent", because a survey never tells its author who answered (FR-SV-4).
 */
export function historyResult(item: Pick<TalkHistoryItem, 'type' | 'direction' | 'outcome'>): HistoryResult {
  if (item.type.toLowerCase() !== 'survey') return item.outcome;
  if (item.direction === 'sent') return 'sent';
  return item.outcome === 'pending' ? 'pending' : 'answered';
}

export function historyResultLabel(result: HistoryResult, text: (key: UiTranslationKey) => string): string {
  return {
    match: `✓ ${text('peerMatch')}`,
    mismatch: `✗ ${text('peerMismatch')}`,
    answered: `✓ ${text('peerAnswered')}`,
    sent: text('peerSentStatus'),
    pending: `⏳ ${text('peerPending')}`,
  }[result];
}
