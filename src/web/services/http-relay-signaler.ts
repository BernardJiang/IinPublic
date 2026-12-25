import { SIGNALING_TTL_SECONDS, signalingFrameTag, type P2PSignalingEnvelope } from '../../shared/p2p-runtime';
import { BoundedNonceCache, SIGNED_FRAME_NONCE_LIFETIME_MS } from '../../shared/p2p-abuse-defense';
import type { PostSignalingBody, SignalingTransport } from './signaling-transport';
import { handleSignalingFrame } from './gun-pubsub-signaler';

import { fetchWithTimeout } from './fetch-with-timeout';

/** A hung poll used to stop polling for good (the next one is scheduled after it returns). */
const boundedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => fetchWithTimeout(input, init, 10_000);
/** Frames one poll names at most (9 characters each). */
const SIGNALING_HAVE_MAX = 64;
/** Time between two polls while in a hurry (`hurry`). */
export const SIGNALING_HURRY_POLL_MS = 600;
type SignalingRelayResponse = {
  conversationId: string;
  frames?: unknown[];
};

export class HttpRelaySignaler implements SignalingTransport {
  private readonly nonces = new BoundedNonceCache(10_000, SIGNED_FRAME_NONCE_LIFETIME_MS);
  /**
   * Frames taken, and when: each poll names them and is not sent them again. Every answer used to hold
   * all frames of the last two minutes, 1–3 KB each, every 0.6 s: after five attempts to connect that
   * was more than a weak signal carries, and nothing else got through (2026-12-25).
   */
  private readonly taken = new Map<string, number>();
  private hurryUntil = 0;
  /** Asks now instead of at the next poll; null while no poll waits. */
  private pollNow: (() => void) | null = null;

  constructor(
    private readonly apiBase: string,
    /** Poll interval in ms; a function lets the session slow down once its link is up. */
    private readonly pollMs: number | (() => number) = 600,
  ) {}

  hurry(forMs: number): void {
    // In a hurry already: the next poll is at most SIGNALING_HURRY_POLL_MS away.
    const hurrying = Date.now() < this.hurryUntil;
    this.hurryUntil = Date.now() + forMs;
    if (!hurrying) this.pollNow?.();
  }

  connected(): void { this.hurryUntil = 0; }

  private nextPollMs(): number {
    const usual = typeof this.pollMs === 'function' ? this.pollMs() : this.pollMs;
    return Date.now() < this.hurryUntil ? Math.min(usual, SIGNALING_HURRY_POLL_MS) : usual;
  }

  async post(conversationId: string, body: PostSignalingBody): Promise<void> {
    const response = await boundedFetch(
      `${this.apiBase}/api/p2p/signaling-relay/${encodeURIComponent(conversationId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      // Surface the server's rejection reason (e.g. 'invalid signature', 'duplicate
      // nonce', 'stale timestamp'): a bare status made recurring 400 loops undiagnosable.
      let reason = '';
      try {
        reason = String(((await response.json()) as { error?: string }).error || '');
      } catch { /* body not JSON */ }
      throw new Error(`HTTP signaling relay POST failed: ${response.status}${reason ? ` (${reason})` : ''}`);
    }
  }

  startPolling(
    conversationId: string,
    localPub: string,
    onEnvelope: (envelope: P2PSignalingEnvelope, payload: unknown) => void | Promise<void>,
  ): () => void {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const pollNow = () => { if (timer) clearTimeout(timer); void poll(); };
    const poll = async () => {
      if (stopped) return;
      if (this.pollNow === pollNow) this.pollNow = null;
      try {
        const params = new URLSearchParams({ recipientPub: localPub });
        // The server forgets a frame after its lifetime, and so does this list.
        for (const [tag, at] of this.taken) if (Date.now() - at > 2 * SIGNALING_TTL_SECONDS * 1000) this.taken.delete(tag);
        if (this.taken.size) params.set('have', [...this.taken.keys()].slice(-SIGNALING_HAVE_MAX).join('.'));
        const response = await boundedFetch(
          `${this.apiBase}/api/p2p/signaling-relay/${encodeURIComponent(conversationId)}?${params.toString()}`,
          { cache: 'no-store' },
        );
        if (stopped) return;
        if (response.ok) {
          const body = (await response.json()) as SignalingRelayResponse;
          for (const frame of body.frames ?? []) {
            if (stopped) break;
            await handleSignalingFrame(frame, localPub, this.nonces, onEnvelope, () => !stopped);
            const { senderPeerId, nonce } = (frame ?? {}) as { senderPeerId?: unknown; nonce?: unknown };
            if (typeof nonce === 'string' && this.nonces.has(`${String(senderPeerId)}:${nonce}`)) this.taken.set(signalingFrameTag(nonce), Date.now());
          }
        }
      } catch {
        // Signaling is best-effort; Gun pub/sub or the next HTTP poll may still deliver.
      } finally {
        if (!stopped) {
          timer = setTimeout(poll, this.nextPollMs());
          this.pollNow = pollNow;
        }
      }
    };

    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (this.pollNow === pollNow) this.pollNow = null;
    };
  }
}
