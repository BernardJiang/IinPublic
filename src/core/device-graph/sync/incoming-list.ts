/**
 * The incoming list from the device graph (OPEN-106 step 2e iv, spec §31.10). A Talk someone sent
 * me is a graph arrival; the list shows the ones the app accepted (its intake filters, its
 * receiving limit), one row per Talk content with every sender that sent it — the app's
 * `IncomingTalkClusterWire`. The core keeps only what the graph does not:
 *
 *   ix/shown/<talkId>   { <senderId>: '{"name":…,"omit":[…]}' }   accepted from this sender
 *   ix/declined/<talkId> { <senderId>: <when> }                      refused (until it arrives again)
 *
 * `omit`: the tags left out of what I am asked (already exchanged with the author, REQ-LEDGER-16),
 * so the row is the Talk as the app was given it. Rows are built on each read; nothing of the
 * Talk is stored twice. A Talk its author deleted leaves the list (its arrivals read as none).
 */
import { buildTalkIdentityKey } from '../../../shared/cid';
import {
  DEFAULT_INCOMING_TALK_CLUSTER_MAX_SLOTS,
  mergeIncomingTalkCluster,
  type IncomingTalkClusterWire,
} from '../../../shared/peer-talk-delivery';
import { filterTalkForRecipient } from '../../../shared/tag-identity';
import type { DeviceGraph } from '../device-graph';
import { linkSoul, type NodeStore } from '../node-store';
import { graphSouls } from '../talk-structure';
import { appTalkOf } from './graph-host';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Shown = { name: string; omit?: string[] };

export function createIncomingList(options: { store: NodeStore; graph: DeviceGraph; maxRows?: number }) {
  const { store, graph } = options;
  const souls = graphSouls(graph.prefix);
  const shownSoul = (talkId: string) => souls.index(`shown/${talkId}`);
  const declinedSoul = (talkId: string) => souls.index(`declined/${talkId}`);
  const maxRows = options.maxRows ?? DEFAULT_INCOMING_TALK_CLUSTER_MAX_SLOTS;

  function parseShown(raw: unknown): Shown | undefined {
    if (typeof raw !== 'string') return undefined;
    try {
      const value = JSON.parse(raw);
      return value && typeof value.name === 'string' ? value : undefined;
    } catch { return undefined; }
  }

  /** When each sender's latest arrival of this Talk was written. */
  async function arrivalTimes(talkId: string): Promise<Map<string, number>> {
    const received = await store.get(souls.index(`received/${talkId}`));
    const out = new Map<string, number>();
    await Promise.all(Object.entries(received || {}).map(async ([userId, value]) => {
      const soul = linkSoul(value);
      const arrival = soul ? await store.get(soul) : null;
      if (arrival && !arrival.ignored) out.set(userId, Number(arrival.when) || 0);
    }));
    return out;
  }

  return {
    /** The app accepted this Talk from this sender: it is on the list. */
    async accept(talkId: string, senderId: string, senderName: string, omit?: string[]): Promise<void> {
      const value: Shown = { name: senderName || senderId, ...(omit?.length ? { omit: omit.map(String) } : {}) };
      await store.put(shownSoul(talkId), { [senderId]: JSON.stringify(value) });
    },

    /**
     * Arrivals the app has not decided on (neither accepted onto the list nor declined), newest
     * first: what arrived while no one handled it, e.g. the node restarted before it did. The node
     * takes these in when no window is open (owner direction 2026-12-06, step 3 catch-up).
     */
    async undecided(limit = 50): Promise<Array<{ talkId: string; from: string; talk: Record<string, unknown>; when: number }>> {
      const perTalk = await Promise.all((await graph.arrivals.incoming()).map(async (talkId) => {
        const [shown, declined, talk, times] = await Promise.all([
          store.get(shownSoul(talkId)), store.get(declinedSoul(talkId)), graph.arrivals.read(talkId), arrivalTimes(talkId),
        ]);
        if (!talk) return [];
        const body = appTalkOf(talk as any) as Record<string, unknown>;
        return talk.senders
          .filter((senderId: string) => times.has(senderId) && !parseShown(shown?.[senderId])
            && !(Number(declined?.[senderId]) >= times.get(senderId)!))
          .map((senderId: string) => ({ talkId, from: senderId, talk: body, when: times.get(senderId)! }));
      }));
      return perTalk.flat().sort((a, b) => b.when - a.when).slice(0, limit);
    },

    /** The app refused this arrival: it is decided, until the sender's next arrival of it. */
    async decline(talkId: string, senderId: string, when = Date.now()): Promise<void> {
      await store.put(declinedSoul(talkId), { [senderId]: when });
    },

    /** The list, newest row last-updated first, at most `maxRows` rows. */
    async rows(): Promise<IncomingTalkClusterWire[]> {
      type Delivery = { talkId: string; talkData: Record<string, unknown>; senderId: string; senderName: string; when: number };
      // Each arrived Talk is read side by side (one after another this took 15–37 s on a phone
      // mid-exchange, 2026-11-21), then flattened in list order as before.
      const perTalk = await Promise.all((await graph.arrivals.incoming()).map(async (talkId): Promise<Delivery[]> => {
        const found: Delivery[] = [];
        const shown = await store.get(shownSoul(talkId));
        if (!shown) return found;
        const [talk, times] = await Promise.all([graph.arrivals.read(talkId), arrivalTimes(talkId)]);
        if (!talk) return found;
        const base = appTalkOf(talk as any);
        for (const senderId of talk.senders) {
          const accepted = parseShown(shown[senderId]);
          if (!accepted || !times.has(senderId)) continue;
          let body: Record<string, any> = base;
          if (accepted.omit?.length) {
            const trimmed = filterTalkForRecipient(base as any, new Set(accepted.omit));
            if (!trimmed) continue;
            body = trimmed.filtered as Record<string, any>;
          }
          found.push({ talkId, senderId, senderName: accepted.name, when: times.get(senderId)!, talkData: { ...body, id: talkId, authorId: senderId, authorName: accepted.name } });
        }
        return found;
      }));
      const deliveries = perTalk.flat();
      // Oldest first, so each row ends on its latest delivery.
      deliveries.sort((a, b) => a.when - b.when);
      const rows = new Map<string, IncomingTalkClusterWire>();
      for (const delivery of deliveries) {
        const key = buildTalkIdentityKey(delivery.talkData);
        rows.set(key, mergeIncomingTalkCluster(rows.get(key), { ...delivery, now: new Date(delivery.when) }));
      }
      return [...rows.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)).slice(0, maxRows);
    },
  };
}

export type IncomingList = ReturnType<typeof createIncomingList>;
