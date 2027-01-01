import type { SelectedCandidatePair } from '../../shared/wifi-direct-link';

/**
 * Moves a running link to another path while it goes on carrying messages (FEAT-15): the phone has
 * joined a Wi-Fi network, and the link runs over mobile data or a relay. Both sides look for their
 * addresses again and try them (an ICE restart, RFC 8445 §2.4); until a new path is found everything
 * takes the old one. What they tell each other goes over the link itself and through the hub.
 *
 * The side that offered when the link was made offers here too; the other one asks it to.
 */
export type PathMoveMessage =
  | { step: 'ask'; id: string }
  | { step: 'offer' | 'answer'; id: string; sdp: RTCSessionDescriptionInit }
  | { step: 'ice'; id: string; candidate: RTCIceCandidateInit };

export type PathMovePorts = {
  offers: () => boolean;
  /** The connection of the link while it is up and the other side is verified. */
  connection: () => RTCPeerConnection | null;
  pair: () => Promise<SelectedCandidatePair | null>;
  send: (message: PathMoveMessage) => Promise<void>;
  log: (line: string) => void;
};

/** An offer nobody answered by then is taken back: an app from before 1.0.530 does not know it. */
export const PATH_MOVE_ANSWER_MS = 10_000;
/** Between two moves of one link: a Wi-Fi network at the edge of its range comes and goes. */
export const PATH_MOVE_PAUSE_MS = 5_000;
/** How long a new path is looked for before the log says that the link stays where it is. */
const SETTLE_MS = 6_000;
const MAX_WAITING_ADDRESSES = 32;
const MAX_REMEMBERED = 64;

const newId = (): string => `path_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

type Move = {
  id: string;
  pc: RTCPeerConnection;
  startedAt: number;
  before: string;
  /** Their description is applied; their addresses can be tried. */
  described: boolean;
  theirs: RTCIceCandidateInit[];
  /** My addresses, until my description is out (then null: each goes at once). */
  mine: RTCIceCandidateInit[] | null;
};

const nameOf = (pair: SelectedCandidatePair | null): string => (pair ? `${pair.localAddress ?? '?'} ${pair.remoteAddress ?? '?'}` : '');

export class PathMove {
  private move: Move | null = null;
  private unanswered: ReturnType<typeof setTimeout> | null = null;
  private later: ReturnType<typeof setTimeout> | null = null;
  private lastAt = 0;
  /** What was taken already: each comes over the link and through the hub. */
  private taken: string[] = [];
  /** Their addresses that overtook their offer. */
  private early: Array<{ id: string; candidate: RTCIceCandidateInit }> = [];
  /** How often both sides have looked for a path of this link (tests, diagnostics). */
  looked = 0;

  constructor(private readonly ports: PathMovePorts) {}

  /** Look for a better path: mine, or one the other side asked for. */
  async seek(): Promise<void> {
    if (!this.ports.connection()) return;
    try {
      if (this.ports.offers()) await this.offer();
      else await this.ports.send({ step: 'ask', id: newId() });
    } catch (error) { this.ports.log(`no look for another path: ${String(error)}`); }
  }

  /** A step this connection cannot take ends the search, not the link: the old path carries on. */
  async receive(message: PathMoveMessage): Promise<void> {
    await this.take(message).catch((error) => this.ports.log(`${message?.step} for another path not applied: ${String(error)}`));
  }

  private async take(message: PathMoveMessage): Promise<void> {
    const pc = this.ports.connection();
    if (!pc || !message || typeof message !== 'object' || typeof message.id !== 'string') return;
    const name = `${message.step} ${message.id} ${message.step === 'ice' ? message.candidate?.candidate ?? '' : ''}`;
    if (this.taken.includes(name)) return;
    this.taken = [...this.taken.slice(1 - MAX_REMEMBERED), name];
    if (message.step === 'ask') { if (this.ports.offers()) await this.offer(); return; }
    if (message.step === 'offer') { if (!this.ports.offers()) await this.answer(pc, message.id, message.sdp); return; }
    const move = this.move;
    if (!move || move.pc !== pc || move.id !== message.id) {
      if (message.step === 'ice' && message.candidate && !this.ports.offers()) this.early = [...this.early.slice(1 - MAX_WAITING_ADDRESSES), message];
      return;
    }
    if (message.step === 'answer') {
      if (!this.ports.offers() || !this.unanswered) return;
      this.stopWaiting();
      await pc.setRemoteDescription(message.sdp);
      await this.described(move);
      void this.settle(move);
    } else if (message.step === 'ice' && message.candidate) {
      if (move.described) await pc.addIceCandidate(message.candidate).catch(() => undefined);
      else if (move.theirs.length < MAX_WAITING_ADDRESSES) move.theirs.push(message.candidate);
    }
  }

  /** An address of this phone was found. True when it belongs to a move and goes over the link. */
  takes(pc: RTCPeerConnection, candidate: RTCIceCandidateInit): boolean {
    const move = this.move;
    if (!move || move.pc !== pc) return false;
    if (move.mine) move.mine.push(candidate);
    else void this.ports.send({ step: 'ice', id: move.id, candidate }).catch(() => undefined);
    return true;
  }

  /**
   * How much longer a connection that says "disconnected" may only be looking for its new path. Chromium
   * says so for 0.2 s when it takes the offer, while messages go on. In a phone's node it means that the old
   * path is gone (mobile data ended): waiting would only delay a new link.
   */
  mayComeBackMs(pc: RTCPeerConnection): number {
    if (!this.move || this.move.pc !== pc || 'overFreeNetwork' in pc) return 0;
    return Math.max(0, this.move.startedAt + SETTLE_MS - Date.now());
  }

  /** The connection is gone, and with it what was under way. */
  stop(): void {
    this.stopWaiting();
    if (this.later) clearTimeout(this.later);
    this.later = null;
    this.move = null;
    this.lastAt = 0;
    this.looked = 0;
    this.taken = [];
    this.early = [];
  }

  private stopWaiting(): void {
    if (this.unanswered) clearTimeout(this.unanswered);
    this.unanswered = null;
  }

  private async offer(): Promise<void> {
    const pc = this.ports.connection();
    if (!pc) return;
    const pause = this.lastAt + PATH_MOVE_PAUSE_MS - Date.now();
    if (this.unanswered || pause > 0) {
      // Another network, or the other side's, since the last offer: once more after it.
      this.later ??= setTimeout(() => { this.later = null; void this.seek(); }, Math.max(pause, 500));
      (this.later as { unref?: () => void }).unref?.();
      return;
    }
    if (pc.signalingState !== 'stable') { this.ports.log(`no look for another path: the connection is at ${pc.signalingState}`); return; }
    this.lastAt = Date.now();
    this.unanswered = setTimeout(() => { void this.takeBack(pc); }, PATH_MOVE_ANSWER_MS);
    (this.unanswered as { unref?: () => void }).unref?.();
    const move = await this.begin(newId(), pc);     const offer = await pc.createOffer({ iceRestart: true });
    if (this.move !== move) return;
    await pc.setLocalDescription(offer);     await this.describeMine(move, 'offer', offer);
  }

  private async answer(pc: RTCPeerConnection, id: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    const move = await this.begin(id, pc);
    await pc.setRemoteDescription(sdp);
    await this.described(move);
    const answer = await pc.createAnswer();
    if (this.move !== move) return;
    await pc.setLocalDescription(answer);
    await this.describeMine(move, 'answer', answer);
    void this.settle(move);
  }

  private async begin(id: string, pc: RTCPeerConnection): Promise<Move> {
    // Set at once: their addresses can overtake my reading of the path.
    const move: Move = { id, pc, startedAt: Date.now(), before: '', described: false, theirs: this.early.filter((entry) => entry.id === id).map((entry) => entry.candidate), mine: [] };
    this.move = move;
    move.before = nameOf(await this.ports.pair());
    return move;
  }

  private async described(move: Move): Promise<void> {
    move.described = true;
    for (const candidate of move.theirs.splice(0)) await move.pc.addIceCandidate(candidate).catch(() => undefined);
  }

  private async describeMine(move: Move, step: 'offer' | 'answer', made: RTCSessionDescriptionInit): Promise<void> {
    if (this.move !== move || this.ports.connection() !== move.pc) return;
    const { type, sdp } = move.pc.localDescription ?? made;
    await this.ports.send({ step, id: move.id, sdp: { type, sdp: sdp ?? '' } });
    const waiting = move.mine ?? [];
    move.mine = null;
    for (const candidate of waiting) this.takes(move.pc, candidate);
  }

  private async takeBack(pc: RTCPeerConnection): Promise<void> {
    this.unanswered = null;
    this.move = null;
    if (this.ports.connection() !== pc || pc.signalingState !== 'have-local-offer') return;
    await pc.setLocalDescription({ type: 'rollback' }).catch(() => undefined);
    this.ports.log('stays on its path: the other side does not answer');
  }

  private async settle(move: Move): Promise<void> {
    this.looked += 1;
    while (this.move === move && this.ports.connection() === move.pc && Date.now() - move.startedAt < SETTLE_MS) {
      const pair = await this.ports.pair();
      if (pair && nameOf(pair) !== move.before) {
        (move.pc as { releaseOldRelays?: () => void }).releaseOldRelays?.();
        // The kinds of address only, never the addresses.
        this.ports.log(`moved to another path in ${Date.now() - move.startedAt} ms: my ${pair.localType ?? '?'}, their ${pair.remoteType ?? '?'}`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (this.move !== move || this.ports.connection() !== move.pc) return;
    (move.pc as { releaseOldRelays?: () => void }).releaseOldRelays?.();
    this.ports.log('stays on its path: no better one found');
  }
}
