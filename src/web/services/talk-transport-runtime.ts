import { receiversExcludingAuthor } from '../../core/broadcast-selection';
import type { GraphOfferRequest, GraphOfferResult } from '../../core/protocol';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { isPersonalListScope } from '../../shared/nearby-rooms';
import { filterTalkPeersByContactPolicy } from '../../shared/talk-contact-policy';
import type { Talk, TalkIntakeFilters, User } from '../../shared/types';

type Receiver = { userId: string; stageName: string };
export type TalkDeliveryOutcome = 'offered' | 'not-applicable' | 'retry';
type MeshTalkPort = {
  joinRoom(roomId: string, members: Receiver[]): Promise<unknown>;
  cacheTalkBody(talkId: string, talk: Record<string, unknown>): void;
  offeredTo(userIds: string[]): void;
};

export interface TalkTransportRuntimePorts {
  currentUser(): User | undefined;
  currentRoomId(): string | null | undefined;
  travelerIds(): ReadonlySet<string>;
  intakeFilters(): TalkIntakeFilters;
  isExpired(talk: Talk): boolean;
  ensureMesh(): MeshTalkPort | null;
  ensureGraphDelivery(): Promise<boolean>;
  offer(request: GraphOfferRequest, together: boolean): Promise<GraphOfferResult | null>;
  retryLater(receiverIds: string[]): void;
  resetRetry(recipientId: string): void;
  noteDelivery(talkId: string, recipientId: string): void;
  showOutgoing(recipientIds: string[]): void;
  addWaiting(recipientIds: string[]): void;
  refreshExchangeState(): Promise<unknown> | void;
  suppressLedger(): boolean;
  unlimitedForTesting(): boolean;
  log?(level: 'debug' | 'info' | 'warn', message: string, error?: unknown): void;
}

/** Sender-side Talk transport policy. Page networking and device-core requests are ports. */
export class TalkTransportRuntime {
  constructor(private readonly ports: TalkTransportRuntimePorts) {}

  async deliver(
    talkId: string,
    talk: Talk,
    members: Receiver[],
    eligibleReceiverIds?: string[],
    onSent?: (sentCount: number) => void,
    together = false,
  ): Promise<boolean> {
    return (await this.deliverWithOutcome(talkId, talk, members, eligibleReceiverIds, onSent, together)) === 'offered';
  }

  async deliverWithOutcome(
    talkId: string,
    talk: Talk,
    members: Receiver[],
    eligibleReceiverIds?: string[],
    onSent?: (sentCount: number) => void,
    together = false,
  ): Promise<TalkDeliveryOutcome> {
    const me = this.ports.currentUser();
    if (!me?.id) return 'retry';
    if (members.length === 0 || this.ports.isExpired(talk)) return 'not-applicable';
    const blocked = new Set(me.blockedUserIds ?? []);
    let receiverIds = members
      .map((member) => member.userId)
      .filter((id) => id !== me.id && id !== TECHSUPPORT_ROOT_USER_ID && !blocked.has(id));
    if (eligibleReceiverIds !== undefined) {
      const allowed = new Set(eligibleReceiverIds);
      receiverIds = receiverIds.filter((id) => allowed.has(id));
    }
    receiverIds = filterTalkPeersByContactPolicy(
      receiverIds,
      this.ports.intakeFilters(),
      me.knownPeople,
      this.ports.travelerIds(),
    );
    receiverIds = receiversExcludingAuthor(receiverIds, talk.authorId);
    if (receiverIds.length === 0) return 'not-applicable';

    const mesh = this.ports.ensureMesh();
    if (!mesh) return 'retry';
    const roomId = this.ports.currentRoomId();
    if (roomId && !isPersonalListScope(roomId)) {
      await mesh.joinRoom(roomId, [{ userId: me.id, stageName: me.stageName }, ...members]);
    }
    mesh.cacheTalkBody(talkId, talk as unknown as Record<string, unknown>);
    if (!(await this.ports.ensureGraphDelivery())) {
      this.log('warn', `[graph-link] links are not running: ${talkId} stays pending`);
      return 'retry';
    }

    const request: GraphOfferRequest = {
      name: 'graph.offer',
      talkId,
      recipients: receiverIds,
      talk: { ...talk, id: talkId, authorId: me.id } as Record<string, unknown>,
      context: { roomId, broadcastAt: new Date().toISOString(), authorName: me.stageName || me.id },
      ...(this.ports.suppressLedger() ? { suppress: false } : {}),
      ...(this.ports.unlimitedForTesting() ? { unlimitedForTesting: true } : {}),
    };
    const offer = await this.ports.offer(request, together);
    if (!offer?.known) {
      this.ports.retryLater(receiverIds);
      return 'retry';
    }
    offer.sent.forEach((recipientId) => {
      this.ports.resetRetry(recipientId);
      this.ports.noteDelivery(talkId, recipientId);
    });
    mesh.offeredTo([...offer.sent, ...(offer.waiting ?? [])]);
    if (offer.sent.length > 0) this.ports.showOutgoing(offer.sent);
    if (offer.waiting?.length) {
      this.log('info', `[graph-link] ${talkId} waits for a link to ${offer.waiting.length} person(s)`);
      this.ports.addWaiting(offer.waiting);
    }
    void this.ports.refreshExchangeState();
    const skipped = Object.entries(offer.skipped);
    if (skipped.length) {
      this.log('debug', `[exchange] ${talkId} not sent to ${skipped.map(([peer, reason]) => `${peer} (${reason})`).join(', ')}`);
    }
    this.log('info', `Mesh Talk offered: talkId=${talkId} receivers=${offer.sent.length} suppressed=${skipped.length}`);
    onSent?.(offer.sent.length);
    return 'offered';
  }

  private log(level: 'debug' | 'info' | 'warn', message: string, error?: unknown): void {
    if (this.ports.log) this.ports.log(level, message, error);
    else if (level === 'warn') console.warn(message, error);
    else if (level === 'debug') console.debug(message);
    else console.log(message);
  }
}
