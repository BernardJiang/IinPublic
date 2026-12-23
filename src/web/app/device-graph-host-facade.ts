import type { CoreRequest } from '../../core/protocol';
import type { GraphConversationMessage, GraphTabSnapshot } from '../../core/device-graph/sync/graph-host';
import type { CoreRequester } from '../services/node-core-link';
import type { CoreChangeSource } from '../../core/core-runtime';

export interface TalkStatsView {
  responses: number;
  matches: number;
  ignores: number;
  knownResponders?: number;
  /** Local receipt times are missing on legacy responses. */
  latestObservedAt?: number;
  unknownReceiptCount?: number;
}

export interface DeviceGraphHostFacadePorts {
  applyTabSnapshot(snapshot: GraphTabSnapshot): void;
  onHostReset?(): void;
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
    catch (error) { this.ports.log?.(`[delivery] device core write failed: ${request.name}`, error); }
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
    if (talkIds.length === 0) return {};
    const requester = this.requester;
    let outcomes: Record<string, Record<string, string>> = {};
    if (requester) {
      try { outcomes = await requester({ name: 'graph.outcomes', talkIds }); }
      catch (error) { this.ports.log?.('[graph] Talk stats read failed', error); }
    }
    let records: Record<string, Record<string, { receivedAt?: string }>> | null = null;
    const answeredIds = talkIds.filter((talkId) => Object.keys(outcomes[talkId] ?? {}).length > 0);
    if (requester && answeredIds.length) {
      try { records = await requester({ name: 'graph.outcomeRecords', talkIds: answeredIds }); }
      catch { /* Older hosts do not support receipt times. */ }
    }
    if (generation !== this.statsGeneration) return null;
    const stats: Record<string, TalkStatsView> = Object.fromEntries(talkIds.map((talkId) => {
      const rows = Object.values(outcomes[talkId] ?? {});
      const receiptTimes = Object.keys(outcomes[talkId] ?? {})
        .map((responderId) => records?.[talkId]?.[responderId])
        .map((record) => typeof record?.receivedAt === 'string' ? Date.parse(record.receivedAt) : NaN)
        .filter((value) => Number.isFinite(value) && value > 0);
      return [talkId, {
        responses: rows.length,
        matches: rows.filter((outcome) => outcome === 'matched').length,
        ignores: rows.filter((outcome) => outcome === 'ignored').length,
        ...(Object.prototype.hasOwnProperty.call(outcomes, talkId) ? { knownResponders: rows.length } : {}),
        ...(records && rows.length ? {
          unknownReceiptCount: Math.max(0, rows.length - receiptTimes.length),
          ...(receiptTimes.length ? { latestObservedAt: Math.max(...receiptTimes) } : {}),
        } : {}),
      }];
    }));
    // Continue incomplete samples in bounded pages, without delaying the first render. Each
    // update retains the incomplete label until every responder's record has been examined.
    const pending = records && requester && onProgress
      ? answeredIds.filter((id) => Object.keys(records?.[id] ?? {}).length < Object.keys(outcomes[id] ?? {}).length)
      : [];
    if (pending.length && requester && onProgress) {
      setTimeout(() => {
        void (async () => {
          const queue = pending.map((talkId) => {
            const seen = new Set<string>();
            for (const [id, record] of Object.entries(records?.[talkId] ?? {})) {
              const when = typeof record.receivedAt === 'string' ? Date.parse(record.receivedAt) : NaN;
              if (Object.prototype.hasOwnProperty.call(outcomes[talkId] ?? {}, id) && Number.isFinite(when) && when > 0) seen.add(id);
            }
            const ids = Object.keys(outcomes[talkId] ?? {}).filter((id) => !Object.prototype.hasOwnProperty.call(records?.[talkId] ?? {}, id)).sort();
            return { talkId, ids, offset: 0, latest: stats[talkId]?.latestObservedAt ?? 0, seen };
          });
          while (queue.length) {
              const state = queue.shift()!;
              const { talkId, seen } = state;
              if (generation !== this.statsGeneration) return;
              const responderIds = state.ids.slice(state.offset, state.offset + 100);
              let page: Record<string, { receivedAt?: string }>;
              try { page = await requester({ name: 'graph.outcomeRecordsFor', talkId, responderIds }); }
              catch { return; } // A previously installed host may not support paging.
              if (generation !== this.statsGeneration || !page || Array.isArray(page) || typeof page !== 'object') return;
              for (const [id, record] of Object.entries(page)) {
                if (!Object.prototype.hasOwnProperty.call(outcomes[talkId] ?? {}, id)) continue;
                const when = typeof record.receivedAt === 'string' ? Date.parse(record.receivedAt) : NaN;
                if (Number.isFinite(when) && when > 0) { seen.add(id); state.latest = Math.max(state.latest, when); }
              }
              const previous = stats[talkId];
              if (!previous) continue;
              stats[talkId] = { ...previous, latestObservedAt: state.latest, unknownReceiptCount: Math.max(0, previous.responses - seen.size) };
              onProgress({ ...stats });
              state.offset += responderIds.length;
              if (state.offset < state.ids.length) queue.push(state);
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
