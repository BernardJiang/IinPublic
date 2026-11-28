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

function stableJson(value: unknown): string {
  return JSON.stringify(stable(value));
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

function decode<T>(node: Record<string, unknown> | null): T | null {
  if (!node || typeof node.json !== 'string') return null;
  try { return JSON.parse(node.json) as T; }
  catch { return null; }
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

  constructor(private readonly store: GraphStore, private readonly now: () => number = Date.now) {}

  execute(command: DomainCommand): Promise<DomainExecuteResult> {
    assertCommand(command);
    return this.inLane(command.aggregateId, () => this.executeInLane(command));
  }

  private async executeInLane(command: DomainCommand): Promise<DomainExecuteResult> {
    const inputJson = stableJson(command);
    const inputHash = fingerprint(inputJson);
    const existing = await this.readCommand(command.commandId);
    if (existing) {
      if (existing.inputHash !== inputHash || existing.inputJson !== inputJson) {
        throw new Error(`domain command id reused with different input: ${command.commandId}`);
      }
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
      state: 'pending',
      attempts: 0,
      availableAt: this.now(),
      updatedAt: timestamp,
    }));
    // Intents are inert until their ready command record exists. A crash between these writes and
    // the command write leaves harmless records that the same idempotent retry overwrites.
    await Promise.all(intents.map((intent) => this.writeIntent(intent)));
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
  }): Promise<DomainIntent[]> {
    const at = input.now ?? this.now();
    const limit = Math.max(1, Math.min(100, input.limit ?? 20));
    const leaseMs = Math.max(1_000, Math.min(10 * 60_000, input.leaseMs ?? 60_000));
    const claimed: DomainIntent[] = [];
    const keys = input.intentId
      ? [encoded(input.intentId)]
      : (await this.store.childKeys(DOMAIN_INTENTS_PATH)).sort();
    for (const key of keys) {
      if (claimed.length >= limit) break;
      const intent = decode<DomainIntent>(await this.store.get(`${DOMAIN_INTENTS_PATH}/${key}`));
      if (!intent || intent.version !== 1) continue;
      if (input.kinds?.length && !input.kinds.includes(intent.kind)) continue;
      const available = intent.state === 'pending'
        || (intent.state === 'in-flight' && Number(intent.leaseUntil ?? 0) <= at);
      if (!available || intent.availableAt > at) continue;
      const command = await this.readCommand(intent.commandId);
      if (!command || command.state !== 'ready') continue;
      const next: DomainIntent = {
        ...intent,
        state: 'in-flight',
        attempts: intent.attempts + 1,
        leaseOwner: input.consumerId,
        leaseUntil: at + leaseMs,
        updatedAt: new Date(at).toISOString(),
      };
      await this.writeIntent(next);
      claimed.push(next);
    }
    return claimed;
  }

  ack(receipt: DomainIntentReceipt): Promise<{ ok: true; commandCompleted: boolean }> {
    assertId('intentId', receipt.intentId);
    assertId('consumerId', receipt.consumerId);
    const commandId = receipt.intentId.slice(0, receipt.intentId.lastIndexOf(':'));
    return this.inLane(commandId, () => this.ackInLane(receipt));
  }

  private async ackInLane(receipt: DomainIntentReceipt): Promise<{ ok: true; commandCompleted: boolean }> {
    const intent = await this.readIntent(receipt.intentId);
    if (!intent) throw new Error(`unknown domain intent: ${receipt.intentId}`);
    if (intent.state === 'succeeded' || intent.state === 'abandoned') {
      return { ok: true, commandCompleted: await this.commandCompleted(intent.commandId) };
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
    const completed = await this.commandCompleted(intent.commandId);
    if (completed) {
      const command = await this.readCommand(intent.commandId);
      if (command && command.state !== 'completed') {
        await this.writeCommand({ ...command, state: 'completed', updatedAt: new Date(at).toISOString() });
      }
    }
    return { ok: true, commandCompleted: completed };
  }

  private async commandCompleted(commandId: string): Promise<boolean> {
    const command = await this.readCommand(commandId);
    if (!command) return false;
    const intents = await Promise.all(command.intentIds.map((intentId) => this.readIntent(intentId)));
    return intents.every((intent) => intent?.state === 'succeeded' || intent?.state === 'abandoned');
  }

  private inLane<T>(lane: string, run: () => Promise<T>): Promise<T> {
    const previous = this.lanes.get(lane) ?? Promise.resolve();
    const work = previous.catch(() => undefined).then(run);
    this.lanes.set(lane, work);
    void work.finally(() => { if (this.lanes.get(lane) === work) this.lanes.delete(lane); }).catch(() => undefined);
    return work;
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

  private writeIntent(intent: DomainIntent): Promise<void> {
    return this.store.put(intentPath(intent.intentId), { json: JSON.stringify(intent) });
  }
}
