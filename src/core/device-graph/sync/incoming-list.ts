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
import {
  DEFAULT_INCOMING_TALK_CLUSTER_MAX_SLOTS,
  mergeIncomingTalkCluster,
  type IncomingTalkClusterWire,
} from '../../../shared/peer-talk-delivery';
import { filterTalkForRecipient } from '../../../shared/tag-identity';
import { talkArrivalContext, type TalkArrivalContext } from '../arrivals';
import type { DeviceGraph } from '../device-graph';
import { linkSoul, type GraphNode, type NodeStore } from '../node-store';
import { graphSouls } from '../talk-structure';
import { appTalkOf } from './graph-host';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** How many Talks `undecided` looks at side by side. */
const UNDECIDED_LOOKS_AT_ONCE = 40;

type Shown = { name: string; omit?: string[] };
/** One sender's Talk on the list, and the row it makes on its own (named by the Talk's content). */
type Delivery = { talkId: string; talkData: Record<string, unknown>; senderId: string; senderName: string; when: number; row: IncomingTalkClusterWire };
export type UndecidedTalkArrival = {
  talkId: string;
  from: string;
  talk: Record<string, unknown>;
  when: number;
  context?: TalkArrivalContext;
};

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

  /** Each sender's latest arrival of this Talk. */
  async function arrivals(talkId: string): Promise<Map<string, GraphNode>> {
    const received = await store.get(souls.index(`received/${talkId}`));
    const out = new Map<string, GraphNode>();
    await Promise.all(Object.entries(received || {}).map(async ([userId, value]) => {
      const soul = linkSoul(value);
      const arrival = soul ? await store.get(soul) : null;
      if (arrival && !arrival.ignored) out.set(userId, arrival);
    }));
    return out;
  }

  /**
   * What the last `rows()` built for each Talk, and the records it follows from: who sent it, whom I
   * accepted it from, whether it was deleted. All the rest of an arrived Talk (the arrival, the
   * version, its structure) is written once, so while these three are the same, so is the result.
   * Reading and naming all 1,300 Talks again for each refresh kept a tablet's node busy for seconds,
   * and moved every other record out of the RAM copy (2026-12-24).
   */
  const built = new Map<string, { from: string; deliveries: Delivery[] }>();

  async function deliveriesOf(talkId: string): Promise<Delivery[]> {
    const shown = await store.get(shownSoul(talkId));
    if (!shown) return [];
    const from = JSON.stringify([shown, ...await Promise.all([store.get(souls.index(`received/${talkId}`)), store.get(souls.index(`deleted/${talkId}`))])]);
    const known = built.get(talkId);
    if (known?.from === from) return known.deliveries;
    const [talk, latest] = await Promise.all([graph.arrivals.read(talkId), arrivals(talkId)]);
    if (!talk) return [];
    const base = appTalkOf(talk as any);
    const deliveries: Delivery[] = [];
    let whole = true;
    for (const senderId of talk.senders) {
      const accepted = parseShown(shown[senderId]);
      if (!accepted) continue;
      const arrival = latest.get(senderId);
      if (!arrival) { whole = false; continue; }
      let body: Record<string, any> = base;
      if (accepted.omit?.length) {
        const trimmed = filterTalkForRecipient(base as any, new Set(accepted.omit));
        if (!trimmed) continue;
        body = trimmed.filtered as Record<string, any>;
      }
      const delivery = { talkId, senderId, senderName: accepted.name, when: Number(arrival.when) || 0, talkData: { ...body, id: talkId, authorId: senderId, authorName: accepted.name } };
      deliveries.push({ ...delivery, row: mergeIncomingTalkCluster(null, { ...delivery, now: new Date(delivery.when) }) });
    }
    if (whole) built.set(talkId, { from, deliveries });
    return deliveries;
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
     * `exclude`: arrivals (`talkId|from|when`) the caller has handled, so older ones get a turn.
     */
    async undecided(limit = 50, exclude: string[] = []): Promise<UndecidedTalkArrival[]> {
      if (limit <= 0) return [];
      const skip = new Set(exclude);
      const look = async (talkId: string) => {
        const [shown, received] = await Promise.all([store.get(shownSoul(talkId)), store.get(souls.index(`received/${talkId}`))]);
        // On the list from everyone who sent it, as nearly all are: nothing more to read.
        if (Object.entries(received || {}).every(([from, arrival]) => !linkSoul(arrival) || parseShown(shown?.[from]))) return [];
        const [declined, deleted, latest] = await Promise.all([
          store.get(declinedSoul(talkId)), store.get(souls.index(`deleted/${talkId}`)), arrivals(talkId),
        ]);
        if (linkSoul(deleted?.ev)) return [];
        return [...latest.entries()].flatMap(([from, arrival]) => {
          const when = Number(arrival.when) || 0;
          const version = linkSoul(arrival.re);
          if (!version?.startsWith(souls.event('')) || parseShown(shown?.[from]) || Number(declined?.[from]) >= when) return [];
          if (skip.has(`${talkId}|${from}|${when}`)) return [];
          return [{ talkId, from, when, versionId: version.slice(souls.event('').length), rawContext: arrival.offerContext }];
        });
      };
      // A few Talks at a time, and one that cannot be read does not hide the others: with 1,300
      // Talks, 5,200 reads at once during a phone's start-up always held one storage gave up on
      // (2026-12-22). What was not read is an error only when nothing else was found.
      const found: Awaited<ReturnType<typeof look>> = [];
      let unread: unknown;
      const talkIds = await graph.arrivals.incoming();
      for (let i = 0; i < talkIds.length; i += UNDECIDED_LOOKS_AT_ONCE) {
        await Promise.all(talkIds.slice(i, i + UNDECIDED_LOOKS_AT_ONCE).map((talkId) =>
          look(talkId).then((rows) => { found.push(...rows); }, (error) => { unread = error; })));
      }
      const selected = found.sort((a, b) => b.when - a.when).slice(0, limit);
      const results = await Promise.all(selected.map(async ({ talkId, from, when, versionId, rawContext }) => {
        const talk = await graph.talks.readVersion(talkId, versionId).catch((error) => { unread = error; return undefined; });
        if (!talk) return undefined;
        let context: TalkArrivalContext | undefined;
        if (typeof rawContext === 'string') {
          try { context = talkArrivalContext(JSON.parse(rawContext)); } catch { /* older or damaged context */ }
        }
        return { talkId, from, when, talk: appTalkOf(talk), ...(context ? { context } : {}) };
      }));
      const read = results.filter((arrival) => arrival !== undefined);
      if (unread && !read.length) throw unread;
      return read;
    },

    /** The app refused this arrival: it is decided, until the sender's next arrival of it. */
    async decline(talkId: string, senderId: string, when = Date.now()): Promise<void> {
      await store.put(declinedSoul(talkId), { [senderId]: when });
    },

    /** The list, newest row last-updated first, at most `maxRows` rows. */
    async rows(): Promise<IncomingTalkClusterWire[]> {
      // Each arrived Talk is read side by side (one after another this took 15–37 s on a phone
      // mid-exchange, 2026-11-21), then flattened in list order as before.
      const talkIds = await graph.arrivals.incoming();
      const perTalk = await Promise.all(talkIds.map(deliveriesOf));
      if (built.size > talkIds.length) {
        const listed = new Set(talkIds);
        for (const talkId of built.keys()) if (!listed.has(talkId)) built.delete(talkId);
      }
      const deliveries = perTalk.flat();
      // Oldest first, so each row ends on its latest delivery.
      deliveries.sort((a, b) => a.when - b.when);
      const rows = new Map<string, IncomingTalkClusterWire>();
      for (const delivery of deliveries) {
        const key = delivery.row.identityKey;
        const row = rows.get(key);
        rows.set(key, row ? mergeIncomingTalkCluster(row, { ...delivery, now: new Date(delivery.when) }) : { ...delivery.row });
      }
      return [...rows.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)).slice(0, maxRows);
    },
  };
}

export type IncomingList = ReturnType<typeof createIncomingList>;
