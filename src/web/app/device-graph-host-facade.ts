import type { CoreRequest } from '../../core/protocol';
import type { GraphConversationMessage, GraphTabSnapshot } from '../../core/device-graph/sync/graph-host';
import type { CoreRequester } from '../services/node-core-link';
import type { CoreChangeSource } from '../../core/core-runtime';
import type { TalkOfferCursor, TalkResultActivity, TalkStatsView } from '../../shared/talk-stats';
import { noteFailedWrite } from '../services/storage-full';
import type { OutcomeRecord } from '../../core/device-graph/exchanged';

function observeReceipt(stats: TalkStatsView, responderId: string, record: OutcomeRecord): boolean {
  const when = typeof record.receivedAt === 'string' ? Date.parse(record.receivedAt) : NaN;
  if (!Number.isFinite(when) || when <= 0) return false;
  const key = JSON.stringify([responderId, record.responseId, record.version]);
  if (when > (stats.latestObservedAt ?? 0)) {
    stats.latestObservedAt = when;
    stats.latestObservedKeys = [key];
  } else if (when === stats.latestObservedAt) {
    (stats.latestObservedKeys ??= []).push(key);
  }
  return true;
}

export interface DeviceGraphHostFacadePorts {
  applyTabSnapshot(snapshot: GraphTabSnapshot): void;
  onHostReset?(): void;
  excludedResponders?(): ReadonlySet<string>;
  log?(message: string, error?: unknown): void;
  repeatGapMs?: number;
}

/** Stable web-host access to the optional device core and its live read projections. */
export class DeviceGraphHostFacade {
  private requester: CoreRequester | null = null;
  private tabReading: Promise<void> | null = null;
  private tabNext: Promise<void> | null = null;
  private statsGeneration = 0;
  private stopChanges: (() => void) | null = null;

  constructor(private readonly ports: DeviceGraphHostFacadePorts) {}

  connect(requester: CoreRequester | null, changes?: CoreChangeSource | null): void {
    this.stopChanges?.();
    this.stopChanges = null;
    this.requester = requester;
    this.statsGeneration += 1;
    this.stopChanges = changes?.onCoreChange((change) => {
      if (change.reset) this.ports.onHostReset?.();
      if (change.targets.includes('graphTab') || change.targets.includes('*')) void this.refreshTabSnapshot();
    }) ?? null;
  }

  current(): CoreRequester | null {
    return this.requester;
  }

  async writeDelivery(request: Extract<CoreRequest, { name: 'delivery.putSentResponse' | 'delivery.record' }>): Promise<void> {
    const requester = this.requester;
    if (!requester) {
      this.ports.log?.(`[delivery] device core unavailable, not stored: ${request.name}`);
      return;
    }
    try { await requester(request); }
    catch (error) { this.ports.log?.(`[delivery] device core write failed: ${request.name}`, error); noteFailedWrite(error); }
  }

  async conversationMessages(conversationId: string, limit = 200): Promise<GraphConversationMessage[]> {
    const requester = this.requester;
    if (!requester) return [];
    try { return await requester({ name: 'graph.conversationMessages', conversationId, limit }); }
    catch (error) { this.ports.log?.('[graph] conversation history read failed', error); return []; }
  }

  async deletedAt(talkId: string): Promise<number | null> {
    const requester = this.requester;
    if (!requester) return null;
    try { return await requester({ name: 'graph.deletedAt', talkId }); }
    catch (error) { this.ports.log?.('[graph] retraction read failed', error); return null; }
  }

  async talkStats(talkIds: string[], onProgress?: (stats: Record<string, TalkStatsView>) => void): Promise<Record<string, TalkStatsView> | null> {
    const generation = ++this.statsGeneration;
    return this.readTalkStats(talkIds, () => generation === this.statsGeneration, onProgress);
  }

  /** A Results page can be opened when its Talk is outside the current list filter. */
  async talkResultActivity(
    talkId: string,
    isOpen: () => boolean,
    show: (stats: TalkResultActivity | undefined) => void,
  ): Promise<void> {
    const requester = this.requester;
    const isCurrent = () => isOpen() && requester === this.requester;
    const coverage = requester && this.readOfferCoverage(requester, talkId, isCurrent);
    const publish = async (activity: TalkResultActivity | undefined): Promise<void> => {
      const delivery = await coverage;
      if (!isCurrent()) return;
      if (delivery && 'retracted' in delivery && delivery.retracted) {
        show({ responses: 0, matches: 0, ignores: 0, knownResponders: 0, cohort: {} });
      } else if (activity && delivery && 'versionId' in delivery && Array.isArray(delivery.confirmed)) {
        show({ ...activity, offerCoverage: delivery });
      } else show(activity);
    };
    const stats = await this.readTalkStats([talkId], isCurrent, (page) => { void publish(page[talkId]); }, true);
    if (stats) await publish(stats[talkId]);
  }

  private async readOfferCoverage(request: CoreRequester, talkId: string, isCurrent: () => boolean) {
    const excludedPeers = [...(this.ports.excludedResponders?.() ?? [])];
    const read = (cursor?: TalkOfferCursor) => request({
      name: 'graph.talkOfferCoverage', talkId, excludedPeers, ...(cursor ? { cursor } : {}),
    }).catch(() => null);
    const first = await read();
    if (!first || !('versionId' in first) || !first.next || !Array.isArray(first.confirmed)) return first;
    const confirmed = new Set(first.confirmed);
    let cursor = first.next;
    // Each request checks up to 100 receipts. Bound work even when a public Talk reaches a crowd.
    for (let page = 1; page < 20 && isCurrent(); page += 1) {
      const next = await read(cursor);
      if (next && 'retracted' in next) return next;
      if (!next || next.versionId !== first.versionId) return first;
      for (const peer of next.confirmed) confirmed.add(peer);
      if (!next.next) return { versionId: first.versionId, offered: first.offered, confirmed: [...confirmed] };
      cursor = next.next;
    }
    return { ...first, confirmed: [...confirmed], next: cursor };
  }

  async dashboardActivity(
    talkIds: string[],
    isOpen: () => boolean,
    show: (stats: Record<string, TalkResultActivity>) => void,
  ): Promise<void> {
    const requester = this.requester;
    const isCurrent = () => isOpen() && requester === this.requester;
    const completed = (stats: Record<string, TalkResultActivity>): void => {
      if (isCurrent() && Object.values(stats).every((row) => !row.cohortPending)) show(stats);
    };
    const initial = await this.readTalkStats(talkIds, isCurrent, completed, true);
    if (initial) completed(initial);
  }

  private async readTalkStats(
    talkIds: string[],
    isCurrent: () => boolean,
    onProgress?: (stats: Record<string, TalkResultActivity>) => void,
    includeCohort = false,
  ): Promise<Record<string, TalkResultActivity> | null> {
    if (!isCurrent()) return null;
    if (talkIds.length === 0) return {};
    const requester = this.requester;
    const outcomes: Record<string, Record<string, string>> = {};
    if (requester) {
      for (let offset = 0; offset < talkIds.length && isCurrent(); offset += 50) {
        try { Object.assign(outcomes, await requester({ name: 'graph.outcomes', talkIds: talkIds.slice(offset, offset + 50), forStatistics: true })); }
        catch (error) { this.ports.log?.('[graph] Talk stats read failed', error); }
      }
    }
    if (!isCurrent()) return null;
    const excluded = this.ports.excludedResponders?.();
    if (excluded?.size) for (const [id, rows] of Object.entries(outcomes)) {
      outcomes[id] = Object.fromEntries(Object.entries(rows).filter(([peer]) => !excluded.has(peer)));
    }
    let records: Record<string, Record<string, OutcomeRecord>> | null = null;
    const answeredIds = talkIds.filter((talkId) => Object.keys(outcomes[talkId] ?? {}).length > 0);
    if (requester && answeredIds.length) {
      try { records = await requester({ name: 'graph.outcomeRecords', talkIds: answeredIds.slice(0, 50) }); }
      catch { /* Older hosts do not support receipt times. */ }
    }
    if (!isCurrent()) return null;
    const stats: Record<string, TalkResultActivity> = Object.fromEntries(talkIds.map((talkId) => {
      const rows = Object.values(outcomes[talkId] ?? {});
      const stats: TalkResultActivity = {
        responses: rows.length,
        matches: rows.filter((outcome) => outcome === 'matched').length,
        ignores: rows.filter((outcome) => outcome === 'ignored').length,
        ...(Object.prototype.hasOwnProperty.call(outcomes, talkId) ? { knownResponders: rows.length } : {}),
      };
      const entries = Object.entries(records?.[talkId] ?? {}).filter(([id]) =>
        Object.prototype.hasOwnProperty.call(outcomes[talkId] ?? {}, id));
      const observed = entries.filter(([id, record]) => observeReceipt(stats, id, record)).length;
      if (records && rows.length) stats.unknownReceiptCount = rows.length - observed;
      if (includeCohort && stats.knownResponders !== undefined && (records || !rows.length)) {
        stats.cohort = Object.fromEntries(entries);
        stats.cohortPending = entries.length < rows.length;
      }
      return [talkId, stats];
    }));
    // Continue incomplete samples in bounded pages, without delaying the first render. Each
    // update retains the incomplete label until every responder's record has been examined.
    const pending = records && requester && onProgress
      ? answeredIds.filter((id) => Object.keys(outcomes[id] ?? {}).some((peer) => !Object.prototype.hasOwnProperty.call(records?.[id] ?? {}, peer)))
      : [];
    if (pending.length && requester && onProgress) {
      setTimeout(() => {
        void (async () => {
          const queue = pending.map((talkId) => {
            const ids = Object.keys(outcomes[talkId] ?? {}).filter((id) => !Object.prototype.hasOwnProperty.call(records?.[talkId] ?? {}, id)).sort();
            return { talkId, ids, offset: 0 };
          });
          let lastPublished = Date.now();
          while (queue.length) {
            const state = queue.shift()!;
            const { talkId } = state;
            if (!isCurrent()) return;
            const responderIds = state.ids.slice(state.offset, state.offset + 100);
            let page: Record<string, OutcomeRecord>;
            try { page = await requester({ name: 'graph.outcomeRecordsFor', talkId, responderIds }); }
            catch { page = {}; }
            if (!isCurrent()) return;
            if (!page || Array.isArray(page) || typeof page !== 'object') page = {};
            const previous = stats[talkId];
            if (!previous) continue;
            state.offset += responderIds.length;
            const next = { ...previous, ...(previous.latestObservedKeys ? { latestObservedKeys: [...previous.latestObservedKeys] } : {}) };
            const entries = responderIds.flatMap((id) => Object.prototype.hasOwnProperty.call(page, id) ? [[id, page[id]!] as const] : []);
            const observed = entries.filter(([id, record]) => observeReceipt(next, id, record)).length;
            next.unknownReceiptCount = (previous.unknownReceiptCount ?? 0) - observed;
            if (previous.cohort) {
              next.cohort = { ...previous.cohort, ...Object.fromEntries(entries) };
              next.cohortPending = state.offset < state.ids.length;
            }
            stats[talkId] = next;
            if (state.offset < state.ids.length) queue.push(state);
            if (!queue.length || Date.now() - lastPublished >= 16) {
              lastPublished = Date.now();
              onProgress({ ...stats });
            }
            if (queue.length) await new Promise((resolve) => setTimeout(resolve, 0));
          }
        })().catch((error) => this.ports.log?.('[graph] receipt pagination failed', error));
      }, 0);
    }
    return stats;
  }

  /**
   * One read at a time. Calls made during a read share the next one, which starts after a rest as
   * long as the last read took (5 s at most); each caller waits for the read after its call only, so
   * start-up does not wait for a burst of arrivals to end.
   */
  refreshTabSnapshot(): Promise<void> {
    if (this.tabNext) return this.tabNext;
    if (!this.tabReading) return this.readTabSnapshot();
    const next = this.tabReading.then(() => {
      if (this.tabNext === next) this.tabNext = null;
      return this.readTabSnapshot();
    });
    this.tabNext = next;
    return next;
  }

  /** The read itself; `tabReading` also covers the rest after it. */
  private readTabSnapshot(): Promise<void> {
    const requester = this.requester;
    if (!requester) return Promise.resolve();
    const startedAt = Date.now();
    const read = (async () => {
      try {
        this.ports.applyTabSnapshot(await requester({ name: 'graph.tabSnapshot' }));
      } catch (error) {
        this.ports.log?.('[graph] tab projection refresh failed', error);
      }
    })();
    const reading = read.then(() => new Promise<void>((resolve) => {
      setTimeout(resolve, Math.max(this.ports.repeatGapMs ?? 50, Math.min(5_000, Date.now() - startedAt)));
    })).then(() => { if (this.tabReading === reading) this.tabReading = null; });
    this.tabReading = reading;
    return read;
  }
}
