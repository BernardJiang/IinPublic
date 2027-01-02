/**
 * The device core's protocol (docs/design/device-core-architecture.md, OPEN-91): one schema the GUI
 * and the core speak, over `postMessage` to the web worker today and over a loopback WebSocket to
 * the native host later. The GUI never touches Gun; it sends commands and keeps an in-memory view.
 *
 * Framing on the worker link reuses `GunBridge`'s `{ id, type, payload }` envelope: a core command
 * is `type: 'core'` with a `CoreRequest` payload, answered by `{ id, err, data }`.
 */
import type { P2PMeshTalkResponsePayload } from '../shared/p2p-mesh-protocol';
import type { DeliveryInput, DeliveryJournalRecord } from './delivery';
import type { ExchangeRecord } from './exchanges';

import type { CommittedResponse, ResponseCommitInput } from './response-commit';
import type { Outcome, OutcomeRecord } from './device-graph/exchanged';
import type { TalkOfferCoverage, TalkOfferCursor } from '../shared/talk-stats';

import type { OwnTalksStatus } from './device-graph/sync/own-talks';
import type { IncomingTalkClusterWire } from '../shared/peer-talk-delivery';
import type { MyTalksBodiesStatus } from './device-graph/sync/my-talks-bodies';
import type { UndecidedTalkArrival } from './device-graph/sync/incoming-list';
import type { GraphConversationMessage, GraphHostRequest, GraphHostStatus, GraphPersonHistoryItem, GraphPull, GraphTabSnapshot, GraphTalkPerson } from './device-graph/sync/graph-host';
import type { AppAnswerRecord } from './device-graph/sync/app-answers';
import type { AppChatbotAnswer } from './device-graph/sync/app-chatbot';
import type { ChatbotView, RememberedAnswer } from './device-graph/answers';
import type {
  DomainCommand,
  DomainExecuteResult,
  DomainIntent,
  DomainIntentReceipt,
  DomainDiagnostics,
} from './domain-command-kernel';

export const CORE_PROTOCOL_VERSION = 2;
export const CORE_CAPABILITIES = ['live-core-changes', 'domain-command-v1', 'domain-diagnostics-v1', 'domain-initial-lease-v1'] as const;
export type CoreCapability = typeof CORE_CAPABILITIES[number];

/**
 * Who I exchanged what with (`ix/exchanged`, `ix/co`) and, for each of my Talks by the app's id,
 * its latest version and the version each person was last sent (OPEN-106 step 3).
 */
export type ExchangeStateSnapshot = {
  peers: Record<string, { exchanged: string[]; answered: string[] }>;
  talks: Record<string, { versionId: string; sent: Record<string, string> }>;
};

export type GraphOfferRequest = Extract<CoreRequest, { name: 'graph.offer' }>;
export type GraphOfferResult = { offered: number; known: boolean; sent: string[]; skipped: Record<string, string>; omitted: Record<string, string[]>; /** No keys yet (never linked): offered once a link opens. */ waiting: string[] };

export type CoreRequest =
  | { name: 'core.capabilities' }
  | { name: 'domain.execute'; command: DomainCommand; initialLease?: { consumerId: string; leaseMs: number } }
  | { name: 'domain.pending'; consumerId: string; limit?: number; leaseMs?: number; now?: number; intentId?: string; kinds?: DomainIntent['kind'][]; commandPrefix?: string }
  | { name: 'domain.ack'; receipt: DomainIntentReceipt }
  | { name: 'domain.diagnostics'; limit?: number }
  /** Test builds only: hold each serial request (answers, outcomes) this long, as a busy core does. */
  | { name: 'test.slowSerialQueue'; ms: number }
  /** My answer, committed (its version and records) before it is sent. */
  | { name: 'response.commit'; input: ResponseCommitInput }
  | { name: 'exchanges.snapshot' }
  | { name: 'exchanges.upsert'; records: ExchangeRecord[] }
  | { name: 'exchanges.removePeers'; peerIds: string[] }
  | { name: 'delivery.putSentResponse'; payload: P2PMeshTalkResponsePayload }
  | { name: 'delivery.record'; input: DeliveryInput }
  | { name: 'delivery.get'; objectId: string; recipientId: string }
  | { name: 'collection.snapshot'; collection: string }
  | { name: 'collection.upsert'; collection: string; entries: Record<string, unknown> }
  | { name: 'collection.remove'; collection: string; keys: string[] }
  /** Erase the retired collections (the old chatbot's copies, OPEN-106 step 2e v). */
  | { name: 'private.get'; key: string }
  | { name: 'private.put'; key: string; value: string | null }
  | { name: 'private.keys' }
  | { name: 'device.get'; path: string }
  | { name: 'device.put'; path: string; value: unknown }
  | { name: 'deviceGraph.status' }
  /** Where the device is now (REQ-GRAPH-42). `point` stamps ordinary events; the separately
   * opted-in `trackPoint` is adaptively sampled into the private daily whereabouts log. */
  | { name: 'deviceGraph.setLocation'; point: { latitude: number; longitude: number; accuracy?: number; source: 'gps' | 'traveler' } | null; trackEnabled?: boolean; trackPoint?: { latitude: number; longitude: number; accuracy?: number; source: 'gps' } }
  /** Bounded, private track range for a map. `to` is exclusive. */
  | { name: 'deviceGraph.locationTrack'; from: number; to: number; limit?: number }
  | { name: 'deviceGraph.eraseLocationTrackPrecise'; from: number; to: number }
  /** Erase a record's content (redaction, spec §31.13): its event and the event's hash stay. */
  | { name: 'deviceGraph.redact'; eventId: string }
  | GraphHostRequest
  /** `talk`: the body the app is sending, written as my Talk when the core has no record of it. */
  /**
   * Offer my Talk. Each recipient who already has it (this version, or every part of it) is
   * skipped, a tag Talk leaves out the tags they have, and the send limit applies (REQ-LEDGER-16).
   * `suppress: false` and `unlimitedForTesting` are test overrides.
   */
  | { name: 'graph.offer'; talkId: string; recipients: string[]; context?: Record<string, unknown>; talk?: Record<string, unknown>; suppress?: boolean; unlimitedForTesting?: boolean }
  /** Many `graph.offer`s in one request, run in order; each result as `graph.offer` answers it, or `{ error }`. */
  | { name: 'graph.offerMany'; offers: Array<Omit<GraphOfferRequest, 'name'>> }
  /** Local metadata projection for the peer host. Bodies are read only when offering. */
  | { name: 'graph.broadcastIds' }
  /** Host-driven automatic offers read only committed Broadcast On Talks. */
  | { name: 'graph.broadcastOn'; offers: Array<Pick<GraphOfferRequest, 'talkId' | 'recipients' | 'context'>> }
  | { name: 'graph.exchangeState' }
  /** How I decided someone's answer to my Talk. */
  | { name: 'graph.recordOutcome'; talkId: string; responderId: string; record: OutcomeRecord }
  | { name: 'graph.outcome'; talkId: string; responderId: string }
  /** Each answer to these Talks of mine: responder → outcome. */
  | { name: 'graph.outcomes'; talkIds: string[]; forStatistics?: boolean }
  | { name: 'graph.talkOfferCoverage'; talkId: string; excludedPeers?: string[]; cursor?: TalkOfferCursor }
  /** Current response records, including locally observed receipt times where known. */
  | { name: 'graph.outcomeRecords'; talkIds: string[] }
  | { name: 'graph.outcomeRecordsFor'; talkId: string; responderIds: string[] }
  | { name: 'graph.placeVisitTimes'; placeIds: string[] }
  /** My latest answer to this Talk, per author who sent it. */
  | { name: 'graph.respondedTo'; talkId: string }
  /** When a Talk was deleted (mine, or one I received), if it was. */
  | { name: 'graph.deletedAt'; talkId: string }
  | { name: 'graph.retract'; talkId: string }
  | { name: 'graph.answerHistory'; months?: number; includeActivity?: boolean }
  | { name: 'graph.recentAnswerHistory'; limit?: number; cursor?: { day: string; eventId: string } }
  | { name: 'graph.backfillRecentAnswerHistory'; restart?: boolean }
  /** The app accepted a Talk that arrived over a graph link: it goes on the incoming list. */
  | { name: 'graph.acceptArrival'; talkId: string; from: string; senderName: string; omit?: string[] }
  /** My intake refused a Talk that arrived over a graph link: tell its author (`declined`). */
  | { name: 'graph.declineArrival'; talkId: string; from: string }
  /** The incoming list, built from graph arrivals. */
  | { name: 'graph.incoming' }
  /** Arrivals neither accepted onto the incoming list nor declined, newest first. */
  | { name: 'graph.undecided'; limit?: number; exclude?: string[] }
  /** A Talk's body from the graph: mine (by the app's id) or one I received. */
  | { name: 'graph.talkBody'; talkId: string; versionId?: string }
  /** A new Talk id from the graph (an event id of this device), for a Talk about to be saved. */
  | { name: 'graph.newTalkId' }
  /** The chatbot's lookups for a Talk (the answer dialog resolves its questions from them). */
  | { name: 'graph.chatbotView'; talk: Record<string, unknown>; mine?: boolean; locationConsent?: boolean }
  /** What the chatbot answers for a Talk by itself; whether it is a tag I passed; answered already. */
  | { name: 'graph.chatbot'; talk: Record<string, unknown>; talkId?: string; mine?: boolean; locationConsent?: boolean }
  /** I passed a one-keyword tag (the chatbot passes it again), or take that back. */
  | { name: 'graph.pass'; talk: Record<string, unknown>; passed: boolean }
  /** My Pair-tag side and source Talk for my latest answer to a question with this text. */
  | { name: 'graph.questionMemory'; text: string; language?: string }
  /** What the chatbot remembers (the Preferences dialog). */
  | { name: 'graph.remembered' }
  /** My answers the app saved, by record id (the Me tab's records): each into the graph. */
  | { name: 'graph.recordAnswers'; records: Record<string, unknown> }
  /** Remove my answers to this Talk (and its other senders' copies): deletion events. */
  | { name: 'graph.forgetAnswers'; talkId: string; senders?: string[] }
  /** What the chatbot remembered on another device of mine (a device handoff). */
  | { name: 'graph.importRemembered'; rows: RememberedAnswer[] }
  /** Change one remembered answer, or forget it; `key: '*'` with `forget` forgets everything. */
  | { name: 'graph.changeRemembered'; key: string; change: { reuse?: 'auto' | 'once' | 'whenever' } | { answerText: string } | { forget: true } };

export type CoreResponse<R extends CoreRequest> =
  R extends { name: 'core.capabilities' } ? { protocolVersion: number; features: CoreCapability[] }
    : R extends { name: 'domain.execute' } ? DomainExecuteResult
    : R extends { name: 'domain.pending' } ? DomainIntent[]
    : R extends { name: 'domain.ack' } ? { ok: true; commandCompleted: boolean }
    : R extends { name: 'domain.diagnostics' } ? DomainDiagnostics
    : R extends { name: 'response.commit' } ? CommittedResponse
    : R extends { name: 'exchanges.snapshot' } ? ExchangeRecord[]
    : R extends { name: 'exchanges.upsert' } ? { written: number }
      : R extends { name: 'exchanges.removePeers' } ? { removed: number }
        : R extends { name: 'delivery.get' } ? DeliveryJournalRecord | null
          : R extends { name: 'delivery.putSentResponse' | 'delivery.record' } ? { ok: true }
            : R extends { name: 'collection.snapshot' } ? Record<string, unknown>
              : R extends { name: 'collection.upsert' } ? { written: number }
                : R extends { name: 'collection.remove' } ? { removed: number }
                  : R extends { name: 'private.get' } ? string | null
                    : R extends { name: 'private.keys' } ? string[]
                      : R extends { name: 'device.get' } ? unknown
                        : R extends { name: 'private.put' | 'device.put' | 'test.slowSerialQueue' } ? { ok: true }
                          : R extends { name: 'deviceGraph.setLocation' } ? { ok: true; track?: { recorded: boolean; eventId?: string; reason?: 'identity' | 'adaptive' } }
                          : R extends { name: 'deviceGraph.locationTrack' } ? { points: import('./device-graph/location-track').LocationTrackPoint[]; complete: boolean }
                            : R extends { name: 'deviceGraph.eraseLocationTrackPrecise' } ? { erased: number }
                          : R extends { name: 'deviceGraph.status' } ? (OwnTalksStatus & { enabled: boolean; bodies?: MyTalksBodiesStatus }) | null
                          : R extends { name: 'deviceGraph.redact' } ? { cleared: string[] } | null
                          : R extends { name: 'graph.pull' } ? GraphPull
                          : R extends { name: 'graph.status' } ? GraphHostStatus
                          : R extends { name: 'graph.identity' | 'graph.open' | 'graph.close' | 'graph.hear' } ? { ok: true }
                          : R extends { name: 'graph.trimLog' } ? { trimmed: number; checkpointN?: number }
                          : R extends { name: 'graph.offer' } ? GraphOfferResult
                          : R extends { name: 'graph.offerMany' | 'graph.broadcastOn' } ? { results: Array<GraphOfferResult | { error: string }> }
                          : R extends { name: 'graph.broadcastIds' } ? string[]
                          : R extends { name: 'graph.exchangeState' } ? ExchangeStateSnapshot
                          : R extends { name: 'graph.recordOutcome' } ? { ok: boolean }
                          : R extends { name: 'graph.outcome' } ? OutcomeRecord | null
                          : R extends { name: 'graph.outcomes' } ? Record<string, Record<string, Outcome>>
                          : R extends { name: 'graph.talkOfferCoverage' } ? TalkOfferCoverage | { retracted: true } | null
                          : R extends { name: 'graph.outcomeRecords' } ? Record<string, Record<string, OutcomeRecord>>
                          : R extends { name: 'graph.outcomeRecordsFor' } ? Record<string, OutcomeRecord>
                          : R extends { name: 'graph.placeVisitTimes' } ? Record<string, number>
                          : R extends { name: 'graph.respondedTo' } ? Record<string, OutcomeRecord>
                          : R extends { name: 'graph.deletedAt' } ? number | null
                          : R extends { name: 'graph.answer' } ? { sent: boolean; eventId?: string; reason?: string }
                          : R extends { name: 'graph.sendMessage' } ? { eventId: string }
                          : R extends { name: 'graph.recordMessages' } ? { recorded: number; eventIds: Record<string, string> }
                          : R extends { name: 'graph.dmOutbox' } ? Array<import('./dm-outbox').DmOutboxEntry & { messageId: string }>
                          : R extends { name: 'graph.dmOutboxDone' } ? { removed: number }
                          : R extends { name: 'graph.recordEncounter' | 'graph.recordVisit' } ? { eventId: string }
                          : R extends { name: 'graph.recordNearbyScope' } ? { updatedAt: number; members: number }
                          : R extends { name: 'graph.recordConversation' } ? { updatedAt: number; talks: number }
                          : R extends { name: 'graph.personHistory' } ? GraphPersonHistoryItem[]
                          : R extends { name: 'graph.conversationMessages' } ? GraphConversationMessage[]
                          : R extends { name: 'graph.talkPeople' } ? GraphTalkPerson[]
                          : R extends { name: 'graph.tabSnapshot' } ? GraphTabSnapshot
                          : R extends { name: 'graph.retract' } ? { sent: number }
                          : R extends { name: 'graph.answerHistory' } ? AppAnswerRecord[]
                          : R extends { name: 'graph.recentAnswerHistory' } ? { records: AppAnswerRecord[]; coverage: 'partial'; next?: { day: string; eventId: string } }
                          : R extends { name: 'graph.backfillRecentAnswerHistory' } ? { done: boolean; missing: number; scanned: number; usable?: boolean }
                          : R extends { name: 'graph.newTalkId' } ? string | null
                          : R extends { name: 'graph.acceptArrival' | 'graph.declineArrival' } ? { ok: boolean }
                          : R extends { name: 'graph.incoming' } ? IncomingTalkClusterWire[]
                          : R extends { name: 'graph.undecided' } ? UndecidedTalkArrival[]
                          : R extends { name: 'graph.talkBody' } ? Record<string, unknown> | null
                          : R extends { name: 'graph.chatbotView' } ? ChatbotView | null
                          : R extends { name: 'graph.chatbot' } ? { answers: AppChatbotAnswer[] | null; passed: boolean; answered: boolean }
                          : R extends { name: 'graph.pass' } ? { ok: boolean }
                          : R extends { name: 'graph.questionMemory' } ? { selfTag?: string; sourceTalkId?: string }
                          : R extends { name: 'graph.remembered' } ? RememberedAnswer[]
                          : R extends { name: 'graph.importRemembered' } ? { imported: number }
                          : R extends { name: 'graph.recordAnswers' } ? { ok: boolean }
                          : R extends { name: 'graph.forgetAnswers' } ? { deleted: number; sent: number }
                          : R extends { name: 'graph.changeRemembered' } ? { ok: boolean }
                            : never;

/**
 * Requests the core runs one at a time per record (answer commits per Talk and author, outcome
 * records, an answer's delivery record): a stale tab cannot overwrite a newer one. Each waits for
 * the ones before it on the same record, so under load they can wait minutes, but each still runs:
 * a caller must not give up on them the way it
 * gives up on a request to a dead core (the starter-tags spec, 2026-11-18: a chatbot answer whose
 * commit waited past the 45 s bridge timeout was committed but never sent to its author).
 */
export function isSerialCoreRequest(request: CoreRequest): boolean {
  return request.name === 'graph.identity' || request.name === 'response.commit' || request.name === 'graph.recordOutcome'
    || (request.name === 'delivery.record' && request.input.objectKind === 'talk-response');
}

/** How long a caller waits for a serial request (see `isSerialCoreRequest`) before deciding the core is gone. */
export const SERIAL_CORE_REQUEST_TIMEOUT_MS = 10 * 60_000;
