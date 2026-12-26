import type { GraphStore } from './graph-store';

export const DOMAIN_COMMANDS_PATH = 'local/domainCommands';
export const DOMAIN_INTENTS_PATH = 'local/domainIntents';

export type DomainIntentDraft =
  | { kind: 'mailbox.deliver'; recipientId: string; envelope: Record<string, unknown> }
  | { kind: 'mesh.deliver'; recipientIds: string[]; frame: Record<string, unknown> }
  | { kind: 'content.fetch'; cid: string; sourceUserId: string; context?: Record<string, unknown> }
  | { kind: 'nearby.apply'; action: 'start' | 'stop' | 'refresh'; identityKey?: string };

export type DomainCommand = {
  version: 1;
  commandId: string;
  aggregateId: string;
  kind: 'stage-effects';
  intents: DomainIntentDraft[];
  result?: Record<string, unknown>;
};

export type DomainIntentState = 'pending' | 'in-flight' | 'succeeded' | 'abandoned';

export type DomainIntent = DomainIntentDraft & {
  version: 1;
  intentId: string;
  commandId: string;
  index: number;
  state: DomainIntentState;
  attempts: number;
  availableAt: number;
  leaseOwner?: string;
  leaseUntil?: number;
  lastError?: string;
  /** Added for new intents; older records may not have a trustworthy creation time. */
  createdAt?: string;
  updatedAt: string;
};

export type DomainExecuteResult = {
  commandId: string;
  replayed: boolean;
  intentIds: string[];
  result: Record<string, unknown>;
};

export type DomainIntentReceipt = {
  intentId: string;
  consumerId: string;
  outcome: 'succeeded' | 'retry' | 'abandoned';
  error?: string;
  retryAt?: number;
};

/** Aggregate-only local diagnostics; no intent payloads, errors, owner names or identifiers. */
export type DomainDiagnostics = {
  scanned: number;
  truncated: boolean;
  states: Record<DomainIntentState, number>;
  activeLeases: number;
  expiredLeases: number;
  distinctLeaseOwners: number;
  maxAttempts: number;
  oldestPendingAgeMs: number | null;
  unknownPendingAgeCount: number;
  oldestPendingSinceUpdateMs: number | null;
  /** Optional for older hosts; counts only within the bounded scan, without identifiers. */
  invalidRecords?: { uncommitted: number; mismatched: number };
  errors: { timeout: number; network: number; other: number };
};

type CommandRecord = {
  version: 1;
  commandId: string;
  aggregateId: string;
  kind: DomainCommand['kind'];
  inputHash: string;
  inputJson: string;
  state: 'ready' | 'completed';
  intentIds: string[];
  result: Record<string, unknown>;
  updatedAt: string;
};

/**
 * A finished command answers a repeat of itself for a day, then it goes, a few with each look for work. They all
 * stayed until 2026-12-26 (BUG-7), a Talk or message twice each, and every look, three a minute, read them all.
 */
const FINISHED_KEPT_MS = 24 * 60 * 60_000;
const FINISHED_REMOVED_AT_ONCE = 20;

const encoded = (value: string): string => encodeURIComponent(value);
const commandPath = (commandId: string): string => `${DOMAIN_COMMANDS_PATH}/${encoded(commandId)}`;
const intentPath = (intentId: string): string => `${DOMAIN_INTENTS_PATH}/${encoded(intentId)}`;

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => [key, stable(entry)]));
}

export function canonicalDomainJson(value: unknown): string {
  // Canonicalize the form that will actually survive a graph write. Structured-clone callers
  // can supply Dates; sorting object properties first would turn those values into empty objects.
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new Error('domain value is not JSON serializable');
  return JSON.stringify(stable(JSON.parse(serialized)));
}

/** A compact corruption/deduplication fingerprint; equality also checks the canonical input JSON. */
function fingerprint(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const isFinished = (state: DomainIntentState): boolean => state === 'succeeded' || state === 'abandoned';

function decode<T>(node: Record<string, unknown> | null): T | null {
  if (!node || typeof node.json !== 'string') return null;
  try { return JSON.parse(node.json) as T; }
  catch { return null; }
}

const intentMetadata = new Set([
  'version', 'intentId', 'commandId', 'index', 'state', 'attempts', 'availableAt',
  'leaseOwner', 'leaseUntil', 'lastError', 'createdAt', 'updatedAt',
]);

/** Only a committed command can authorize this exact persisted effect. */
function matchesCommittedIntent(command: CommandRecord, intent: DomainIntent): boolean {
  if (command.version !== 1 || command.commandId !== intent.commandId
    || !Array.isArray(command.intentIds) || !Number.isInteger(intent.index) || intent.index < 0
    || command.intentIds[intent.index] !== intent.intentId) return false;
  try {
    const input = JSON.parse(command.inputJson) as DomainCommand;
    const expected = Array.isArray(input.intents) ? input.intents[intent.index] : undefined;
    if (!expected || typeof expected !== 'object') return false;
    const draft = Object.fromEntries(Object.entries(intent).filter(([key]) => !intentMetadata.has(key)));
    return canonicalDomainJson(draft) === canonicalDomainJson(expected);
  } catch {
    return false;
  }
}

function assertId(name: string, value: string): void {
  if (!/^[A-Za-z0-9._:@/-]{1,240}$/.test(value)) throw new Error(`${name} is invalid`);
}

function assertCommand(command: DomainCommand): void {
  if (command?.version !== 1 || command.kind !== 'stage-effects') throw new Error('unsupported domain command');
  assertId('commandId', command.commandId);
  assertId('aggregateId', command.aggregateId);
  if (!Array.isArray(command.intents) || command.intents.length > 500) throw new Error('domain command intents are invalid');
}

/** Durable idempotent commands plus leased external-effect intents. */
export class DomainCommandKernel {
  private readonly lanes = new Map<string, Promise<unknown>>();
  private claimLane: Promise<unknown> = Promise.resolve();
  private readonly claimCursors = new Map<string, string>();
  /** Intents known to be finished, by storage key, and since when: a look for work does not read them again. */
  private readonly finished = new Map<string, number>();
  private removing: Promise<void> | null = null;
  /** Set while the device erases: queued work that has not started is refused (`close`). */
  private closed = false;

  constructor(private readonly store: GraphStore, private readonly now: () => number = Date.now) {}

  async diagnostics(limit = 500): Promise<DomainDiagnostics> {
    const bounded = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.floor(limit))) : 500;
    const keys = (await this.store.childKeys(DOMAIN_INTENTS_PATH)).sort();
    const at = this.now();
    const result: DomainDiagnostics = {
      scanned: 0, truncated: keys.length > bounded,
      states: { pending: 0, 'in-flight': 0, succeeded: 0, abandoned: 0 },
      activeLeases: 0, expiredLeases: 0, distinctLeaseOwners: 0, maxAttempts: 0,
      oldestPendingAgeMs: null, unknownPendingAgeCount: 0, oldestPendingSinceUpdateMs: null,
      invalidRecords: { uncommitted: 0, mismatched: 0 },
      errors: { timeout: 0, network: 0, other: 0 },
    };
    const owners = new Set<string>();
    for (const key of keys.slice(0, bounded)) {
      const intent = decode<DomainIntent>(await this.store.get(`${DOMAIN_INTENTS_PATH}/${key}`));
      if (!intent || intent.version !== 1 || !Object.prototype.hasOwnProperty.call(result.states, intent.state)) continue;
      const command = await this.readCommand(intent.commandId);
      if (!command) { result.invalidRecords!.uncommitted += 1; continue; }
      if (!matchesCommittedIntent(command, intent)) { result.invalidRecords!.mismatched += 1; continue; }
      result.scanned += 1;
      result.states[intent.state] += 1;
      result.maxAttempts = Math.max(result.maxAttempts, Number(intent.attempts) || 0);
      if (intent.state === 'in-flight') {
        if (Number(intent.leaseUntil ?? 0) > at) {
          result.activeLeases += 1;
          if (intent.leaseOwner) owners.add(intent.leaseOwner);
        } else result.expiredLeases += 1;
      }
      if (intent.state === 'pending' || intent.state === 'in-flight') {
        const created = intent.createdAt ? Date.parse(intent.createdAt) : NaN;
        if (Number.isFinite(created)) result.oldestPendingAgeMs = Math.max(result.oldestPendingAgeMs ?? 0, Math.max(0, at - created));
        else result.unknownPendingAgeCount += 1;
        const updated = Date.parse(intent.updatedAt);
        if (Number.isFinite(updated)) result.oldestPendingSinceUpdateMs = Math.max(result.oldestPendingSinceUpdateMs ?? 0, Math.max(0, at - updated));
      }
      if (intent.lastError) {
        const category = /timed?\s*out|timeout/i.test(intent.lastError) ? 'timeout'
          : /network|offline|connection|fetch/i.test(intent.lastError) ? 'network' : 'other';
        result.errors[category] += 1;
      }
    }
    result.distinctLeaseOwners = owners.size;
    return result;
  }

  execute(command: DomainCommand, initialLease?: { consumerId: string; leaseMs: number }): Promise<DomainExecuteResult> {
    assertCommand(command);
    if (initialLease) {
      assertId('consumerId', initialLease.consumerId);
      if (!Number.isFinite(initialLease.leaseMs)) throw new Error('leaseMs is invalid');
    }
    const inputJson = canonicalDomainJson(command);
    // The ready record and every intent must describe the same snapshot, including JSON types.
    const persistedCommand = JSON.parse(inputJson) as DomainCommand;
    // A new ID can cost 1.5 s to confirm absent on IndexedDB. Overlap those lookups, but
    // only after earlier users of the same ID (even on other aggregates) have finished.
    // Reserve both lanes now. Even a failed lookup must wait its turn before releasing them.
    const aggregate = `aggregate:${command.aggregateId}`;
    const id = `command:${command.commandId}`;
    const lookup = this.afterLane(id).then(() => { this.assertOpen(); return this.readCommand(command.commandId); });
    const work = Promise.allSettled([lookup, this.afterLane(aggregate)]).then(([existing]) => {
      if (existing.status === 'rejected') throw existing.reason;
      this.assertOpen();
      return this.executeInLane(persistedCommand, inputJson, existing.value, initialLease);
    });
    this.trackLane(aggregate, work);
    this.trackLane(id, work);
    return work;
  }

  private async executeInLane(command: DomainCommand, inputJson: string, existing: CommandRecord | null, initialLease?: { consumerId: string; leaseMs: number }): Promise<DomainExecuteResult> {
    const inputHash = fingerprint(inputJson);
    if (existing) {
      if (existing.inputHash !== inputHash || existing.inputJson !== inputJson) {
        throw new Error(`domain command id reused with different input: ${command.commandId}`);
      }
      if (existing.state === 'ready') await this.completeCommandIfReady(existing, this.now());
      return {
        commandId: existing.commandId,
        replayed: true,
        intentIds: existing.intentIds,
        result: existing.result,
      };
    }

    const timestamp = new Date(this.now()).toISOString();
    const intents: DomainIntent[] = command.intents.map((draft, index) => ({
      ...draft,
      version: 1,
      intentId: `${command.commandId}:${index}`,
      commandId: command.commandId,
      index,
      state: initialLease ? 'in-flight' : 'pending',
      attempts: initialLease ? 1 : 0,
      ...(initialLease ? { leaseOwner: initialLease.consumerId, leaseUntil: this.now() + Math.max(1_000, Math.min(600_000, initialLease.leaseMs)) } : {}),
      availableAt: this.now(),
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
    // Intents are inert until their ready command record exists. A crash between these writes and
    // the command write leaves harmless records that the same idempotent retry overwrites.
    const writes = await Promise.allSettled(intents.map((intent) => this.writeIntent(intent)));
    const failed = writes.find((write): write is PromiseRejectedResult => write.status === 'rejected');
    if (failed) throw failed.reason;
    const record: CommandRecord = {
      version: 1,
      commandId: command.commandId,
      aggregateId: command.aggregateId,
      kind: command.kind,
      inputHash,
      inputJson,
      state: intents.length ? 'ready' : 'completed',
      intentIds: intents.map((intent) => intent.intentId),
      result: command.result ?? {},
      updatedAt: timestamp,
    };
    await this.writeCommand(record);
    return { commandId: command.commandId, replayed: false, intentIds: record.intentIds, result: record.result };
  }

  /** Claims ready work in one serialized pass so concurrent windows never receive the same lease. */
  pending(input: {
    consumerId: string;
    limit?: number;
    leaseMs?: number;
    now?: number;
    intentId?: string;
    kinds?: DomainIntentDraft['kind'][];
    commandPrefix?: string;
  }): Promise<DomainIntent[]> {
    assertId('consumerId', input.consumerId);
    if (input.intentId) assertId('intentId', input.intentId);
    const work = this.claimLane.catch(() => undefined).then(() => this.claimPending(input));
    this.claimLane = work;
    return work;
  }

  private async claimPending(input: {
    consumerId: string;
    limit?: number;
    leaseMs?: number;
    now?: number;
    intentId?: string;
    kinds?: DomainIntentDraft['kind'][];
    commandPrefix?: string;
  }): Promise<DomainIntent[]> {
    const at = input.now ?? this.now();
    const limit = Math.max(1, Math.min(100, input.limit ?? 20));
    const leaseMs = Math.max(1_000, Math.min(10 * 60_000, input.leaseMs ?? 60_000));
    const claimed: DomainIntent[] = [];
    let keys = input.intentId
      ? [encoded(input.intentId)]
      : (await this.store.childKeys(DOMAIN_INTENTS_PATH)).sort();
    // Each adapter's kind filter gets a bounded cursor. Otherwise another adapter can reset its
    // progress, or repeatedly retrying the first batch can starve later ready work indefinitely.
    const cursorKey = input.kinds?.length
      ? (['mailbox.deliver', 'mesh.deliver', 'content.fetch', 'nearby.apply'] as const)
        .filter((kind) => input.kinds!.includes(kind)).join('|')
      : '*';
    const cursor = this.claimCursors.get(cursorKey);
    if (!input.intentId && cursor) {
      const start = keys.findIndex((key) => key > cursor);
      if (start > 0) keys = [...keys.slice(start), ...keys.slice(0, start)];
    }
    for (const key of keys) {
      if (claimed.length >= limit) break;
      if (this.finished.has(key)) continue;
      const candidate = decode<DomainIntent>(await this.store.get(`${DOMAIN_INTENTS_PATH}/${key}`));
      if (!candidate || candidate.version !== 1) continue;
      if (isFinished(candidate.state)) { this.finished.set(key, Date.parse(candidate.updatedAt) || at); continue; }
      if (input.kinds?.length && !input.kinds.includes(candidate.kind)) continue;
      if (input.commandPrefix && !candidate.commandId.startsWith(input.commandPrefix)) continue;
      if (candidate.state !== 'pending'
        && !(candidate.state === 'in-flight' && Number(candidate.leaseUntil ?? 0) <= at)) continue;
      const next = await this.inLane(`command:${candidate.commandId}`, async () => {
        // An acknowledgment can complete while the scan waits for its command lane.
        const intent = await this.readIntent(candidate.intentId);
        if (!intent || intent.version !== 1) return null;
        const available = intent.state === 'pending'
          || (intent.state === 'in-flight' && Number(intent.leaseUntil ?? 0) <= at);
        if (!available || intent.availableAt > at) return null;
        const command = await this.readCommand(intent.commandId);
        // A failed earlier write may leave extra intents behind. A subsequent command
        // with the same ID can only authorize the intents in its committed record.
        if (!command || command.state !== 'ready' || !matchesCommittedIntent(command, intent)) return null;
        const leased: DomainIntent = {
          ...intent,
          state: 'in-flight',
          attempts: intent.attempts + 1,
          leaseOwner: input.consumerId,
          leaseUntil: at + leaseMs,
          updatedAt: new Date(at).toISOString(),
        };
        await this.writeIntent(leased);
        return leased;
      });
      if (next) {
        claimed.push(next);
        if (!input.intentId) this.claimCursors.set(cursorKey, key);
      }
    }
    if (!input.intentId) void this.removeFinished();
    return claimed;
  }

  /** Drops commands that finished long ago; nobody waits for it, and what fails is tried again by a later look. */
  removeFinished(): Promise<void> {
    this.removing ??= this.removeSomeFinished().catch(() => undefined).finally(() => { this.removing = null; });
    return this.removing;
  }

  private async removeSomeFinished(): Promise<void> {
    const old = [...this.finished].filter(([, since]) => this.now() - since > FINISHED_KEPT_MS).slice(0, FINISHED_REMOVED_AT_ONCE);
    for (const [key] of old) {
      const intentId = decodeURIComponent(key);
      const commandId = intentId.slice(0, intentId.lastIndexOf(':'));
      await this.inLane(`command:${commandId}`, async () => {
        if (!this.finished.has(key)) return; // staged anew, or gone with its command
        const command = await this.readCommand(commandId);
        // Another effect of the same command still waits (or this record is not the command's own).
        if (command && !(await this.completeCommandIfReady(command, this.now()))) { this.finished.set(key, this.now()); return; }
        // The command first: an intent without one is never claimed, so a crash in between does no harm.
        await this.remove(commandPath(commandId), '');
        for (const id of new Set([...(command?.intentIds ?? []), intentId])) {
          const { version, index, updatedAt } = (await this.readIntent(id)) ?? { version: 1, index: 0, updatedAt: '' };
          // Emptied, not only unlisted: what a store no longer lists stays on the disk.
          await this.remove(intentPath(id), JSON.stringify({ version, intentId: id, commandId, index, state: 'abandoned', updatedAt }));
          this.finished.delete(encoded(id));
        }
      });
    }
  }

  private async remove(path: string, emptied: string): Promise<void> {
    await this.store.put(path, { json: emptied });
    await this.store.put(path, null);
  }

  ack(receipt: DomainIntentReceipt): Promise<{ ok: true; commandCompleted: boolean }> {
    assertId('intentId', receipt.intentId);
    assertId('consumerId', receipt.consumerId);
    const commandId = receipt.intentId.slice(0, receipt.intentId.lastIndexOf(':'));
    // Claims and receipts for this command share a lane; unrelated commands can complete in parallel.
    return this.inLane(`command:${commandId}`, () => this.ackInLane(receipt));
  }

  private async ackInLane(receipt: DomainIntentReceipt): Promise<{ ok: true; commandCompleted: boolean }> {
    const intent = await this.readIntent(receipt.intentId);
    if (!intent) throw new Error(`unknown domain intent: ${receipt.intentId}`);
    const command = await this.readCommand(intent.commandId);
    if (!command || intent.intentId !== receipt.intentId || !matchesCommittedIntent(command, intent)) {
      throw new Error(`domain intent does not match its committed command: ${receipt.intentId}`);
    }
    if (isFinished(intent.state)) {
      // The intent write may have succeeded just before the final command write failed.
      // A repeated terminal receipt repairs that interrupted completion without replaying the effect.
      return { ok: true, commandCompleted: await this.completeCommandIfReady(command, this.now()) };
    }
    if (intent.state !== 'in-flight' || intent.leaseOwner !== receipt.consumerId) {
      throw new Error(`domain intent is not leased by ${receipt.consumerId}`);
    }
    const at = this.now();
    const state: DomainIntentState = receipt.outcome === 'retry' ? 'pending' : receipt.outcome;
    const next: DomainIntent = {
      ...intent,
      state,
      availableAt: receipt.outcome === 'retry' ? Math.max(at, receipt.retryAt ?? at) : intent.availableAt,
      updatedAt: new Date(at).toISOString(),
      ...(receipt.error ? { lastError: receipt.error.slice(0, 1000) } : {}),
    };
    delete next.leaseOwner;
    delete next.leaseUntil;
    await this.writeIntent(next);
    return { ok: true, commandCompleted: await this.completeCommandIfReady(command, at) };
  }

  private async completeCommandIfReady(command: CommandRecord, at: number): Promise<boolean> {
    const intents = await Promise.all(command.intentIds.map((intentId) => this.readIntent(intentId)));
    const completed = intents.every((intent) => intent && matchesCommittedIntent(command, intent) && isFinished(intent.state));
    if (completed && command.state !== 'completed') {
      await this.writeCommand({ ...command, state: 'completed', updatedAt: new Date(at).toISOString() });
    }
    return completed;
  }

  /**
   * A device erase waits for the requests already running; commands queued behind one another
   * on the same aggregate (two storage writes each, ~2 s apiece on a phone node) outlasted that
   * wait (phone-path, test:all 2026-12-14). Refuse the queued ones; the one writing finishes.
   */
  close(): void { this.closed = true; }

  /** The erase did not happen after all: accept work again. */
  reopen(): void { this.closed = false; }

  private assertOpen(): void {
    if (this.closed) throw new Error('device erase in progress');
  }

  private inLane<T>(lane: string, run: () => Promise<T>): Promise<T> {
    const work = this.afterLane(lane).then(() => { this.assertOpen(); return run(); });
    this.trackLane(lane, work);
    return work;
  }

  private afterLane(lane: string): Promise<unknown> {
    return this.lanes.get(lane)?.catch(() => undefined) ?? Promise.resolve();
  }

  private trackLane(lane: string, work: Promise<unknown>): void {
    this.lanes.set(lane, work);
    void work.finally(() => { if (this.lanes.get(lane) === work) this.lanes.delete(lane); }).catch(() => undefined);
  }

  private readCommand(commandId: string): Promise<CommandRecord | null> {
    return this.store.get(commandPath(commandId)).then((node) => decode<CommandRecord>(node));
  }

  private writeCommand(command: CommandRecord): Promise<void> {
    return this.store.put(commandPath(command.commandId), { json: JSON.stringify(command) });
  }

  private readIntent(intentId: string): Promise<DomainIntent | null> {
    return this.store.get(intentPath(intentId)).then((node) => decode<DomainIntent>(node));
  }

  private async writeIntent(intent: DomainIntent): Promise<void> {
    const key = encoded(intent.intentId);
    this.finished.delete(key);
    await this.store.put(intentPath(intent.intentId), { json: JSON.stringify(intent) });
    if (isFinished(intent.state)) this.finished.set(key, Date.parse(intent.updatedAt) || this.now());
  }
}
