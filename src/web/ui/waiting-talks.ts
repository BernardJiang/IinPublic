import { computeTalkIdFromTalkData } from '../../shared/cid';
import { STARTER_TAGS_CONTACT_ID } from '../../shared/starter-tags';
import type { GPSCoordinate, User } from '../../shared/types';
import { getTalkContentKey } from './answer-history-storage';
import { answeredTalkIdsByContent } from './answered-talks';
import { filterIncomingTalkClusters, getTalkIntakeFilters } from './talk-intake-filters';

/** Incoming Talks not answered yet: neither marked so, nor the same content answered earlier. */
export function unansweredClusters(clusters: any[]): any[] {
  const answeredByContent = answeredTalkIdsByContent();
  return clusters.filter((cluster: any) => {
    if (cluster?.isAnswered) return false;
    const identityKey = String(cluster?.identityKey || '');
    if (identityKey && answeredByContent[identityKey]) return false;
    try {
      const latestTalk = cluster?.latestTalk;
      if (latestTalk && answeredByContent[getTalkContentKey(latestTalk)]) return false;
      if (latestTalk && answeredByContent[computeTalkIdFromTalkData(latestTalk)]) return false;
    } catch {
      /* keep visible if the cluster cannot be locally identified */
    }
    return true;
  });
}

/** How many Talks from people wait for my answer (the starter tags are the app's, not a person's). */
export function waitingTalkCount(clusters: any[], user: User | undefined, location: GPSCoordinate | undefined): number {
  const fromPeople = clusters.filter((cluster) => cluster?.identityKey && cluster.starterContactId !== STARTER_TAGS_CONTACT_ID);
  return unansweredClusters(filterIncomingTalkClusters(fromPeople, user?.talkFilters || getTalkIntakeFilters(), location).visible).length;
}
