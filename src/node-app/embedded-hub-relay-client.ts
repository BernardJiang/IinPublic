import { lookIntoMailbox, MAILBOX_LOOK_HEADER, type MailboxLook } from '../shared/mailbox-look';
import { classifyServerConnectorPath } from '../shared/p2p-runtime';
import type { User } from '../shared/types';
import type { MailboxEnvelope } from '../server/services/mailbox-store';
import { QUIET_LINE_GRACE_MS } from '../shared/quiet-line-pace';
import type { HubLineAnswer, HubLineRequest } from './hub-line';
import type { quietGet } from './quiet-get';
import type { RoomCreationCredit } from '../shared/room-creation-credit';
import { learnHubTime } from '../shared/hub-time';

export type RelayRoomMember = {
  userId: string;
  stageName: string;
  isTraveler?: boolean;
};

/** An envelope is up to 64 KB, and the sender waits for the hub's answer: longer than for a question, shorter than the page waits (15 s). */
const MAILBOX_POST_TIMEOUT_MS = 12_000;

export class EmbeddedHubRelayRequestError extends Error {
  constructor(
    readonly status: number,
    readonly responseBody: string,
    message: string,
  ) {
    super(message);
    this.name = 'EmbeddedHubRelayRequestError';
  }
}

/** When a link signal the hub did not take is sent again. A link attempt lasts 10 s. */
const SIGNAL_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000];

export type SignalingRelayFrame = {
  conversationId: string;
  kind: string;
  senderPeerId: string;
  senderPub: string;
  recipientPub: string;
  signalCiphertext: string;
  timestamp: string;
  payloadHash: string;
  signature: string;
  nonce: string;
  createdAt?: string;
  expiresAt?: string;
};

export type TouchMemberOptions = {
  stageName?: string;
  lastSeen?: string;
  isTraveler?: boolean;
};

export type RelayTurnCredentials = {
  username: string;
  credential: string;
  ttl: number;
  urls: string[];
};

export interface EmbeddedHubRelayClientLike {
  listMembers(chatroomId: string): Promise<RelayRoomMember[]>;
  addMember(
    chatroomId: string,
    userId: string,
    stageName?: string,
    isTraveler?: boolean,
  ): Promise<void>;
  touchMember(chatroomId: string, userId: string, options?: TouchMemberOptions): Promise<void>;
  removeMember(chatroomId: string, userId: string): Promise<void>;
  /** `have`: the frames the asker has already (`signalingFrameTag`), joined by dots. */
  listSignalingFrames(conversationId: string, recipientPub?: string, have?: string): Promise<SignalingRelayFrame[]>;
  postSignalingFrame(conversationId: string, frame: SignalingRelayFrame): Promise<void>;
  getPublicUser(userId: string): Promise<Partial<User> | null>;
  /** `signed`: the whole record as its owner signed it (src/shared/own-word.ts). */
  upsertPublicUser(user: Partial<User> & { id: string; signed?: string }): Promise<void>;
  getTurnCredentials(): Promise<RelayTurnCredentials>;
  /**
   * docs/TODO.md K7 follow-on: the delegate-request/grant/FAQ-bundle paths have an
   * "embedded node dials the hub for discovery only" gap — a candidate's signed delegate request, and a delegate's published FAQ-bundle answer,
   * are plain Gun writes that never reach the real hub's graph from a native device without an
   * explicit relay, and a native device can never read the delegate roster or FAQ bundle back
   * without one either (found via a real-hardware test: 09-android-techsupport-delegate-answers).
   */
  postDelegateRequest(request: unknown): Promise<void>;
  getDelegateRequest?(requestId: string): Promise<unknown | null>;
  postDelegateGrant?(grant: unknown): Promise<void>;
  listDelegateGrants(): Promise<unknown[]>;
  /** Targeted (remote) delegate invites — optional like postDelegateGrant. */
  postTargetedDelegateInvite?(invite: unknown): Promise<void>;
  getTargetedDelegateInvite?(targetPub: string): Promise<unknown | null>;
  /**
   * OPEN-29: same "embedded node dials the hub for discovery only" gap, one layer up — a native
   * device needs to be able to discover a published recovery anchor record too, arguably more
   * urgently than a delegate grant during an actual incident. Optional (like postDelegateGrant)
   * so existing EmbeddedHubRelayClientLike test doubles don't need updating to keep compiling.
   */
  listRecoveryAnchors?(): Promise<unknown[]>;
  postRecoveryAnchor?(record: unknown): Promise<void>;
  /**
   * docs/TODO.md OPEN-31: per-entry FAQ records, addressed by questionKey. Optional (like the
   * recovery methods) so existing EmbeddedHubRelayClientLike test doubles keep compiling.
   */
  getFaqEntry?(questionKey: string): Promise<unknown | null>;
  listFaqEntries?(limit?: number): Promise<unknown[]>;
  postFaqEntry?(entry: unknown): Promise<void>;
  /**
   * docs/TODO.md K7 follow-on, second layer: `mailbox-routes.ts`'s generic store
   * (`MailboxStore`) is per-server in-memory with NO relay — only mail addressed to
   * `TECHSUPPORT_ROOT_USER_ID` gets the durable, hub-visible `TechSupportDurableStore` instead.
   * A delegate is an ORDINARY user id, so fan-out mail addressed to one lands in the generic
   * store — invisible to the delegate's own separate device/process without this relay. Same
   * real-hardware finding as the two relays above (09-android-techsupport-delegate-answers).
   */
  postMailboxEnvelope(recipientId: string, envelope: { id: string; ciphertext: string; ttlMs?: number }): Promise<void>;
  /** `signed`: the page's own signature, for a node that has no keys. */
  listMailboxEnvelopes(recipientId: string, signed?: string): Promise<MailboxEnvelope[]>;
  /** Ack a hub envelope after this embedded node has durably processed it. */
  deleteMailboxEnvelope?(recipientId: string, envelopeId: string, proof?: string, signed?: string): Promise<void>;
  /** OPEN-44: the hub's mailbox long-poll (ids only). Optional for test doubles. */
  waitMailbox?(recipientId: string, since: string, timeoutMs: number, signal?: AbortSignal, signed?: string, line?: Pick<HubLineRequest, 'knocks' | 'onHeld'>):
    Promise<{ changed: boolean; ids: string[]; latest: string } & HubLineAnswer>;
  /**
   * Generic counterpart to the bespoke relays above, for src/server/routes/graph-relay-routes.ts's
   * small allowlist of opaque-JSON-blob Gun paths (identity-linking, WP5 device-sync — see that
   * file's own doc comment). One pair of methods instead of one bespoke pair per path: every path
   * on the allowlist has the identical shape (write once, read back, no server-side validation).
   */
  getGraphBlob(segments: readonly string[]): Promise<unknown | null>;
  putGraphBlob(segments: readonly string[], data: unknown): Promise<void>;
  /**
   * §16.5/§16.8 attestation verifier — same "the embedded node must never hold the secret" shape
   * as getTurnCredentials above (see that method's doc comment: an on-device server's own apiBase
   * IS its local loopback origin, so the client always calls its own embedded server first). The
   * verifier's ECDSA signing key is exactly that kind of secret: baking it into every distributed
   * APK would let anyone extract it and forge a passing `OfficialBuildCredential` for a modified
   * build, defeating the entire point of the check. So the embedded node holds no verifier key at
   * all (attestation-routes.ts's own `ATTESTATION_VERIFIER_KEY_FILE`-gated startup already 503s
   * locally when unset) and instead forwards the three attestation routes to the real hub over
   * this same relay client, exactly like TURN credentials.
   *
   * Unlike every other relay method on this interface, these three surface the hub's exact HTTP
   * status and body rather than throwing generically on a non-2xx response (`request()`'s usual
   * behavior) or silently falling back to a soft default (TURN's STUN-only fallback) — a failed
   * attestation attempt has a specific, meaningful reason (expired challenge, wrong package,
   * unofficial signing key, …) that the phone's own UI should be able to surface, not swallow.
   * Optional, matching the rest of this interface's newer additions, so existing
   * EmbeddedHubRelayClientLike test doubles keep compiling without updating them.
   */
  postAttestationChallenge?(body: unknown): Promise<{ status: number; body: unknown }>;
  postAttestationVerify?(body: unknown): Promise<{ status: number; body: unknown }>;
  getAttestationVerifierKeys?(): Promise<{ status: number; body: unknown }>;
  /**
   * OPEN-40-G2: the browser inside a native app talks to its loopback embedded node. Nearby
   * (cards, introductions, statistics) and the room list are shared hub metadata, so a connected
   * embedded node forwards them to the hub, keeping the hub's exact status.
   */
  forwardHubApi?(
    path: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number,
  ): Promise<{ status: number; body: unknown }>;
  /**
   * Places are public signed descriptors that every device must be able to list, so a room
   * created on a phone is published at the hub (which verifies it itself) and the phone lists the
   * hub's rooms. Without these an Android-created Place existed only on its creator's phone.
   * Optional so existing test doubles keep compiling.
   */
  publishChatroom?(body: unknown): Promise<{ status: number; body: unknown }>;
  listChatrooms?(creatorPub?: string): Promise<unknown[]>;
  /**
   * Blocks are pair records the blocked person's device must also see (their peer view shows
   * "Profile unavailable"). A phone writes them to its own store, which never syncs to the hub in
   * relay mode, so the node forwards them and asks the hub for status. Optional for test doubles.
   */
  setBlock?(blockerId: string, targetId: string, blocked: boolean, signed?: string): Promise<void>;
  getBlockStatus?(viewerId: string, targetId: string): Promise<{ blocked: boolean; blockedBy: boolean }>;
  setFriendMark?(
    markerUserId: string,
    targetUserId: string,
    mark: unknown,
  ): Promise<{ changed: boolean; friendsCount: number }>;
  setPersonMark?(markerUserId: string, targetUserId: string, mark: unknown): Promise<{ status: number; body: unknown }>;
  getCredit?(userId: string, viewerId: string): Promise<{ status: number; body: unknown }>;
  getRoomCreationCredit?(userId: string, creatorPub: string): Promise<RoomCreationCredit>;
}

export function assertRelayMetadataPath(path: string[] | string): void {
  const classification = classifyServerConnectorPath(path);
  if (classification.kind !== 'relay-metadata' || classification.serverCanPersistBody) {
    const printable = Array.isArray(path) ? path.join('/') : path;
    throw new Error(
      `embedded hub relay refuses non-metadata path "${printable}" (${classification.kind})`,
    );
  }
}

/**
 * Room membership calls get longer than the default timeout: the hub answers an empty room only
 * after its storage reads time out (~2.6 s), so the first person entering a new room timed out.
 */
export const ROOM_MEMBERSHIP_TIMEOUT_MS = 8_000;

export class EmbeddedHubRelayClient implements EmbeddedHubRelayClientLike {
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;
  private readonly quiet: typeof quietGet;
  /** The hub answered a request, whatever it said: there is a network (`hub-outbox.ts`). */
  onAnswer?: () => void;
  /** The hub did not answer a request in its time, or could not be reached. */
  onNoAnswer?: () => void;

  /** `quiet`: how to ask for something that may take minutes. Handed in, because it needs Node, and this file also runs in a page. */
  constructor(params: { upstreamHubBaseUrl: string; requestTimeoutMs?: number; quiet?: typeof quietGet }) {
    this.quiet = params.quiet ?? ((url, { headers, signal }) => fetch(url, { headers: headers ?? {}, ...(signal ? { signal } : {}) }));
    this.baseUrl = params.upstreamHubBaseUrl.replace(/\/+$/, '');
    this.requestTimeoutMs = params.requestTimeoutMs ?? 2_500;
  }

  async listMembers(chatroomId: string): Promise<RelayRoomMember[]> {
    assertRelayMetadataPath(['chatrooms', chatroomId, 'users']);
    const response = await this.request(
      `/api/chatrooms/${encodeURIComponent(chatroomId)}/members`,
      {},
      ROOM_MEMBERSHIP_TIMEOUT_MS,
    );
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) return [];
    return rows
      .map((row) => {
        if (!row || typeof row !== 'object') return null;
        const record = row as { userId?: unknown; stageName?: unknown; isTraveler?: unknown };
        const userId = String(record.userId || '').trim();
        if (!userId) return null;
        return {
          userId,
          stageName: String(record.stageName || userId),
          ...(typeof record.isTraveler === 'boolean' ? { isTraveler: record.isTraveler } : {}),
        };
      })
      .filter((row): row is RelayRoomMember => row !== null);
  }

  async addMember(
    chatroomId: string,
    userId: string,
    stageName?: string,
    isTraveler = false,
  ): Promise<void> {
    assertRelayMetadataPath(['chatrooms', chatroomId, 'users', userId]);
    await this.request(`/api/chatrooms/${encodeURIComponent(chatroomId)}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        stageName: stageName || userId,
        isTraveler,
      }),
    }, ROOM_MEMBERSHIP_TIMEOUT_MS);
  }

  async touchMember(
    chatroomId: string,
    userId: string,
    options: TouchMemberOptions = {},
  ): Promise<void> {
    assertRelayMetadataPath(['chatrooms', chatroomId, 'users', userId]);
    await this.request(
      `/api/chatrooms/${encodeURIComponent(chatroomId)}/members/${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      },
    );
  }

  async removeMember(chatroomId: string, userId: string): Promise<void> {
    assertRelayMetadataPath(['chatrooms', chatroomId, 'users', userId]);
    await this.request(
      `/api/chatrooms/${encodeURIComponent(chatroomId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    );
  }

  async listSignalingFrames(
    conversationId: string,
    recipientPub?: string,
    have?: string,
  ): Promise<SignalingRelayFrame[]> {
    const params = new URLSearchParams();
    if (recipientPub) params.set('recipientPub', recipientPub);
    if (have) params.set('have', have);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    const response = await this.request(
      `/api/p2p/signaling-relay/${encodeURIComponent(conversationId)}${suffix}`,
    );
    const body = (await response.json()) as { frames?: unknown[] };
    return Array.isArray(body.frames)
      ? body.frames.filter((frame): frame is SignalingRelayFrame => !!frame && typeof frame === 'object') as SignalingRelayFrame[]
      : [];
  }

  /**
   * Pass a link signal on to the hub. Resolves after the first try; one the hub did not take (a mobile
   * network slower than the request limit, a lost connection) is tried again behind it. It used to be
   * dropped without a word, and the two phones waited 10 s for their next attempt (2026-12-24).
   */
  async postSignalingFrame(conversationId: string, frame: SignalingRelayFrame): Promise<void> {
    if (!(await this.trySignal(conversationId, frame))) void this.resendSignal(conversationId, frame);
  }

  private async resendSignal(conversationId: string, frame: SignalingRelayFrame): Promise<void> {
    for (const [index, delay] of SIGNAL_RETRY_DELAYS_MS.entries()) {
      await new Promise((resolve) => { (setTimeout(resolve, delay) as { unref?: () => void }).unref?.(); });
      if (!(await this.trySignal(conversationId, frame))) continue;
      console.info(`[p2p] ${conversationId.slice(-8)} ${frame.kind} reached the hub on try ${index + 2}`);
      return;
    }
    console.info(`[p2p] ${conversationId.slice(-8)} ${frame.kind} did not reach the hub`);
  }

  /** False: worth another try. The hub knows a signal by its nonce, so one it has already is refused (400). */
  private async trySignal(conversationId: string, frame: SignalingRelayFrame): Promise<boolean> {
    try {
      await this.sendSignal(conversationId, frame);
      return true;
    } catch (error) {
      return error instanceof EmbeddedHubRelayRequestError && error.status < 500;
    }
  }

  private async sendSignal(conversationId: string, frame: SignalingRelayFrame): Promise<void> {
    await this.request(`/api/p2p/signaling-relay/${encodeURIComponent(conversationId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(frame),
    });
  }

  async getPublicUser(userId: string): Promise<Partial<User> | null> {
    // A hub public-user read overlays the live Gun node, profile foundation, reputation and age
    // verification. On the phone route that regularly takes ~3.6 s, so the generic 2.5 s relay
    // budget made every cross-phone key lookup abort before a direct P2P channel could start.
    const response = await this.request(
      `/api/users/${encodeURIComponent(userId)}`,
      {},
      ROOM_MEMBERSHIP_TIMEOUT_MS,
    );
    return (await response.json()) as Partial<User>;
  }

  async upsertPublicUser(user: Partial<User> & { id: string; signed?: string }): Promise<void> {
    await this.request('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(user),
    }, ROOM_MEMBERSHIP_TIMEOUT_MS);
  }

  async postDelegateRequest(request: unknown): Promise<void> {
    await this.request('/api/support/delegate-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
  }

  async getDelegateRequest(requestId: string): Promise<unknown | null> {
    const response = await this.request(`/api/support/delegate-requests/${encodeURIComponent(requestId)}`);
    return response.ok ? await response.json() : null;
  }

  async postDelegateGrant(grant: unknown): Promise<void> {
    await this.request('/api/support/delegate-grants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(grant),
    });
  }

  async postTargetedDelegateInvite(invite: unknown): Promise<void> {
    await this.request('/api/support/delegate-invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(invite),
    });
  }

  async getTargetedDelegateInvite(targetPub: string): Promise<unknown | null> {
    const response = await this.request(`/api/support/delegate-invites/${encodeURIComponent(targetPub)}`);
    return response.ok ? await response.json() : null;
  }

  async listDelegateGrants(): Promise<unknown[]> {
    const response = await this.request('/api/support/delegate-grants');
    const body = (await response.json()) as { grants?: unknown[]; revocations?: unknown[] };
    return [
      ...(Array.isArray(body.grants) ? body.grants : []),
      ...(Array.isArray(body.revocations) ? body.revocations : []),
    ];
  }

  async postRecoveryAnchor(record: unknown): Promise<void> {
    await this.request('/api/support/recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    });
  }

  async listRecoveryAnchors(): Promise<unknown[]> {
    const response = await this.request('/api/support/recovery');
    const body = (await response.json()) as { current?: unknown; history?: unknown[] };
    return [
      ...(body.current ? [body.current] : []),
      ...(Array.isArray(body.history) ? body.history : []),
    ];
  }

  async getFaqEntry(questionKey: string): Promise<unknown | null> {
    const response = await this.request(`/api/support/faq-entries/${encodeURIComponent(questionKey)}`);
    const body = (await response.json()) as { entry?: unknown };
    return body.entry ?? null;
  }

  async listFaqEntries(limit?: number): Promise<unknown[]> {
    const query = limit ? `?limit=${encodeURIComponent(String(limit))}` : '';
    const response = await this.request(`/api/support/faq-entries${query}`);
    const body = (await response.json()) as { entries?: unknown[] };
    return Array.isArray(body.entries) ? body.entries : [];
  }

  async postFaqEntry(entry: unknown): Promise<void> {
    await this.request('/api/support/faq-entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  }

  async postMailboxEnvelope(recipientId: string, envelope: { id: string; ciphertext: string; ttlMs?: number }): Promise<void> {
    await this.request(`/api/mailbox/${encodeURIComponent(recipientId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
    }, MAILBOX_POST_TIMEOUT_MS);
  }

  /** Signs this node's looks into its person's mailbox, with the keys it holds for them. */
  mailboxLook: MailboxLook | undefined;

  private lookFor(signed?: string): MailboxLook {
    return {
      headers: async (userId) => {
        const own = await this.mailboxLook?.headers(userId) ?? {};
        return Object.keys(own).length || !signed ? own : { [MAILBOX_LOOK_HEADER]: signed };
      },
      correct: (hubTime) => this.mailboxLook?.correct?.(hubTime),
    };
  }

  async listMailboxEnvelopes(recipientId: string, signed?: string): Promise<MailboxEnvelope[]> {
    const response = await lookIntoMailbox(this.lookFor(signed), recipientId, (headers) =>
      this.request(`/api/mailbox/${encodeURIComponent(recipientId)}?proves=1`, { headers }, this.requestTimeoutMs, [401]));
    if (!response.ok) throw new EmbeddedHubRelayRequestError(response.status, '', 'the hub wants a signature to look into this mailbox');
    const body = (await response.json()) as { envelopes?: unknown[] };
    return Array.isArray(body.envelopes)
      ? (body.envelopes.filter((e): e is MailboxEnvelope => !!e && typeof e === 'object') as MailboxEnvelope[])
      : [];
  }

  async deleteMailboxEnvelope(recipientId: string, envelopeId: string, proof?: string, signed?: string): Promise<void> {
    await this.request(
      `/api/mailbox/${encodeURIComponent(recipientId)}/${encodeURIComponent(envelopeId)}`,
      {
        method: 'DELETE',
        headers: { ...await this.lookFor(signed).headers(recipientId), ...(proof ? { 'Content-Type': 'application/json' } : {}) },
        ...(proof ? { body: JSON.stringify({ proof }) } : {}),
      },
    );
  }

  async waitMailbox(
    recipientId: string,
    since: string,
    timeoutMs: number,
    signal?: AbortSignal,
    signed?: string,
    line?: Pick<HubLineRequest, 'knocks' | 'onHeld'>,
  ): Promise<{ changed: boolean; ids: string[]; latest: string } & HubLineAnswer> {
    const params = new URLSearchParams({
      since, timeoutMs: String(timeoutMs), proves: '1', held: '1',
      ...(line?.knocks ? { knocks: line.knocks.channel, after: String(line.knocks.after) } : {}),
    });
    const response = await lookIntoMailbox(this.lookFor(signed), recipientId, (headers) => this.quiet(
      `${this.baseUrl}/api/mailbox/${encodeURIComponent(recipientId)}/wait?${params.toString()}`,
      { headers, signal, timeoutMs: timeoutMs + QUIET_LINE_GRACE_MS, onHeld: line?.onHeld },
    ));
    this.onAnswer?.();
    if (!response.ok) throw new EmbeddedHubRelayRequestError(response.status, '', `mailbox wait failed with ${response.status}`);
    const body = (await response.json()) as { changed?: unknown; ids?: unknown; latest?: unknown; knocks?: unknown; cursor?: unknown };
    return {
      changed: body.changed === true,
      ids: Array.isArray(body.ids) ? body.ids.map(String) : [],
      latest: typeof body.latest === 'string' ? body.latest : since,
      ...(Array.isArray(body.knocks) ? { knocks: body.knocks } : {}),
      ...(typeof body.cursor === 'number' ? { cursor: body.cursor } : {}),
    };
  }

  async getGraphBlob(segments: readonly string[]): Promise<unknown | null> {
    const response = await this.request(`/api/relay/graph/${segments.map(encodeURIComponent).join('/')}`);
    const body = (await response.json()) as { data?: unknown };
    return body.data ?? null;
  }

  async putGraphBlob(segments: readonly string[], data: unknown): Promise<void> {
    await this.request(`/api/relay/graph/${segments.map(encodeURIComponent).join('/')}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data }),
    });
  }

  async getTurnCredentials(): Promise<RelayTurnCredentials> {
    const response = await this.request('/api/turn-credentials');
    const body = (await response.json()) as Partial<RelayTurnCredentials>;
    return {
      username: String(body.username || ''),
      credential: String(body.credential || ''),
      ttl: Number(body.ttl) || 0,
      urls: Array.isArray(body.urls) ? body.urls.filter((url): url is string => typeof url === 'string') : [],
    };
  }

  async postAttestationChallenge(body: unknown): Promise<{ status: number; body: unknown }> {
    return this.forwardJson('/api/attestation/challenge', 'POST', body);
  }

  async postAttestationVerify(body: unknown): Promise<{ status: number; body: unknown }> {
    return this.forwardJson('/api/attestation/verify', 'POST', body);
  }

  async getAttestationVerifierKeys(): Promise<{ status: number; body: unknown }> {
    return this.forwardJson('/api/attestation/verifier-keys', 'GET');
  }

  async forwardHubApi(
    path: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number,
  ): Promise<{ status: number; body: unknown }> {
    if (
      !/^\/api\/(?:active-rooms|nearby\/v3)(?:\/|\?|$)/.test(path)
      && !/^\/api\/chatrooms\/[^/?]+\/messages(?:\?|$)/.test(path)
      && path !== '/api/downloads'
    ) {
      throw new Error(`embedded hub relay refuses path "${path}"`);
    }
    return this.forwardJson(path, method, body, timeoutMs);
  }

  async publishChatroom(body: unknown): Promise<{ status: number; body: unknown }> {
    return this.forwardJson('/api/chatrooms', 'POST', body, ROOM_MEMBERSHIP_TIMEOUT_MS);
  }

  async setBlock(blockerId: string, targetId: string, blocked: boolean, signed?: string): Promise<void> {
    const base = `/api/users/${encodeURIComponent(blockerId)}/blocks`;
    if (blocked) {
      await this.request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId, ...(signed ? { signed } : {}) }),
      });
    } else {
      await this.request(`${base}/${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
        ...(signed ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signed }) } : {}),
      });
    }
  }

  async getBlockStatus(viewerId: string, targetId: string): Promise<{ blocked: boolean; blockedBy: boolean }> {
    const response = await this.request(
      `/api/users/${encodeURIComponent(viewerId)}/block-status/${encodeURIComponent(targetId)}`,
    );
    const body = (await response.json()) as { blocked?: unknown; blockedBy?: unknown };
    return { blocked: body.blocked === true, blockedBy: body.blockedBy === true };
  }

  async setFriendMark(
    markerUserId: string,
    targetUserId: string,
    mark: unknown,
  ): Promise<{ changed: boolean; friendsCount: number }> {
    const response = await this.request(
      `/api/users/${encodeURIComponent(markerUserId)}/friend-marks/${encodeURIComponent(targetUserId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mark),
      },
    );
    const body = await response.json() as { changed?: unknown; friendsCount?: unknown };
    return {
      changed: body.changed === true,
      friendsCount: Math.max(0, Math.floor(Number(body.friendsCount) || 0)),
    };
  }

  setPersonMark(markerUserId: string, targetUserId: string, mark: unknown): Promise<{ status: number; body: unknown }> {
    return this.forwardJson(
      `/api/users/${encodeURIComponent(markerUserId)}/person-marks/${encodeURIComponent(targetUserId)}`, 'PUT', mark, ROOM_MEMBERSHIP_TIMEOUT_MS,
    );
  }

  getCredit(userId: string, viewerId: string): Promise<{ status: number; body: unknown }> {
    return this.forwardJson(`/api/users/${encodeURIComponent(userId)}/credit?viewerId=${encodeURIComponent(viewerId)}`, 'GET');
  }

  async getRoomCreationCredit(userId: string, creatorPub: string): Promise<RoomCreationCredit> {
    const response = await this.request(
      `/api/users/${encodeURIComponent(userId)}/room-creation-credit?creatorPub=${encodeURIComponent(creatorPub)}`,
      {},
      ROOM_MEMBERSHIP_TIMEOUT_MS,
    );
    return await response.json() as RoomCreationCredit;
  }

  async listChatrooms(creatorPub?: string): Promise<unknown[]> {
    const query = creatorPub ? `?creatorPub=${encodeURIComponent(creatorPub)}` : '';
    const response = await this.request(`/api/chatrooms${query}`, {}, ROOM_MEMBERSHIP_TIMEOUT_MS);
    const rows = (await response.json()) as unknown;
    return Array.isArray(rows) ? rows : [];
  }

  /**
   * Like `request()` below, but returns the hub's status/body instead of throwing on a non-2xx
   * response — see the doc comment on the three attestation methods above for why this route
   * family needs the real status preserved rather than either a thrown error or a soft fallback.
   */
  private async forwardJson(
    path: string,
    method: string,
    body?: unknown,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<{ status: number; body: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        ...(body !== undefined
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
        signal: controller.signal,
      }).catch((error) => { this.onNoAnswer?.(); throw error; });
      this.onAnswer?.();
      const parsed = await response.json().catch(() => ({}));
      return { status: response.status, body: parsed };
    } finally {
      clearTimeout(timer);
    }
  }

  /** `returned`: statuses that the caller handles itself instead of getting an error. */
  private async request(path: string, init: RequestInit = {}, timeoutMs = this.requestTimeoutMs, returned: readonly number[] = []): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const askedAt = Date.now();
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
      }).catch((error) => { this.onNoAnswer?.(); throw error; });
      learnHubTime(response, askedAt);
      this.onAnswer?.();
      if (!response.ok && !returned.includes(response.status)) {
        const text = await response.text().catch(() => '');
        throw new EmbeddedHubRelayRequestError(
          response.status,
          text,
          `embedded hub relay ${init.method || 'GET'} ${path} failed with ${response.status}: ${text.slice(0, 200)}`,
        );
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }
}
