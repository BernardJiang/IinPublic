import { CORE_COLLECTIONS, type CoreCollection } from './collections';
import type { CoreRequest } from './protocol';

/** A host-owned read model that changed after a core command committed. */
/**
 * How long a wipe waits for requests still running in the old core. A durable outbox write
 * (`domain.execute`) is two storage writes in a row, each waiting up to 8 s for its acknowledgement
 * (`gunGraphStore`), and phone nodes took ~15 s: with 10 s every test reset after a Place or Talk
 * action failed (phone-path, test:all 2026-12-14).
 */
export const CORE_SETTLE_WAIT_MS = 25_000;

export type CoreChangeTarget =
  | '*'
  | `collection:${CoreCollection}`
  | 'exchangeState'
  | 'graphTab'
  | 'answerHistory'
  | 'domainState';

/**
 * Monotonic within one core-host lifetime. Consumers treat `reset` as an instruction to discard
 * cached host views and read every snapshot again; it is deliberately safe across host restarts,
 * where the revision counter starts over.
 */
export type CoreChange = {
  revision: number;
  targets: CoreChangeTarget[];
  reset?: boolean;
};

export interface CoreChangeSource {
  onCoreChange(listener: (change: CoreChange) => void): () => void;
}

/** In-process policy supplied by the peer host, never deserialized from a core request. */
export type CoreBroadcastGuard = (peerId: string) => boolean;

export type CoreHandler = ((request: CoreRequest, broadcastGuard?: CoreBroadcastGuard) => Promise<unknown>) & {
  wakePull?: () => void;
  /** Refuse queued durable work before an erase (`DomainCommandKernel.close`). */
  quiesce?: () => void;
  /** Undo `quiesce` when the erase gives up. */
  resume?: () => void;
  dispose?: () => void;
};

const GRAPH_WRITES = new Set<CoreRequest['name']>([
  'response.commit',
  'graph.identity',
  'graph.open',
  'graph.close',
  'graph.hear',
  'graph.offer',
  'graph.offerMany',
  'graph.broadcastOn',
  'graph.recordOutcome',
  'graph.retract',
  'graph.answer',
  'graph.acceptArrival',
  'graph.declineArrival',
  'graph.pass',
  'graph.recordAnswers',
  'graph.forgetAnswers',
  'graph.importRemembered',
  'graph.changeRemembered',
  'graph.sendMessage',
  'graph.recordMessages',
  'graph.recordEncounter',
  'graph.recordVisit',
  'graph.recordNearbyScope',
  'graph.recordConversation',
  'deviceGraph.redact',
]);

const EXCHANGE_WRITES = new Set<CoreRequest['name']>([
  'response.commit',
  'exchanges.upsert',
  'exchanges.removePeers',
  'graph.offer',
  'graph.offerMany',
  'graph.broadcastOn',
  'graph.acceptArrival',
  'graph.recordOutcome',
  'graph.retract',
  'graph.answer',
  'graph.recordAnswers',
  'graph.forgetAnswers',
]);

const ANSWER_HISTORY_WRITES = new Set<CoreRequest['name']>([
  'graph.identity',
  'graph.answer',
  'graph.recordAnswers',
  'graph.forgetAnswers',
  'graph.retract',
  'deviceGraph.redact',
]);

/** Read models invalidated by a successfully completed request. */
export function coreChangeTargets(request: CoreRequest): CoreChangeTarget[] {
  const targets = new Set<CoreChangeTarget>();
  if (request.name === 'collection.upsert' || request.name === 'collection.remove') {
    if ((CORE_COLLECTIONS as readonly string[]).includes(request.collection)) {
      targets.add(`collection:${request.collection as CoreCollection}`);
    }
  }
  if (EXCHANGE_WRITES.has(request.name)) targets.add('exchangeState');
  if (GRAPH_WRITES.has(request.name)) targets.add('graphTab');
  if (ANSWER_HISTORY_WRITES.has(request.name)) targets.add('answerHistory');
  if (request.name === 'domain.execute' || request.name === 'domain.pending' || request.name === 'domain.ack') {
    targets.add('domainState');
  }
  return [...targets];
}

/**
 * The common worker/native wrapper around the core handler. It is the single authority for
 * post-commit invalidations, so a browser tab and a native WebView observe the same semantics.
 */
export class CoreRuntime implements CoreChangeSource {
  private revision = 0;
  private readonly listeners = new Set<(change: CoreChange) => void>();
  private readonly inFlight = new Map<Promise<unknown>, string>();
  /**
   * An erase has begun: nothing new starts. A `graph.pull` that was woken for it came straight back and held
   * it up for its whole wait, 20 s (BUG-64).
   */
  private closing = false;

  constructor(private handler: CoreHandler) {}

  request = async (request: CoreRequest, broadcastGuard?: CoreBroadcastGuard): Promise<unknown> => {
    if (this.closing) throw new Error('device erase in progress');
    const pending = this.handler(request, broadcastGuard);
    this.inFlight.set(pending, String(request?.name ?? '?'));
    try {
      const result = await pending;
      const targets = coreChangeTargets(request);
      if (targets.length) this.emit({ revision: ++this.revision, targets });
      return result;
    } finally {
      this.inFlight.delete(pending);
    }
  };

  /**
   * Resolves once every request already started has finished (or failed), or after `timeoutMs`.
   * A device wipe waits for it: a write still running in the old core landed after the wipe and
   * the next user's core read the previous user back (phone-path/14 after /13 under test:all load).
   */
  async settled(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (this.inFlight.size > 0) {
      const left = deadline - Date.now();
      if (left <= 0) return false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...this.inFlight.keys()]),
        new Promise((resolve) => { timer = setTimeout(resolve, left); }),
      ]);
      if (timer) clearTimeout(timer);
    }
    return true;
  }

  /** The names of the requests still running (for the erase timeout message). */
  pendingNames(): string[] { return [...this.inFlight.values()]; }

  /** Stop a long poll from delaying erase. No write is cancelled. */
  wakePull(): void { this.handler.wakePull?.(); }

  /** Before an erase: new requests and queued durable work are refused, so only the running writes are waited for. */
  quiesce(): void { this.closing = true; this.handler.quiesce?.(); }

  /** The erase gave up: the same core takes work again. */
  resume(): void { this.closing = false; this.handler.resume?.(); }

  /** Called only after draining requests, before deleting the host's backing files. */
  retire(): void {
    this.handler.dispose?.();
    this.handler = async () => { throw new Error('device core retired'); };
  }

  replace(handler: CoreHandler): void {
    if (handler !== this.handler) this.handler.dispose?.();
    this.handler = handler;
    this.closing = false;
    this.emit({ revision: ++this.revision, targets: ['*'], reset: true });
  }

  snapshotReset(): CoreChange {
    return { revision: this.revision, targets: ['*'], reset: true };
  }

  onCoreChange(listener: (change: CoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(change: CoreChange): void {
    for (const listener of this.listeners) listener(change);
  }
}
