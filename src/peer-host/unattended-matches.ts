/**
 * Answers to my Talks, taken in the node as they arrive (owner 2026-12-07, step B of "everything
 * goes into the node"; at first only once no window had polled for 30 s, which held the share that
 * long). Someone answers my Talk and it is a match: the node, not a window that may not open for
 * hours, makes the conversation exist on this phone (so its DM link opens for them) and sends
 * them my Talk's files (REQ-IPFS-04: one IPFS_SHARE per file, with a deterministic message id, a
 * key envelope for my pair and a mailbox copy).
 *
 * The answer stays queued for the window. When one opens it runs the whole match step
 * (`ResponseIngestEffects`): its records, the conversation's full metadata and the match notice.
 * What the node did is idempotent there: the conversation row merges, and a share already sent has
 * its id in the same processed list (`appData` `iinpublic_ipfs_share_sent_ids`), so it is skipped.
 */
import type { CoreRequest } from '../core/protocol';
import type { GraphEvent } from '../core/device-graph/sync/graph-host';
import type { OutcomeRecord } from '../core/device-graph/exchanged';
import { decideResponseIngest } from '../core/response-ingest';
import { mergeConversationRecord } from '../core/conversation-state';
import { talkContactPolicyAllowsPeer } from '../shared/talk-contact-policy';
import type { IpfsAttachment } from '../shared/types';
import type { UnattendedPolicy } from './unattended-talks';

type CoreRequester = (request: CoreRequest) => Promise<any>;
type AnswerEvent = Extract<GraphEvent, { type: 'answer' }>;

/** The window's processed list for matched-Talk shares (app.ts ATTACHMENT_SHARE_SENT_KEY). */
export const ATTACHMENT_SHARE_SENT_KEY = 'iinpublic_ipfs_share_sent_ids';

export type UnattendedMatchOutcome = 'matched' | 'not-a-match' | 'handled-before' | 'declined' | 'skipped';

export type UnattendedMatchesPorts = {
  identity: () => { userId: string; stageName: string } | null;
  core: CoreRequester;
  policy: () => UnattendedPolicy | null;
  blocked: (userId: string) => Promise<boolean>;
  /** Send my Talk's files to the person it matched (`AttachmentShareEffects` in the node). */
  share: (params: {
    conversationId: string;
    talkId: string;
    authorId: string;
    responderId: string;
    responderName: string;
    attachments: IpfsAttachment[];
  }) => Promise<number>;
  /** A conversation was added: the DM host should open its link now, not at its next look. */
  conversationAdded: () => void;
  log: (message: string) => void;
};

export const pairConversationId = (a: string, b: string): string => {
  const [first, second] = [a, b].sort();
  return `conv_pair_${first}_${second}`;
};

/** A Talk's files, as the window reads them (WebContentNodeService.normalizeIpfsAttachments). */
export function talkAttachments(talk: unknown): IpfsAttachment[] {
  const list = (talk as { ipfsAttachments?: unknown })?.ipfsAttachments;
  if (!Array.isArray(list)) return [];
  const out: IpfsAttachment[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const cid = String((item as { cid?: unknown }).cid || '').trim();
    const name = String((item as { name?: unknown }).name || '').trim();
    const mimeType = String((item as { mimeType?: unknown }).mimeType || '').trim();
    const sizeBytes = Number((item as { sizeBytes?: unknown }).sizeBytes);
    const enc = (item as { enc?: unknown }).enc;
    if (!cid || !name || !mimeType || !Number.isFinite(sizeBytes) || (enc !== 'sea-pair' && enc !== 'none')) continue;
    out.push({ cid, name, mimeType, sizeBytes, enc });
  }
  return out;
}

export class UnattendedMatches {
  private readonly seen = new Set<string>();
  readonly stats = { matched: 0, notAMatch: 0, handledBefore: 0, declined: 0 };

  constructor(private readonly ports: UnattendedMatchesPorts) {}

  reset(): void { this.seen.clear(); }

  async handle(event: GraphEvent): Promise<UnattendedMatchOutcome> {
    if (event.type !== 'answer') return 'skipped';
    if (!Array.isArray(event.answers) || !event.answers.length) {
      this.ports.log(`[unattended] answer to ${event.talkId.slice(-8)} from ${event.from.slice(0, 8)} has no answers to read: left for the window`);
      return 'skipped';
    }
    const me = this.ports.identity();
    if (!me || event.from === me.userId) return 'skipped';
    const talkId = event.appTalkId ?? event.talkId;
    const key = `${talkId}|${event.from}|${event.eventId}`;
    if (this.seen.has(key)) return 'skipped';
    this.seen.add(key);
    try {
      return await this.take(event, talkId, me);
    } catch (error) {
      this.seen.delete(key); // the window (or the next look) takes it
      this.ports.log(`[unattended] answer to ${talkId} from ${event.from.slice(0, 8)} failed: ${String(error)}`);
      return 'skipped';
    }
  }

  private async take(event: AnswerEvent, talkId: string, me: { userId: string; stageName: string }): Promise<UnattendedMatchOutcome> {
    const policy = this.ports.policy();
    const knownPeople = (policy?.knownContactIds ?? []).map((userId) => ({ userId }));
    if (!talkContactPolicyAllowsPeer(event.from, policy?.intakeFilters, knownPeople, new Set(policy?.travelerIds ?? []))) {
      this.stats.declined += 1;
      return 'declined';
    }
    // The block lookup goes to the hub (~1 s on a phone): the local reads run beside it.
    const [blocked, talk, prior, retractedAt] = await Promise.all([
      this.ports.blocked(event.from),
      this.myTalk(talkId),
      this.ports.core({ name: 'graph.outcome', talkId, responderId: event.from } as CoreRequest).catch(() => null) as Promise<OutcomeRecord | null>,
      this.ports.core({ name: 'graph.deletedAt', talkId } as CoreRequest).catch(() => null) as Promise<number | null>,
    ]);
    if (blocked) {
      this.stats.declined += 1;
      return 'declined';
    }
    if (!talk) {
      this.ports.log(`[unattended] answer to ${talkId.slice(-8)}: not one of my Talks here (left for the window)`);
      return 'skipped';
    }
    const context = (event.context ?? {}) as Record<string, unknown>;
    const at = new Date(event.when ?? Date.now()).toISOString();
    const decision = decideResponseIngest({
      talkData: { ...talk, id: talkId, authorId: me.userId },
      answers: event.answers as Array<{ questionId: string; answerId: string }>,
      ...(prior ? { prior } : {}),
      ...(typeof retractedAt === 'number' ? { retractedAt } : {}),
      responderId: event.from,
      authorId: me.userId,
      talkId,
      responseId: typeof context.responseId === 'string' ? context.responseId : event.eventId,
      version: typeof context.version === 'number' ? context.version : 1,
      respondedAt: typeof context.respondedAt === 'string' ? context.respondedAt : at,
      submittedAt: typeof context.submittedAt === 'string' ? context.submittedAt : at,
    });
    if (decision.kind === 'reject' || decision.kind === 'unchanged') { this.stats.handledBefore += 1; return 'handled-before'; }
    if (!decision.isMatch) { this.stats.notAMatch += 1; return 'not-a-match'; }

    const responderName = String(context.responderName || event.from);
    const conversationId = pairConversationId(me.userId, event.from);
    await this.addConversation(conversationId, event.from, responderName, talkId, context.isChatbotResponse === true || event.mode === 'chatbot');
    const attachments = talkAttachments(talk);
    const sent = attachments.length
      ? await this.ports.share({ conversationId, talkId, authorId: me.userId, responderId: event.from, responderName, attachments })
      : 0;
    this.ports.log(`[unattended] ${responderName.slice(0, 16)} matched my Talk ${talkId.slice(-8)}: conversation kept, ${sent}/${attachments.length} file(s) shared`);
    this.stats.matched += 1;
    return 'matched';
  }

  /** My Talk as the window keeps it (`myTalks`: the entry, or its `fullTalk`). */
  private async myTalk(talkId: string): Promise<Record<string, unknown> | null> {
    const rows = await this.ports.core({ name: 'collection.snapshot', collection: 'myTalks' } as CoreRequest)
      .catch(() => ({})) as Record<string, any>;
    const entry = rows?.[talkId];
    if (!entry || typeof entry !== 'object') return null;
    return (entry.fullTalk && typeof entry.fullTalk === 'object' ? entry.fullTalk : entry) as Record<string, unknown>;
  }

  /** The conversation row the window's list shows (merged as the window merges it). */
  private async addConversation(conversationId: string, otherUserId: string, otherUserName: string, talkId: string, respondedByBot: boolean): Promise<void> {
    const rows = await this.ports.core({ name: 'collection.snapshot', collection: 'myConversations' } as CoreRequest)
      .catch(() => ({})) as Record<string, any>;
    const existing = rows?.[conversationId];
    const merged = mergeConversationRecord(existing, {
      conversationId, otherUserId, otherUserName, talkId, respondedByBot, transportMode: 'direct-p2p',
    }, (_userId, fallback) => fallback || otherUserName, new Date().toISOString());
    await this.ports.core({ name: 'collection.upsert', collection: 'myConversations', entries: { [conversationId]: merged } } as CoreRequest);
    if (!existing) this.ports.conversationAdded();
  }
}
