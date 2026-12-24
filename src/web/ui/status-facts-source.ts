import { prepareStatusFacts, type StatusFact } from '../../core/status-facts';
import { STARTER_TAGS_SOURCE_ID } from '../../shared/starter-tags';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import type { GPSCoordinate, User } from '../../shared/types';
import { exchangesRevision, readExchanges } from '../services/exchange-view';
import { currentTagGraph } from './graph-focus';
import { myTalksRevision } from './my-talks-storage';
import { waitingTalkCount } from './waiting-talks';

export type StatusFactsNow = {
  incoming: any[];
  allIncoming: () => any[];
  online: number | undefined;
  user: User | undefined;
  location: GPSCoordinate | undefined;
  nameOf: (peerId: string, fallback: string) => string;
};

/** The second line's facts (UI-15) from this device's data, prepared again only when that changed. */
export function statusFactsSource(): (now: StatusFactsNow) => StatusFact[] {
  let cache: { key: readonly unknown[]; facts: StatusFact[] } | null = null;
  return (now) => {
    const key = [exchangesRevision(), myTalksRevision(), now.incoming, now.online, now.user?.talkFilters];
    if (!cache?.key.every((value, index) => value === key[index])) {
      cache = {
        key,
        facts: prepareStatusFacts({
          exchanges: readExchanges(),
          graph: currentTagGraph(),
          waiting: waitingTalkCount(now.allIncoming(), now.user, now.location),
          ...(now.online !== undefined ? { online: now.online } : {}),
          now: Date.now(),
          notPeople: new Set([STARTER_TAGS_SOURCE_ID, TECHSUPPORT_ROOT_USER_ID]),
          nameOf: now.nameOf,
        }),
      };
    }
    return cache!.facts;
  };
}
