import type { CoreBroadcastGuard } from '../core/core-runtime';
import { DeclinedRetry } from '../core/declined-retry';
import type { CoreRequest, CoreResponse } from '../core/protocol';
import type { PeerHost, PeerHostIdentity } from '../peer-host/peer-host';
import type { PeerHostSettings } from '../peer-host/protocol';
import { isLocalOnlyRoomScope, isPersonalListScope, NEARBY_V3_ROOM_ID } from '../shared/nearby-rooms';
import { isNearbyCardLive } from '../shared/nearby-v3-card';
import { talkContactPolicyAllowsPeer } from '../shared/talk-contact-policy';
import { isTechSupportUser, TECHSUPPORT_ROOT_USER_ID } from '../shared/techsupport';

const GATHER_MS = 400;
const RETRY_MS = 15_000;
const MAX_ATTEMPTS = 4;
const PEER_BATCH = 4;
const TALK_BATCH = 8;

type AudiencePeer = { traveler: boolean; pub?: string };
type Audience = { roomId: string; peers: Map<string, AudiencePeer> };

/** Node owns discovery, link warm-up and durable offers even while no WebView is attached. */
export class BroadcastCatchUp {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private again = false;
  /** A Talk was written, or I changed rooms, while a pass ran: the retry time is not for this. */
  private fresh = false;
  private attempts = 0;
  private retryAt = 0;
  private readonly checked = new Set<string>();
  /** People whose link has just opened: served at once, whatever the retry timer says. */
  private readonly linked = new Set<string>();
  private linkTimer: ReturnType<typeof setTimeout> | undefined;
  /** People a link is being opened to, or who wait for their turn (`toDial`). */
  private readonly dialing = new Set<string>();
  private toDial: Array<{ peerId: string; pub: string }> = [];
  private dials = 0;
  private generation = 0;
  private roomId: string | undefined;
  private sharedMembers = new Set<string>();
  private readonly declinedRetry = new DeclinedRetry((peerId) => {
    this.checked.delete(peerId);
    this.schedule();
  });

  constructor(private readonly ports: {
    host(): PeerHost | null;
    identity(): PeerHostIdentity | null;
    settings(): PeerHostSettings | null;
    allowed(): boolean;
    core(request: CoreRequest, guard?: CoreBroadcastGuard): Promise<unknown>;
    blocked(myId: string, peerId: string): Promise<boolean | null>;
    offered(roomId: string, talkId: string, peers: string[], at: string): void;
    log(message: string): void;
  }) {}

  roomJoined(roomId: string, members: readonly { userId: string }[]): void {
    if (this.roomId !== roomId) {
      this.leaveRoom();
      this.fresh = this.running;
    }
    this.roomId = roomId;
    this.sharedMembers = new Set(members.map(({ userId }) => userId));
    this.schedule();
  }

  leaveRoom(): void {
    this.roomId = undefined;
    this.sharedMembers.clear();
    this.checked.clear();
    this.linked.clear();
    clearTimeout(this.linkTimer);
    this.linkTimer = undefined;
    for (const { peerId } of this.toDial) this.dialing.delete(peerId);
    this.toDial = [];
    this.generation += 1;
    this.attempts = 0;
    this.retryAt = 0;
    this.again = false;
    this.fresh = false;
    this.declinedRetry.stop();
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  declined(peerId: string): void { this.declinedRetry.declined(peerId); }

  recheck(): void {
    this.generation += 1;
    this.checked.clear();
    this.retryAt = 0;
    if (!this.running) {
      clearTimeout(this.timer);
      this.timer = undefined;
    } else this.fresh = true;
    this.schedule();
  }

  schedule(): void {
    if (!this.roomId || !this.ports.allowed()) return;
    if (this.running) { this.again = true; return; }
    if (Date.now() < this.retryAt) return;
    this.attempts = 0;
    this.arm(GATHER_MS);
  }

  /**
   * A link to this person is up. Only they are served now: the others keep their retry time, so one
   * new link does not dial everybody who did not answer again. (Waiting for that retry held the first
   * Talk on mobile data back until 17 s after it was sent, 3 runs of 3, 2026-12-24.)
   */
  linkOpened(peerId: string): void {
    if (!this.roomId || !this.ports.allowed()) return;
    this.linked.add(peerId);
    this.armLinked();
  }

  /**
   * Opens links beside the pass, a few at a time. No pass waits for them: somebody who had just left
   * held a new Talk back from everybody else for up to 11 s (P30 and PH-1, 2026-12-29). Whoever
   * answers is served through `linkOpened`, the others at the pass's next try.
   */
  private dial(host: PeerHost, peerId: string, pub: string): void {
    if (this.dialing.has(peerId)) return;
    this.dialing.add(peerId);
    this.toDial.push({ peerId, pub });
    this.dialNext(host);
  }

  private dialNext(host: PeerHost): void {
    while (this.dials < PEER_BATCH && this.toDial.length) {
      const { peerId, pub } = this.toDial.shift()!;
      if (!this.audience(host)?.peers.has(peerId)) { this.dialing.delete(peerId); continue; }
      this.dials += 1;
      void Promise.resolve(host.mesh.openPersonalLink(peerId, 5_000, pub)).catch(() => false).then((open) => {
        this.dials -= 1;
        this.dialing.delete(peerId);
        if (open) this.linkOpened(peerId);
        this.dialNext(host);
      });
    }
  }

  /** A pass has ended, and something new came up meanwhile: everybody is served again now. */
  private servesFresh(): boolean {
    if (!this.fresh) return false;
    this.fresh = false;
    this.again = false;
    this.retryAt = 0;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.schedule();
    return true;
  }

  private armLinked(): void {
    if (this.linkTimer || this.running || !this.linked.size) return;
    this.linkTimer = setTimeout(() => {
      this.linkTimer = undefined;
      if (this.running) return; // The pass that runs now comes back here when it ends.
      const only = new Set(this.linked);
      this.linked.clear();
      this.running = true;
      void this.run(only).catch((error) => {
        this.ports.log(`[broadcast] catch-up failed: ${String(error)}`);
        return true;
      }).then((retry) => {
        this.running = false;
        if (this.servesFresh()) return;
        if (retry && this.roomId && this.ports.allowed()) this.arm(RETRY_MS);
        if (this.again) {
          this.again = false;
          this.schedule();
        }
        this.armLinked();
      });
    }, GATHER_MS);
    this.linkTimer.unref?.();
  }

  private arm(delay: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.running) { this.arm(GATHER_MS); return; }
      this.running = true;
      void this.run().catch((error) => {
        this.ports.log(`[broadcast] catch-up failed: ${String(error)}`);
        return true;
      }).then((retry) => {
        this.running = false;
        if (this.servesFresh()) return;
        if (retry && ++this.attempts < MAX_ATTEMPTS && this.roomId && this.ports.allowed()) {
          this.again = false;
          this.arm(RETRY_MS);
        } else if (retry) {
          this.again = false;
          this.retryAt = Date.now() + RETRY_MS;
        } else if (this.again) {
          this.again = false;
          this.schedule();
        }
        this.armLinked();
      });
    }, delay);
    this.timer.unref?.();
  }

  private audience(host: PeerHost): Audience | null {
    const roomId = this.roomId;
    if (!roomId || isLocalOnlyRoomScope(roomId) || this.ports.host() !== host || !this.ports.allowed()
      || host.mesh.getRoomId() !== roomId) return null;
    if (!isPersonalListScope(roomId)) {
      const travelers = new Set(this.ports.settings()?.unattended?.travelerIds ?? []);
      return { roomId, peers: new Map([...this.sharedMembers].map((id) => [id, { traveler: travelers.has(id) }])) };
    }
    const nearby = host.nearby?.service;
    const position = this.ports.settings()?.position;
    const scope = roomId === NEARBY_V3_ROOM_ID ? 'nearby' : `place:${roomId}`;
    // Never reuse a previous Place's list while the new card is being published.
    if (!position || (position.scope ?? 'nearby') !== scope || nearby?.card()?.scope !== scope) return null;
    const limit = this.ports.settings()?.nearbyConfig.capacity ?? 0;
    const now = Date.now();
    const peers = new Map((nearby?.entries() ?? []).filter(({ card, vouchedUntilMs }) =>
      card.scope === scope && (isNearbyCardLive(card, now) || (vouchedUntilMs ?? 0) > now))
      .slice(0, Math.max(0, limit - 1)).map(({ card }) => [card.userId, { traveler: card.traveler, pub: card.pub }]));
    return { roomId, peers };
  }

  private permitted(audience: Audience, me: PeerHostIdentity, peerId: string): boolean {
    const settings = this.ports.settings();
    const policy = settings?.unattended;
    return !!policy && peerId !== me.userId && peerId !== TECHSUPPORT_ROOT_USER_ID
      && audience.peers.has(peerId)
      && !settings.broadcastBlockedUserIds?.includes(peerId)
      && talkContactPolicyAllowsPeer(peerId, policy.intakeFilters,
        policy.knownContactIds.map((userId) => ({ userId })), audience.peers.get(peerId)?.traveler ? new Set([peerId]) : undefined);
  }

  /** `only`: just these people (their link opened); everybody not served yet without it. */
  private async run(only?: ReadonlySet<string>): Promise<boolean> {
    const host = this.ports.host();
    const me = this.ports.identity();
    if (!host || !me || isTechSupportUser({ id: me.userId, stageName: me.stageName })) return false;
    const audience = this.audience(host);
    if (!audience) return false;
    const { roomId } = audience;
    const generation = this.generation;
    for (const id of this.checked) if (!audience.peers.has(id)) this.checked.delete(id);
    const pending = [...audience.peers.keys()].filter((id) => (!only || only.has(id)) && !this.checked.has(id) && this.permitted(audience, me, id));
    if (!pending.length) return false;
    const talkIds = await this.ports.core({ name: 'graph.broadcastIds' }) as string[];
    const current = () => generation === this.generation && this.ports.identity()?.userId === me.userId && this.audience(host);
    if (!current() || !talkIds.length) return false;
    let retry = false;

    // Whoever can be served now, first those whose link carries Talks already.
    const linked = pending.filter((peerId) => host.mesh.isLiveNeighbor(peerId))
      .sort((a, b) => Number(host.graph.isOpen(b)) - Number(host.graph.isOpen(a)));
    for (const peerId of pending) {
      if (host.mesh.isLiveNeighbor(peerId)) continue;
      retry = true;
      const pub = isPersonalListScope(roomId) && audience.peers.get(peerId)?.pub;
      if (pub) this.dial(host, peerId, pub);
    }
    for (let offset = 0; offset < linked.length; offset += PEER_BATCH) {
      if (!current()) break;
      const ready: string[] = [];
      await Promise.all(linked.slice(offset, offset + PEER_BATCH).map(async (peerId) => {
        const active = current();
        if (!active || !this.permitted(active, me, peerId)) return;
        if (host.mesh.isLiveNeighbor(peerId) && await host.graph.open(peerId)) ready.push(peerId);
        else retry = true;
      }));
      const complete = new Set(ready);
      for (let first = 0; first < talkIds.length && current() && ready.length; first += TALK_BATCH) {
        const allowed = new Set((await Promise.all(ready.map(async (peerId) => [peerId, await this.ports.blocked(me.userId, peerId)] as const)))
          .filter(([peerId, blocked]) => {
            if (blocked === null) { complete.delete(peerId); retry = true; }
            return blocked === false;
          }).map(([peerId]) => peerId));
        const guard: CoreBroadcastGuard = (peerId) => {
          const active = current();
          const expectedPub = active && active.peers.get(peerId)?.pub;
          return !!active && active.roomId === roomId && this.permitted(active, me, peerId)
            && (!expectedPub || expectedPub === host.mesh.neighborPub(peerId))
            && allowed.has(peerId) && host.mesh.isLiveNeighbor(peerId) && host.graph.isOpen(peerId);
        };
        const recipients = ready.filter(guard);
        // Not blocked, but the link is down or was just replaced: this batch is still owed to them.
        for (const peerId of allowed) if (!recipients.includes(peerId)) { complete.delete(peerId); retry = true; }
        if (!recipients.length) continue;
        const at = new Date().toISOString();
        const offers = talkIds.slice(first, first + TALK_BATCH).map((talkId) => ({
          talkId, recipients, context: { roomId, broadcastAt: at, authorName: me.stageName || me.userId },
        }));
        const request = { name: 'graph.broadcastOn', offers } as const;
        const { results } = await this.ports.core(request, guard) as CoreResponse<typeof request>;
        // Nothing came of it although everybody was there: without this line it cannot be seen (ten Talks, 2026-12-26).
        const unknown = results.filter((result) => 'error' in result || !result.known).length;
        if (unknown && recipients.every(guard)) this.ports.log(`[broadcast] ${unknown} of ${offers.length} Talk(s) could not be offered (not readable in the graph)`);
        results.forEach((result, i) => {
          if ('error' in result || result.waiting.length || Object.values(result.skipped).includes('ineligible')
            || (!result.known && recipients.some((id) => !guard(id)))) {
            retry = true;
            recipients.forEach((id) => complete.delete(id));
          }
          if ('sent' in result && result.sent.length) this.ports.offered(roomId, offers[i]!.talkId, result.sent, at);
        });
        if (!current()) break;
      }
      if (current()) for (const peerId of complete) this.checked.add(peerId);
    }
    return retry;
  }
}
