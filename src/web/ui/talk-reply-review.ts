import type { TalkStatsView } from '../../shared/talk-stats';
import { appStorage } from '../services/core-storage';
import { isPageHidden } from '../services/throttle-while-hidden';

type ReviewMarker = { at: number; keys: string[] };

const storageKey = (viewerId: string, talkId: string): string =>
  `talkReplyReview/${encodeURIComponent(viewerId)}/${encodeURIComponent(talkId)}`;

function markerFor(viewerId: string, talkId: string): ReviewMarker {
  try {
    const marker = JSON.parse(appStorage.getItem(storageKey(viewerId, talkId)) || 'null') as ReviewMarker | null;
    if (marker && Number.isFinite(marker.at) && Array.isArray(marker.keys)) return marker;
  } catch { /* Missing or invalid markers have never been reviewed. */ }
  return { at: 0, keys: [] };
}

export function hasUnreviewedReplies(viewerId: string, talkId: string, stats: TalkStatsView | undefined): boolean {
  if (!viewerId || !stats?.latestObservedAt) return false;
  const marker = markerFor(viewerId, talkId);
  return stats.latestObservedAt > marker.at || (stats.latestObservedAt === marker.at
    && !!stats.latestObservedKeys?.some((key) => !marker.keys.includes(key)));
}

/** The user has the results with these replies open. Returns whether any of them was new. */
export function markRepliesReviewed(viewerId: string, talkId: string, stats: TalkStatsView): boolean {
  if (!stats.latestObservedAt || isPageHidden() || !hasUnreviewedReplies(viewerId, talkId, stats)) return false;
  const marker = markerFor(viewerId, talkId);
  const earlierKeys = marker.at === stats.latestObservedAt ? marker.keys : [];
  const keys = [...new Set([...earlierKeys, ...(stats.latestObservedKeys ?? [])])];
  appStorage.setItem(storageKey(viewerId, talkId), JSON.stringify({ at: stats.latestObservedAt, keys }));
  return true;
}
