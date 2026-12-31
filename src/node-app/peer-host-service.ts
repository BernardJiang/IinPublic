/**
 * The peer host in the embedded node (owner direction 2026-12-06): one `PeerHost` per identity,
 * owned by this process whether or not a window is open. The GUI is its client over the core
 * channel (`src/peer-host/protocol.ts`): it starts it with my identity and settings, sends mesh
 * and Nearby commands, and long-polls `peer.events` for what happened, with its own cursor.
 */
import type { MailboxLook } from '../shared/mailbox-look';
import { PeerKeyBook } from '../core/peer-key-book';
import { activeNetworkOf, type ActiveNetwork } from './active-network';
import { listP2PSessions } from '../web/services/p2p-webrtc-session';
import fs from 'fs';
import SEA from 'gun/sea';
import path from 'path';
import type { CoreRequest, CoreResponse } from '../core/protocol';
import type { CoreBroadcastGuard, CoreChangeSource } from '../core/core-runtime';
import { fetchWithTimeout } from '../web/services/fetch-with-timeout';
import { BroadcastCatchUp } from './broadcast-catch-up';
import { addGunPeers } from '../core/gun-peers';
import { NEARBY_V3_ROOM_ID } from '../shared/nearby-rooms';
import { publicLocationPrecisionMeters, publicLocationWithHysteresis, type PublicLocation } from '../shared/public-location';
import { isAwayFromPlace, PlaceAutoLeave, PLACE_IDLE_MS } from '../shared/place-leave-rules';
import { quietStateFor } from '../shared/quiet-places';
import type { LocalSearchSettings } from '../shared/nearby-local-search';
import type { NearbyCard } from '../shared/nearby-v3-card';
import { NEARBY_V3_DEFAULTS } from '../shared/nearby-v3-config';
import type { LocationFollowMode, NativeRadioLink, RadioSnapshot } from './native-radio-link';
import { NearbyClosePeople } from './nearby-close-people';
import { NearbyLocalSearch } from './nearby-local-search';
import type { GraphEvent } from '../core/device-graph/sync/graph-host';
import { localPeerHostTestHooks, PeerHost, type PeerHostEvent, type PeerHostIdentity } from '../peer-host/peer-host';
import {
  PEER_HOST_CAPABILITY,
  type PeerHostCall,
  type PeerHostEventsAnswer,
  type PeerHostRequest,
  type PeerHostSettings,
  type PeerHostState,
} from '../peer-host/protocol';
import {
  ProtocolManifestController, PROTOCOL_MANIFEST_ARCHIVE_STORAGE_KEY, PROTOCOL_MANIFEST_CHECKPOINT_STORAGE_KEY,
} from '../shared/protocol-manifest-controller';
import {
  BUNDLED_PROTOCOL_MANIFEST_HISTORY,
  PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
  PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
} from '../shared/production-protocol-manifest';
import type { NearbyV3Runtime } from '../web/services/nearby-v3-runtime';
import { UnattendedTalks } from '../peer-host/unattended-talks';
import { DmHost, isDmCall, type DmCall, type DmContentPort, type DmHostPorts, type GuiCallMethod } from '../peer-host/dm-host';
import { onP2PVersionMismatch, setP2PContactIdentityResolver } from '../web/services/p2p-webrtc-session';
import { ATTACHMENT_SHARE_SENT_KEY, UnattendedMatches } from '../peer-host/unattended-matches';
import { AttachmentShareEffects } from '../core/attachment-share-effects';
import { attachmentShareKeyPayload, attachmentSharePayload } from '../core/attachment-share';
import { encryptPairResponse } from '../core/pair-response-crypto';
import { mailboxEnvelopeId } from '../core/mailbox-delivery';


/**
 * No `peer.events` poll for this long means no window: the node takes arriving Talks itself.
 * A window polls again within ~20 s (its wait), so the gap is only a closed or frozen one.
 */
const UNATTENDED_GRACE_MS = Number(process.env.IINPUBLIC_UNATTENDED_GRACE_MS) || 30_000;
/** A location this recent says where the phone is now. */
const FRESH_FIX_MS = 60_000;
const UNATTENDED_CHECK_MS = 2_000;
/** How often an unattended node looks again for arrivals nobody decided on. */
const UNDECIDED_RECHECK_MS = 5 * 60_000;
/** A window that joins a running node is given the undecided arrivals once its start-up is over. */
const UNDECIDED_OFFER_MS = 15_000;
/** Storage too busy to say what is undecided is asked again after this long. */
const UNDECIDED_RETRY_MS = 30_000;
/** `graph.undecided` answers this many at a time, newest first. */
const UNDECIDED_BATCH = 50;

/**
 * What the last window ran, without the private keys (those stay under OS keystore custody): a
 * node restarted with no window resumes it when the app's service hands over the pair.
 */
type ResumeState = {
  userId: string;
  stageName: string;
  pub: string;
  epub: string;
  settings: PeerHostSettings;
  room?: unknown[] | undefined;
  nearby?: boolean | undefined;
};

/** Which questions wait for the user, kept over a node restart: the phone alerts once for each. */
const WAITING_STORAGE_KEY = 'unattended_waiting';
/** Matches made while no window was open, for the phone's "you have a match" alert. */
const MATCHES_STORAGE_KEY = 'unattended_matches';

/** The Place the node left for me while no window was open, until the window has left it too. */
const LEFT_PLACE_STORAGE_KEY = 'left_place';

/** Events kept for a GUI that is not polling (no window, or a frozen WebView). */
const MAX_QUEUED_EVENTS = 5_000;
/** How long the node waits for an open window to answer a question about a DM. */
const GUI_CALL_TIMEOUT_MS = 5_000;
/** How long one match step reuses a block lookup (it asks for the same pair several times). */
const MATCH_BLOCK_REUSE_MS = 10_000;
const EVENTS_WAIT_MAX_MS = 25_000;
/** How long an arriving answer waits for a window to take it before the node does. */
const ANSWER_HANDOFF_MS = 1_500;

/** A `Storage` kept in one JSON file (Nearby's list state, the manifest archive). */
export function fileStorage(file: string): Storage & { retire(): void; flush(): void } {
  let retired = false;
  let data: Record<string, string> = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>; } catch { /* first start */ }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const write = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
      fs.renameSync(`${file}.tmp`, file);
    } catch (error) { console.warn('[peer-host] storage write failed:', error); }
  };
  const save = () => {
    if (timer || retired) return;
    timer = setTimeout(() => { timer = null; write(); }, 200);
  };
  return {
    get length() { return Object.keys(data).length; },
    key: (index: number) => Object.keys(data)[index] ?? null,
    getItem: (key: string) => (Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null),
    setItem: (key: string, value: string) => { data[key] = String(value); save(); },
    removeItem: (key: string) => { delete data[key]; save(); },
    clear: () => { data = {}; save(); },
    flush(): void {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      write();
    },
    retire(): void {
      // The protocol trust checkpoint belongs to the installation. Nearby data
      // belongs to the erased identity. A delayed save must never put it back.
      retired = true;
      if (timer) clearTimeout(timer);
      const keep = [PROTOCOL_MANIFEST_ARCHIVE_STORAGE_KEY, PROTOCOL_MANIFEST_CHECKPOINT_STORAGE_KEY];
      data = Object.fromEntries(Object.entries(data).filter(([key]) => keep.includes(key)));
      if (Object.keys(data).length) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      } else {
        fs.rmSync(file, { force: true });
        fs.rmSync(`${file}.tmp`, { force: true });
      }
    },
  };
}

export type PeerHostServiceOptions = {
  core: (request: CoreRequest, guard?: CoreBroadcastGuard) => Promise<unknown>;
  coreChanges?: CoreChangeSource;
  broadcastOn?: boolean;
  gun: unknown;
  /** The phone's radios (Android): the node looks for people over Wi-Fi and Bluetooth itself. */
  radio?: NativeRadioLink;
  /** This node's own loopback API (it relays to the hub). */
  apiBase: string;
  dataDir: string;
  /** What lets this node's own parts look into the mailbox over that API (the app's secret). */
  mailboxLook?: MailboxLook;
  /** A person's public record; the default asks this node's `/api/users/:id`. */
  publicUser?: (userId: string) => Promise<{ pub?: unknown; epub?: unknown } | null>;
  /** This node's IPFS content (files shared over DMs are served from it and kept in it). */
  content?: DmContentPort | null;
  /** The node switch is off and no window shows the app: stop (false) or resume (true) the rest
   *  of this node's network use (IPFS, the hub link); the peer host stops its own links itself. */
  onNetwork?: (on: boolean) => void | Promise<void>;
  /** Gun and content can still be paused when erasure replaces the peer service. */
  networkInitiallyPaused?: boolean;
  /** When Android reports visibility, it takes precedence over the WebView's poll activity. */
  nativeForeground?: boolean;
  /** Tests: the DM host's mailbox (a fake) and its retry timing. */
  dmTest?: Partial<Pick<DmHostPorts, 'mailboxTransport' | 'mailboxAttempts' | 'mailboxRetryMs'>>;
  /** The network the device is on now (default: read from its interfaces). */
  activeNetwork?: () => ActiveNetwork;
  log?: (message: string) => void;
};

export class PeerHostService {
  private host: PeerHost | null = null;
  /** My DM links (owner direction 2026-12-07): with the host, whether or not a window is open. */
  private dm: DmHost | null = null;
  private readonly guiCalls = new Map<number, (value: unknown) => void>();
  /** The node switch is off and no window shows the app: the host is stopped until one does. */
  private networkPaused = false;
  private networkChange: Promise<void> | null = null;
  private guiCallSeq = 0;
  private identity: PeerHostIdentity | null = null;
  private settings: PeerHostSettings | null = null;
  private nearby: NearbyV3Runtime | null = null;
  private nearbyGeneration: number | undefined;
  private controller: ProtocolManifestController | null = null;
  private manifestTestGate: { entered: boolean; wait: Promise<void>; release(): void } | null = null;
  private readonly storage: ReturnType<typeof fileStorage>;
  private retired = false;
  private readonly queue: Array<{ seq: number; event: PeerHostEvent }> = [];
  private graphOwedPeers: string[] = [];
  private seq = 0;
  /** The newest event a window has been given (it runs the match step for answers it got). */
  private deliveredSeq = 0;
  private readonly waiters = new Set<() => void>();
  private readonly peerKeys = new PeerKeyBook({
    max: 5_000,
    pinned: (userId) => {
      const [pub, epub] = [this.settings?.pinnedIdentities?.[userId], this.settings?.pinnedEpubs?.[userId]];
      return pub || epub ? { ...(pub ? { pub } : {}), ...(epub ? { epub } : {}) } : undefined;
    },
    onRefused: (userId, source) => this.log(`[keys] a ${source} names other keys for ${userId.slice(0, 8)}: not used`),
  });
  private readonly publicUsers = new Map<string, { pub?: unknown; epub?: unknown }>();
  private readonly matchBlockAnswers = new Map<string, { at: number; answer: Promise<boolean> }>();
  private readonly unattended: UnattendedTalks;
  /** Answers to my Talks, as they arrive (a match: conversation + my Talk's files). */
  private readonly matches: UnattendedMatches;
  private shares: AttachmentShareEffects | null = null;
  /** The window's list of shares already sent (appData), as loaded for the current share. */
  private sharesSent = new Set<string>();
  private activePolls = 0;
  private lastPollAt = 0;
  private nativeForeground: boolean | undefined;
  private readonly localSearch: NearbyLocalSearch | null;
  private readonly closePeople: NearbyClosePeople;
  /** The window asked for Nearby (it stops it while the user is hidden). */
  private nearbyAsked = false;
  private hadListed = false;
  /** Where the phone's service last saw it, followed while no window shows the app. */
  private fix: NonNullable<RadioSnapshot['location']> | null = null;
  /** I walked away from this Place with the app closed: I am in Nearby again, shown in this square. */
  private leftPlace: { id: string; point: PublicLocation | null } | null = null;
  private placeRules: { id: string; awayMs: number; rules: PlaceAutoLeave } | null = null;
  /** The public square my card shows since the node moves it. */
  private square: PublicLocation | null = null;
  private stopFixes: (() => void) | undefined;
  /** The position my Nearby card was last made for, as JSON. */
  private appliedPosition = '';
  private readonly unattendedTimer: ReturnType<typeof setInterval>;
  private unattendedRunning = false;
  private unattendedSince = 0;
  private undecidedCheckedAt = 0;
  private readonly undecidedOfferMs = UNDECIDED_OFFER_MS;
  private readonly undecidedRetryMs = UNDECIDED_RETRY_MS;
  private undecidedTimer: ReturnType<typeof setTimeout> | undefined;
  /** The look-up came due while the window was out of sight: done when it polls in front again (what it got already). */
  private undecidedOwed: string[] | undefined;
  /** Talks (`talkId|from`) queued since the window joined: it has them, it is not given them twice. */
  private readonly offeredTalks = new Set<string>();
  /** Talks kept for the user while no window was open (`UnattendedTalks.keyOf` → when): the phone says so. */
  private readonly waitingForUser = new Map<string, number>();
  private readonly matchesForUser = new Map<string, number>();
  /** Caught-up arrivals (talkId|from|when) already handled: the next look skips them. */
  private readonly caughtUp = new Set<string>();
  /** Talks set aside because they came for another room (logged once each). */
  private readonly otherRoomTalks = new Set<string>();
  private readonly waitingListeners = new Set<() => void>();
  private readonly epoch = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  private readonly resumeFile: string;

  private readonly options: PeerHostServiceOptions;
  private readonly catchUp: BroadcastCatchUp;
  private readonly stopCoreChanges: (() => void) | undefined;
  private readonly stopVersionNotices: () => void;
  /** People whose too old app was reported in this run. */
  private readonly toldTooOld = new Set<string>();
  constructor(options: PeerHostServiceOptions) {
    // An async callback from a retired service must never acquire the next device's core.
    this.options = {
      ...options,
      core: (request, guard) => this.retired ? Promise.reject(new Error('peer host retired')) : options.core(request, guard),
    };
    this.networkPaused = options.networkInitiallyPaused ?? false;
    this.nativeForeground = options.nativeForeground;
    this.storage = fileStorage(path.join(options.dataDir, 'peer-host-storage.json'));
    this.resumeFile = path.join(options.dataDir, 'peer-host-resume.json');
    this.loadWaiting();
    this.catchUp = new BroadcastCatchUp({
      host: () => this.host,
      identity: () => this.identity,
      settings: () => this.settings,
      allowed: () => this.ownsBroadcastOn && !!this.settings?.unattended && !this.retired
        && !this.networkPaused && this.networkWanted() && this.controller?.isRoomExchangeAllowed() === true,
      core: this.options.core,
      blocked: (myId, peerId) => this.lookupBlockStatus(myId, peerId),
      offered: (roomId, talkId, peers, at) => this.push({ type: 'broadcast-offered', roomId, talkId, peers, at }),
      log: (message) => this.log(message),
    });
    if (this.ownsBroadcastOn) this.stopCoreChanges = options.coreChanges?.onCoreChange(({ targets }) => {
      if (targets.includes('collection:myTalks')) this.catchUp.recheck();
    });
    this.stopVersionNotices = onP2PVersionMismatch((event) => {
      if (event.direction !== 'remote-too-old' || this.toldTooOld.has(event.otherUserId)) return;
      this.toldTooOld.add(event.otherUserId);
      this.log(`[peer-host] ${event.otherUserId.slice(0, 8)} has an app too old to talk to (${event.remoteVersion})`);
      this.push({ type: 'peer-too-old', userId: event.otherUserId });
    });
    this.unattended = new UnattendedTalks({
      core: (request) => this.options.core(request) as Promise<any>,
      identity: () => this.identity,
      policy: () => this.settings?.unattended ?? null,
      sea: {
        secret: (epub, pair) => (SEA as any).secret(epub, pair),
        encrypt: (data, secret) => (SEA as any).encrypt(data, secret),
        decrypt: (data, secret) => (SEA as any).decrypt(data, secret),
      },
      peerEpub: (userId, hint) => this.peerEpub(userId, hint),
      blocked: (authorId) => this.blocked(authorId),
      emit: (event) => { this.push(event); if (event.outcome === 'match') this.keepMatch(event.talkId, event.authorId); },
      log: this.options.log ?? ((message) => console.warn(message)),
    });
    this.matches = new UnattendedMatches({
      core: (request) => this.options.core(request) as Promise<any>,
      identity: () => (this.identity ? { userId: this.identity.userId, stageName: this.identity.stageName } : null),
      policy: () => this.settings?.unattended ?? null,
      blocked: (userId) => this.blockedForMatch(userId),
      share: (params) => this.shareMyTalkFiles(params),
      conversationAdded: () => { void this.dm?.watchConversations(); },
      log: this.options.log ?? ((message) => console.warn(message)),
    });
    this.closePeople = new NearbyClosePeople({
      ownCard: () => this.nearby?.service.card() ?? null,
      maxLifetimeMs: () => (this.settings?.nearbyConfig ?? NEARBY_V3_DEFAULTS).cardLifetimeMs,
      open: (via) => {
        const search = this.localSearch?.running ? this.localSearchSettings() : null;
        return (via === 'lan' ? search?.lan : search?.wifiDirect) === true;
      },
      needsCard: (pub) => this.nearby?.service.needsCard(pub) ?? false,
      onCard: (card) => { void this.nearby?.service.localCard(card).catch(() => undefined); },
      changed: () => this.nearby?.service.closeChanged(),
      log: (message) => this.log(message),
    });
    this.localSearch = options.radio ? new NearbyLocalSearch({
      radio: options.radio,
      apiBase: options.apiBase,
      localPub: () => (this.host && !this.networkPaused ? this.identity?.pair.pub ?? null : null),
      settings: () => this.localSearchSettings(),
      onScreen: () => this.attended(),
      listedPubs: () => this.nearby?.service.entries().map((entry) => entry.card.pub) ?? null,
      addGunPeer: (url) => { addGunPeers(options.gun, [url]); },
      networkChanged: () => this.freeNetworkAppeared(),
      onEvent: (event) => {
        if (event.type === 'lan-peer' || (event.type === 'group' && event.state === 'client')) this.push({ type: 'local-peer' });
      },
      onReadinessGap: (gap) => { if (this.attended()) this.push({ type: 'local-search-gap', gap }); },
      onSightings: (sightings) => { if (sightings) this.closePeople.heard(sightings); else this.closePeople.clear(); },
      log: (message) => this.log(message),
    }) : null;
    try { this.leftPlace = JSON.parse(this.storage.getItem(LEFT_PLACE_STORAGE_KEY) ?? 'null') as typeof this.leftPlace; } catch { /* damaged: the window's room stands */ }
    this.stopFixes = options.radio?.onSnapshot((snapshot) => {
      this.takeFix(snapshot.location);
      const joined = Number(snapshot.networkPath?.wifiJoined ?? 0);
      if (joined && joined !== this.wifiJoined) this.freeNetworkAppeared();
      this.wifiJoined = joined;
      const left = Number(snapshot.networkPath?.wifiLeft ?? 0);
      if (left && left !== this.wifiLeft) this.leftWifi();
      this.wifiLeft = left;
    });
    // Checked all along (it does nothing while no host runs); unref'd, so it never keeps a process up.
    this.unattendedTimer = setInterval(() => this.checkUnattended(), UNATTENDED_CHECK_MS);
    this.unattendedTimer.unref?.();
  }

  /** How many Wi-Fi networks the phone had joined at the last report. */
  private wifiJoined = 0;
  private wifiLeft = 0;

  /**
   * The phone has left a Wi-Fi network: links over it go to mobile data now, not when their next check finds out
   * (BUG-52). The address can stay on the phone for a moment longer.
   */
  private leftWifi(): void {
    for (const ms of [0, 300, 1_000]) {
      const timer = setTimeout(() => { for (const session of listP2PSessions()) session.leaveGoneNetworks(); }, ms);
      timer.unref?.();
    }
  }

  /**
   * The phone has joined a Wi-Fi network or a Wi-Fi Direct group: people it could not reach may be
   * reachable now, and links over mobile data or a relay move to it (FEAT-15).
   */
  private freeNetworkAppeared(): void {
    if (this.retired || this.networkPaused || !this.host) return;
    this.log('[peer-host] a free network has appeared');
    for (const session of listP2PSessions()) void session.seekFreePath().catch(() => undefined);
    this.host.mesh.networkChanged();
  }

  private log(message: string): void { (this.options.log ?? ((line: string) => console.warn(line)))(message); }

  /** A phone next to me brought its Nearby card for mine (`NearbyClosePeople`). */
  answerCard(body: unknown, remoteAddress: string): Promise<{ card: NearbyCard } | null> {
    return this.retired || this.networkPaused ? Promise.resolve(null) : this.closePeople.answer(body, remoteAddress);
  }

  get ownsBroadcastOn(): boolean { return this.options.broadcastOn === true; }

  /** Either of us blocked the other, as the hub says (an unanswered lookup is not a block). */
  private blocked(userId: string): Promise<boolean> {
    const me = this.identity?.userId;
    return me ? this.lookUpBlocked(me, userId) : Promise.resolve(false);
  }

  /**
   * The same, for one match step: a lookup costs ~1 s on a node (a local miss, then the hub) and the
   * match and its file share asked three times in a row, so their answer is reused for
   * MATCH_BLOCK_REUSE_MS. DM links and file serving ask every time (a block applies at once).
   */
  private blockedForMatch(userId: string): Promise<boolean> {
    const me = this.identity?.userId;
    if (!me) return Promise.resolve(false);
    const key = `${me}|${userId}`;
    const known = this.matchBlockAnswers.get(key);
    if (known && Date.now() - known.at < MATCH_BLOCK_REUSE_MS) return known.answer;
    const answer = this.lookUpBlocked(me, userId);
    this.matchBlockAnswers.set(key, { at: Date.now(), answer });
    return answer;
  }

  private async lookUpBlocked(me: string, userId: string): Promise<boolean> {
    return (await this.lookupBlockStatus(me, userId)) === true;
  }

  private async lookupBlockStatus(me: string, userId: string): Promise<boolean | null> {
    try {
      const response = await fetchWithTimeout(`${this.options.apiBase}/api/users/${encodeURIComponent(me)}/block-status/${encodeURIComponent(userId)}`, { cache: 'no-store' });
      if (!response.ok) return null;
      const { eitherBlocked } = await response.json() as { eitherBlocked?: boolean };
      return typeof eitherBlocked === 'boolean' ? eitherBlocked : null;
    } catch {
      return null;
    }
  }

  /** Ask the open window (it answers with `guiReply`); undefined with no window or no answer in time. */
  private guiCall(method: GuiCallMethod, args: unknown[]): Promise<unknown> {
    if (!this.attended()) return Promise.resolve(undefined);
    const id = ++this.guiCallSeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.guiCalls.delete(id); resolve(undefined); }, GUI_CALL_TIMEOUT_MS);
      this.guiCalls.set(id, (value) => { clearTimeout(timer); this.guiCalls.delete(id); resolve(value); });
      this.push({ type: 'gui-call', id, method, args });
    });
  }

  private createDm(): DmHost {
    const dm = new DmHost({
      identity: () => this.identity,
      gun: () => this.options.gun,
      apiBase: this.options.apiBase,
      ...(this.options.mailboxLook ? { mailboxLook: this.options.mailboxLook } : {}),
      core: (request) => this.options.core(request) as Promise<any>,
      publicUser: (userId) => this.publicUser(userId),
      emit: (event) => this.push(event),
      guiCall: (method, args) => this.guiCall(method, args),
      blocked: (userId) => this.blocked(userId),
      content: this.options.content ?? null,
      log: (message) => this.log(message),
      ...(this.options.dmTest ?? {}),
    });
    dm.start();
    return dm;
  }

  /**
   * The node uses the network it is on only if that network's switch allows it; then while its
   * switch is on, or while a window shows the app.
   */
  private networkWanted(): boolean {
    // Reading the interfaces costs a system call every 2 s (OPEN-124): only a switch that is off
    // needs to know which network this is.
    const networks = this.settings?.networks;
    if (networks?.cellular === false || networks?.wifi === false) {
      const active = (this.options.activeNetwork ?? activeNetworkOf)();
      if (active === 'cellular' && networks.cellular === false) return false;
      if (active === 'wifi' && networks.wifi === false) return false;
    }
    if (this.settings?.background !== false) return true;
    return this.attended() && (this.nativeForeground ?? (this.settings?.windowHidden !== true));
  }

  /** Stop or resume the node's network use to match the switch and the window. */
  private applyNetworkRule(): Promise<void> {
    if (this.retired || !this.identity) return Promise.resolve();
    if (this.networkChange) return this.networkChange;
    const want = this.networkWanted();
    if (want === !this.networkPaused) return Promise.resolve();
    if (!want && !this.host) return Promise.resolve();
    this.networkChange = (async () => {
      if (!want) {
        this.networkPaused = true;
        const active = (this.options.activeNetwork ?? activeNetworkOf)();
        this.log(`[peer-host] network paused (on ${active ?? 'no network'}; node switch ${this.settings?.background === false ? 'off' : 'on'}, window ${this.attended() && this.settings?.windowHidden !== true ? 'shown' : 'gone'})`);
        this.stop();
        await this.options.onNetwork?.(false);
        return;
      }
      this.networkPaused = false;
      await this.options.onNetwork?.(true);
      const identity = this.identity;
      if (!identity || !this.settings) return;
      await this.start(identity, this.settings);
      await this.restoreSaved();
      this.log('[peer-host] network resumed');
    })().catch((error) => this.log(`[peer-host] network change failed: ${String(error)}`))
      .finally(() => { this.networkChange = null; });
    return this.networkChange;
  }

  /** Rejoin the room and Nearby the last window ran (resume and network wake). */
  private async restoreSaved(): Promise<{ room: boolean; nearby: boolean }> {
    const saved = this.readResume();
    if (!saved || !this.host || saved.pub !== this.identity?.pair.pub) return { room: false, nearby: false };
    if (Array.isArray(saved.room) && saved.room.length && saved.room[0] !== this.leftPlace?.id) {
      await (this.host.mesh.joinRoom as (...args: unknown[]) => Promise<void>)(...saved.room).catch((error) => this.log(`[peer-host] could not rejoin: ${String(error)}`));
      const [roomId, members] = saved.room as Extract<PeerHostCall, { method: 'joinRoom' }>['args'];
      this.catchUp.roomJoined(roomId, members);
    }
    if (saved.nearby) { this.nearbyAsked = true; if (this.position()) this.startNearby(); }
    return { room: !!saved.room?.length, nearby: !!saved.nearby };
  }

  /** Send my Talk's files to the person it matched, as the window does (`AttachmentShareEffects`). */
  private async shareMyTalkFiles(params: Parameters<AttachmentShareEffects['autoShareMatchedTalkAttachments']>[0]): Promise<number> {
    const dm = this.dm;
    if (!dm || !this.identity) return 0;
    const saved = await this.options.core({ name: 'collection.snapshot', collection: 'appData' } as CoreRequest).catch(() => ({})) as Record<string, unknown>;
    try {
      const list = JSON.parse(String(saved?.[ATTACHMENT_SHARE_SENT_KEY] ?? '[]'));
      this.sharesSent = new Set(Array.isArray(list) ? list.map(String) : []);
    } catch { this.sharesSent = new Set(); }
    this.shares ??= this.createShares();
    return this.shares.autoShareMatchedTalkAttachments(params);
  }

  private createShares(): AttachmentShareEffects {
    const sea = {
      secret: (epub: string, pair: unknown) => (SEA as any).secret(epub, pair),
      encrypt: (data: unknown, secret: string) => (SEA as any).encrypt(data, secret),
      decrypt: (data: unknown, secret: string) => (SEA as any).decrypt(data, secret),
    };
    const unused = (): never => { throw new Error('not used by the node'); };
    return new AttachmentShareEffects({
      currentUser: () => (this.identity ? { id: this.identity.userId, stageName: this.identity.stageName } : undefined),
      isBlockedEitherWay: (peerId) => this.blockedForMatch(peerId),
      hasProcessed: (messageId) => this.sharesSent.has(messageId),
      markProcessed: (messageId) => { this.sharesSent.add(messageId); },
      persistProcessed: () => {
        void this.options.core({ name: 'collection.upsert', collection: 'appData', entries: { [ATTACHMENT_SHARE_SENT_KEY]: JSON.stringify([...this.sharesSent]) } } as CoreRequest)
          .catch((error) => this.log(`[unattended] could not keep the shared-file list: ${String(error)}`));
      },
      buildPayload: async (share) => {
        const epub = await this.peerEpub(share.recipientId);
        const keyCiphertext = await encryptPairResponse(sea as never, this.identity?.pair as never, share.recipientId, epub,
          attachmentShareKeyPayload(share.talkId, share.authorId, share.attachment));
        return attachmentSharePayload(share, keyCiphertext, share.sharedAt);
      },
      sendConversationMessage: async ({ conversationId, senderId, recipientId, messageId, text }) => {
        await this.dm?.call({ method: 'dmSend', args: [conversationId, senderId, text, { otherUserId: recipientId, messageId, channel: 'known' }] });
      },
      postMailbox: async (payload) => {
        const result = await this.dm?.mailbox.deliver({
          envelopeId: mailboxEnvelopeId.attachmentShare(payload.messageId),
          recipientId: payload.recipientId,
          payload,
          context: 'attachment-share',
        });
        if (result && !result.stored && result.attempts > 0) this.log(`[Mailbox] could not post a file share: ${String(result.error?.message ?? result.error)}`);
      },
      ingestConversationMessage: async () => undefined,
      hasFetched: () => false,
      canDecryptAttachments: () => false,
      resolveSenderEpub: async () => '',
      verifyKeyCiphertext: async () => false,
      requestAttachment: async () => undefined,
      fetchAttachmentBytes: async () => unused(),
      openAttachmentBytes: async () => unused(),
      storeFetched: () => undefined,
      attachmentFetched: () => undefined,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      onFailure: (context, error) => this.log(`[unattended] file share (${context}) failed: ${String(error)}`),
    });
  }

  private dmCall(call: DmCall): Promise<unknown> {
    if (call.method === 'guiReply') {
      this.guiCalls.get(call.args[0])?.(call.args[1]);
      return Promise.resolve(null);
    }
    if (!this.dm) throw new Error('peer host is not started');
    return this.dm.call(call);
  }

  /**
   * With no window, take the DMs waiting in my mailbox into their conversations (Android's watcher
   * asks after counting them for its notification). A window drains the mailbox itself.
   */
  async receiveMailbox(): Promise<{ taken: number; left: number } | null> {
    if (!this.dm || this.attended()) return null;
    const summary = await this.dm.receiveMailbox();
    return summary ? { taken: summary.acknowledged, left: summary.fetched - summary.acknowledged } : null;
  }

  /** A window is following my events (polling now, or did so within the grace). */
  attended(): boolean {
    return this.nativeForeground !== false && (this.activePolls > 0 || Date.now() - this.lastPollAt < UNATTENDED_GRACE_MS);
  }

  setNativeForeground(foreground: boolean): void {
    if (this.retired || this.nativeForeground === foreground) return;
    this.nativeForeground = foreground;
    if (foreground) { this.lastPollAt = Date.now(); this.nearby?.refresh(); } else this.host?.mesh.setGraphOwed(this.graphOwedPeers);
    for (const wake of this.waiters) wake();
    this.checkUnattended();
  }

  /**
   * Quiet places and hours while no window shows the app (it follows them itself while one does):
   * what applies now, or null when the window decides or none are set.
   */
  private quietNow(): 'none' | 'blur' | 'hide' | null {
    const quiet = this.settings?.quiet;
    if (!quiet || this.attended()) return null;
    const state = quietStateFor(quiet.settings, this.movedTo() ?? quiet.residentFix);
    return state.active ? state.action : 'none';
  }

  /** Where I am, when the node knows better than the window that closed. */
  private movedTo(): NonNullable<RadioSnapshot['location']> | null {
    const plan = this.settings?.location;
    return plan && this.fix && !this.attended() && this.fix.timeMs > plan.fixAt ? this.fix : null;
  }

  private position(): PeerHostSettings['position'] {
    const quiet = this.quietNow();
    if (quiet === 'hide') return null;
    const plan = this.settings?.location;
    const here = this.movedTo();
    const left = this.settings?.position?.scope === `place:${this.leftPlace?.id}` ? this.leftPlace : null;
    if (plan && (plan.moves || left) && here) {
      if (publicLocationPrecisionMeters(plan.areaMode) === null) return null; // Contacts only stays that, quiet or not
      this.square = publicLocationWithHysteresis(here, quiet === 'blur' ? 'regional' : plan.areaMode, this.square ?? plan.square);
      return this.square ? { point: this.square, traveler: plan.traveler } : null;
    }
    this.square = null;
    if (left) return left.point ? { point: left.point, traveler: plan?.traveler === true } : null;
    if (quiet === null) return this.settings?.position ?? null;
    return (quiet === 'blur' ? this.settings!.quiet!.blurred : this.settings!.quiet!.normal) ?? null;
  }

  /** Walking away from a Place: the window's rule, followed here while no window shows the app (BUG-6). */
  private leavePlaceWhenAway(): void {
    if (!this.settings) return;
    const { location: plan, position } = this.settings;
    const place = plan?.place;
    // The window has left it too, or is in another one (no position yet: it is still starting).
    if (this.leftPlace && position && position.scope !== `place:${this.leftPlace.id}`) this.keepLeftPlace(null);
    if (!plan || !place || this.leftPlace) { this.placeRules = null; return; }
    if (this.placeRules?.id !== place.id || this.placeRules.awayMs !== place.awayMs) {
      this.placeRules = { id: place.id, awayMs: place.awayMs, rules: new PlaceAutoLeave({ awayMs: place.awayMs, idleMs: PLACE_IDLE_MS }) };
      this.placeRules.rules.observeScope(place.id, () => true); // the window says so by naming the Place
    }
    const here = this.attended() ? null : this.movedTo() ?? place.here;
    if (this.placeRules.rules.observeLocation(!here || !isAwayFromPlace(here, place), Date.now()) !== 'away') return;
    this.keepLeftPlace({ id: place.id, point: publicLocationWithHysteresis(here!, plan.areaMode, plan.square) });
    this.log('[peer-host] walked away from the Place: back in Nearby');
    this.push({ type: 'place-left', placeId: place.id });
  }

  private keepLeftPlace(left: typeof this.leftPlace): void {
    this.leftPlace = left;
    if (left) this.storage.setItem(LEFT_PLACE_STORAGE_KEY, JSON.stringify(left));
    else this.storage.removeItem(LEFT_PLACE_STORAGE_KEY);
  }

  /**
   * How closely the phone's service should follow where I am. With a window open: for the daily track, the rest the
   * window does itself. With the app closed: not at all, unless that is switched on in Settings.
   */
  private followMode(): LocationFollowMode {
    const plan = this.settings?.location;
    if (!plan || !this.host || this.networkPaused || this.retired) return '';
    const record = plan.record && !plan.travelling;
    if (this.attended()) return record ? 'track' : '';
    if (!plan.whileClosed || this.options.radio?.current()?.enabled !== true) return '';
    return record || plan.moves || plan.place || this.settings?.quiet?.settings.places.length ? 'places' : '';
  }

  /** The phone is somewhere else: quiet places, my Nearby card and the daily track follow. */
  private takeFix(fix: RadioSnapshot['location']): void {
    if (this.retired || !fix || !Number.isFinite(fix.timeMs) || fix.timeMs <= (this.fix?.timeMs ?? 0)
      || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return;
    this.fix = fix;
    const plan = this.settings?.location;
    if (!plan) return;
    const moved = this.movedTo() !== null;
    if (moved) this.applySearch();
    // The first fix after a pause may be an old one: that is not where I am now.
    const record = plan.record && Math.abs(Date.now() - fix.timeMs) <= FRESH_FIX_MS;
    if (plan.travelling || !this.identity || (!moved && !record)) return;
    const point = {
      latitude: fix.latitude, longitude: fix.longitude, source: 'gps' as const,
      ...(typeof fix.accuracy === 'number' ? { accuracy: fix.accuracy } : {}),
    };
    const quiet = this.settings?.quiet ? quietStateFor(this.settings.quiet.settings, fix) : null;
    const shown = !(quiet?.active && quiet.action === 'hide') && publicLocationPrecisionMeters(plan.areaMode) !== null;
    void this.options.core({
      name: 'deviceGraph.setLocation', point: shown ? point : null, trackEnabled: record,
      ...(record ? { trackPoint: point } : {}),
    }).then((result) => {
      if (this.attended() && (result as { track?: { recorded?: boolean } } | undefined)?.track?.recorded) this.push({ type: 'track-recorded' });
    }).catch((error) => this.log(`[peer-host] could not record where I am: ${String(error)}`));
  }

  private localSearchSettings(): LocalSearchSettings | null {
    const settings = this.settings?.localSearch;
    if (!settings) return null;
    const quiet = this.quietNow();
    if (quiet === 'hide') return { ...settings, room: null };
    const place = this.settings!.location?.place;
    if (place && place.id === this.leftPlace?.id) return { ...settings, room: place.nearbyRoom };
    return quiet === null ? settings : { ...settings, room: this.settings!.quiet!.room };
  }

  /** Start or stop looking for people as the settings, the clock and the window say now. */
  private applySearch(): void {
    this.leavePlaceWhenAway();
    this.options.radio?.follow(this.followMode());
    if (!this.host || this.networkPaused || this.retired) return;
    const quiet = this.quietNow();
    const position = this.position();
    if (quiet === 'hide' && this.nearby) {
      this.log('[peer-host] quiet: hidden, not looking for people');
      this.nearby.stop();
      this.host.releaseNearby(this.nearby);
      this.nearby = null;
      this.catchUp.leaveRoom();
      this.host.mesh.leaveRoom();
    } else if (!this.nearby && position && (quiet === null ? this.nearbyAsked && this.attended() : quiet !== 'hide')) {
      this.log('[peer-host] looking for people again');
      this.startNearby(this.nearbyGeneration);
    } else if ((quiet !== null || !this.attended()) && this.nearby && this.appliedPosition && JSON.stringify(position) !== this.appliedPosition) {
      void this.nearby.service.refresh().catch(() => undefined);
    }
    this.appliedPosition = JSON.stringify(position);
    this.localSearch?.sync();
  }

  private checkUnattended(): void {
    this.applySearch();
    void this.takeUnattended().catch((error) => this.log(`[unattended] check failed: ${String(error)}`));
  }

  /**
   * How many Talks wait for the user's own answer since the window was last open, and when the
   * latest came (Android's watcher posts one notification per new one). Counts only, no content.
   */
  waiting(): { count: number; latestAt: number; matches: number; matchedAt: number } {
    return {
      count: this.waitingForUser.size, latestAt: Math.max(0, ...this.waitingForUser.values()),
      matches: this.matchesForUser.size, matchedAt: Math.max(0, ...this.matchesForUser.values()),
    };
  }

  /** Who matched last meanwhile, on which Talk, and how many people did: what a tap on the alert opens. */
  lastMatch(): { userId: string; talkId: string; people: number } | null {
    const last = [...this.matchesForUser].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!last) return null;
    const personOf = (key: string): string => key.slice(key.lastIndexOf('|') + 1);
    return {
      userId: personOf(last), talkId: last.slice(0, last.lastIndexOf('|')),
      people: new Set([...this.matchesForUser.keys()].map(personOf)).size,
    };
  }

  /** A match with no window to show it, on my Talk or by my chatbot's answer: once per Talk and person. */
  private keepMatch(talkId: string, userId: string): void {
    const key = `${talkId}|${userId}`;
    if (this.attended() || this.matchesForUser.has(key)) return;
    this.matchesForUser.set(key, Math.max(Date.now(), this.waiting().matchedAt + 1));
    this.saveWaiting();
    for (const listener of this.waitingListeners) listener();
  }

  /** What a node before this one kept (a new identity's start drops another person's). */
  private loadWaiting(): void {
    for (const [storageKey, kept] of this.keptForUser()) {
      try {
        const saved = JSON.parse(this.storage.getItem(storageKey) ?? '[]') as Array<[string, number]>;
        for (const [key, at] of saved) if (typeof key === 'string' && Number.isFinite(at)) kept.set(key, at);
      } catch { /* damaged: the next look finds the questions again */ }
    }
  }

  private keptForUser(): Array<[string, Map<string, number>]> {
    return [[WAITING_STORAGE_KEY, this.waitingForUser], [MATCHES_STORAGE_KEY, this.matchesForUser]];
  }

  private saveWaiting(): void {
    for (const [storageKey, kept] of this.keptForUser()) {
      if (kept.size) this.storage.setItem(storageKey, JSON.stringify([...kept]));
      else if (this.storage.getItem(storageKey) !== null) this.storage.removeItem(storageKey);
    }
    // On disk before the phone hears of it: killed in between, the app forgot the question and alerted for it again.
    this.storage.flush();
  }

  private clearWaiting(): void {
    if (!this.waitingForUser.size && !this.matchesForUser.size) return;
    this.waitingForUser.clear();
    this.matchesForUser.clear();
    this.saveWaiting();
  }

  /** A question for the user: said once per version of a Talk; an edit replaces the one before it. */
  private keepWaiting(key: string): void {
    if (this.waitingForUser.has(key)) return;
    const at = Math.max(Date.now(), this.waiting().latestAt + 1);
    const talk = key.slice(0, key.lastIndexOf('|') + 1);
    for (const old of [...this.waitingForUser.keys()]) if (old.startsWith(talk)) this.waitingForUser.delete(old);
    this.waitingForUser.set(key, at);
    this.saveWaiting();
    for (const listener of this.waitingListeners) listener();
  }

  /** Questions whose Talk its author took back wait for nobody. */
  private async dropRetractedWaiting(): Promise<void> {
    let dropped = false;
    for (const key of [...this.waitingForUser.keys()]) {
      const talkId = key.slice(0, key.indexOf('|'));
      const deletedAt = await this.options.core({ name: 'graph.deletedAt', talkId } as CoreRequest).catch(() => null);
      if (typeof deletedAt === 'number') dropped = this.waitingForUser.delete(key) || dropped;
    }
    if (dropped) this.saveWaiting();
  }

  onWaitingQuestion(listener: () => void): () => void {
    this.waitingListeners.add(listener);
    return () => { this.waitingListeners.delete(listener); };
  }

  /** What the node did with Talks while no window was open (diagnostics and tests). */
  unattendedStats(): UnattendedTalks['stats'] { return { ...this.unattended.stats }; }

  /** With no window, the Talks still queued for it are taken in here. */
  async takeUnattended(): Promise<void> {
    await this.applyNetworkRule();
    if (this.attended()) { this.unattendedSince = 0; this.undecidedCheckedAt = 0; this.clearWaiting(); this.otherRoomTalks.clear(); this.unattended.dropRetries(); return; }
    if (this.unattendedRunning || !this.host) return;
    this.unattendedRunning = true;
    try {
      const graphEvents = this.queue
        .filter((item) => item.event.type === 'graph')
        .map((item) => (item.event as Extract<PeerHostEvent, { type: 'graph' }>).event);
      const events: GraphEvent[] = graphEvents.filter((event) => event.type === 'talk');
      const arrivalKeys = new Map<GraphEvent, string>();
      // Answers to my Talks no window got are taken as they arrive (`takeAnswer`); here one whose
      // take failed, or that a window got and then died with. They stay queued for the window.
      for (const event of graphEvents) {
        if (event.type !== 'answer' || this.attended()) continue;
        const outcome = await this.matches.handle(event);
        if (outcome === 'matched') this.keepMatch(event.appTalkId ?? event.talkId, event.from);
        if (outcome !== 'skipped') this.log(`[unattended] answer: ${outcome}`);
      }
      const nowMs = Date.now();
      if (!this.unattendedSince) {
        this.unattendedSince = nowMs;
        this.log(`[unattended] the node takes arriving Talks (${events.length} queued)`);
      }
      // Catch-up: arrivals nobody decided on (a window that closed before it did, a node restart
      // that lost its queue), looked up when the node goes unattended and every few minutes after.
      if (nowMs - this.undecidedCheckedAt >= UNDECIDED_RECHECK_MS) {
        this.undecidedCheckedAt = nowMs;
        await this.dropRetractedWaiting();
        const undecided = await this.undecidedArrivals([...this.caughtUp]).catch((error) => {
          this.log(`[unattended] undecided arrivals not read: ${String(error)}`);
          this.undecidedCheckedAt = Date.now() - UNDECIDED_RECHECK_MS + this.undecidedRetryMs;
          return [];
        });
        for (const { key, event } of undecided) {
          events.push(event);
          arrivalKeys.set(event, key);
        }
      }
      events.push(...this.unattended.dueRetries());
      for (const event of events) {
        if (this.attended()) break;
        // A queued offer can outlive its room. Leave it undecided so the visible app
        // can apply the room policy when it returns.
        const roomId = event.type === 'talk' ? event.context?.roomId : undefined;
        const currentRoomId = this.host?.mesh.getDiagnostics().roomId;
        if (typeof roomId === 'string' && roomId && roomId !== currentRoomId) {
          // Said once per Talk: this check runs every 2 s, and no notification follows.
          const key = `${(event as { talkId?: string }).talkId}|${(event as { from?: string }).from}`;
          if (!this.otherRoomTalks.has(key)) {
            this.otherRoomTalks.add(key);
            this.log(`[unattended] left for the window: ${(event as { talkId?: string }).talkId ?? ''} is for room ${roomId}, this phone is in ${currentRoomId ?? 'none'}`);
          }
          continue;
        }
        const outcome = await this.unattended.handle(event);
        if (outcome !== 'skipped') this.log(`[unattended] ${outcome}: ${(event as { talkId?: string }).talkId ?? ''}`);
        // Kept = the chatbot could not answer (or is off): a question that needs the user.
        if (outcome === 'kept' && event.type === 'talk') this.keepWaiting(this.unattended.keyOf(event));
        const arrivalKey = arrivalKeys.get(event);
        if (arrivalKey && this.unattended.handled(event)) this.caughtUp.add(arrivalKey);
      }
    } finally {
      this.unattendedRunning = false;
    }
  }

  /** Arrivals neither accepted nor declined, as the graph events they came as (newest first). */
  private async undecidedArrivals(exclude: string[] = []): Promise<Array<{ key: string; event: GraphEvent }>> {
    const rows = await (this.options.core({ name: 'graph.undecided', ...(exclude.length ? { exclude } : {}) }) as Promise<CoreResponse<{ name: 'graph.undecided' }>>);
    return (rows ?? []).map((row) => ({
      key: `${row.talkId}|${row.from}|${row.when}`,
      event: {
        type: 'talk', talkId: row.talkId, from: row.from, talk: row.talk,
        context: { authorName: String(row.talk.authorName || row.from), ...row.context },
      },
    }));
  }

  /**
   * The arrivals nobody decided on (their event was lost: a node or window that stopped, storage too
   * busy) go to the window, which treats them as any arriving Talk. Looked up again while storage
   * does not answer, and until there are no more.
   */
  private async offerUndecided(exclude: string[] = []): Promise<void> {
    clearTimeout(this.undecidedTimer);
    const host = this.host;
    if (!host || this.retired) return;
    let delay: number | undefined;
    try {
      const rows = await this.undecidedArrivals(exclude);
      if (this.host !== host || this.retired) return;
      for (const { key, event } of rows) {
        exclude.push(key);
        if (event.type === 'talk' && !this.offeredTalks.has(`${event.talkId}|${event.from}`)) this.push({ type: 'graph', event });
      }
      // Some found: there may be more, or some that could not be read this time.
      if (rows.length) delay = rows.length >= UNDECIDED_BATCH ? 0 : this.undecidedRetryMs;
    } catch (error) {
      if (this.host !== host || this.retired) return;
      this.log(`[peer-host] undecided arrivals not read: ${String(error)}`);
      delay = this.undecidedRetryMs;
    }
    if (delay !== undefined) this.offerUndecidedIn(delay, exclude);
  }

  private offerUndecidedIn(ms: number, exclude: string[] = []): void {
    clearTimeout(this.undecidedTimer);
    this.undecidedOwed = undefined;
    this.undecidedTimer = setTimeout(() => {
      // With no window the node takes them itself (`takeUnattended`).
      if (this.attended()) void this.offerUndecided(exclude);
      else this.undecidedOwed = exclude;
    }, ms);
    this.undecidedTimer.unref?.();
  }

  static readonly capability = PEER_HOST_CAPABILITY;

  /** `asker.open()` says whether the window that asked is still connected (a long poll's events). */
  async handle(request: PeerHostRequest, asker?: { open(): boolean }): Promise<unknown> {
    if (this.retired) throw new Error('peer host retired');
    switch (request.name) {
      case 'peer.start': {
        const running = this.host;
        const state = await this.start(request.identity, request.settings);
        if (running && running === this.host) {
          // A window joining a running host: what an earlier window took and never decided is given
          // to it too. Its own queue it gets anyway.
          this.resetOffered();
          this.offerUndecidedIn(this.undecidedOfferMs);
        }
        this.saveResume({ settings: request.settings });
        return state;
      }
      case 'peer.resume': return this.resume(request.pair);
      case 'peer.settings': {
        const previous = this.settings;
        if (this.settings) this.settings = { ...this.settings, ...request.settings };
        if (this.settings) this.saveResume({ settings: this.settings });
        if (request.settings.forwarding) this.host?.mesh.updateForwardingSettings(request.settings.forwarding);
        await this.applyNetworkRule();
        this.applySearch();
        const renamed = this.rename(request.settings.stageName);
        // A new name goes on my Nearby card now, not at the next heartbeat.
        if (renamed) await this.nearby?.service.refresh().catch(() => undefined);
        if (this.ownsBroadcastOn && (
          JSON.stringify(previous?.unattended) !== JSON.stringify(this.settings?.unattended)
          || JSON.stringify(previous?.broadcastBlockedUserIds) !== JSON.stringify(this.settings?.broadcastBlockedUserIds)
          || previous?.position?.scope !== this.settings?.position?.scope
          || !!previous?.position !== !!this.settings?.position
        )) this.catchUp.recheck();
        return { ok: true };
      }
      case 'peer.stop': this.stop(); this.forgetResume(); this.identity = null; this.settings = null; return { ok: true };
      case 'peer.events': {
        // A window polling again (and showing) brings the network back before it hears anything.
        this.lastPollAt = Date.now();
        await this.applyNetworkRule();
        return this.events(request.ack, request.waitMs, asker);
      }
      case 'peer.call': return this.call(request.call);
      default: throw new Error(`unknown peer request ${(request as { name?: string }).name}`);
    }
  }

  private async start(identity: PeerHostIdentity, settings: PeerHostSettings, resumed = false): Promise<PeerHostState> {
    if (!identity?.userId || !identity.pair?.pub || !identity.pair.priv || !identity.pair.epub || !identity.pair.epriv) {
      throw new Error('peer.start needs a user id and a complete key pair');
    }
    this.settings = settings;
    if (settings.stageName) identity = { ...identity, stageName: settings.stageName };
    const same = this.identity && this.identity.userId === identity.userId && this.identity.pair.pub === identity.pair.pub;
    this.identity = identity;
    // Wait for the new identity's network settings before resuming a paused hub.
    if (this.networkPaused) {
      if (!this.networkWanted()) return this.state();
      this.networkPaused = false;
      await this.options.onNetwork?.(true);
      if (this.retired) throw new Error('peer host retired');
    }
    if (!same || !this.host) {
      this.stop();
      (await import('./werift-webrtc')).installNodeWebRtcGlobals({
        onPhoneSocket: (fd, port, network) => {
          this.options.radio?.keepOnItsNetwork(fd, port);
          if (network === 'wifi' && this.options.radio?.internetOverMobileData()) this.log('[peer-host] this Wi-Fi has no internet: a connection is kept on it');
        },
      });
      this.controller ??= await ProtocolManifestController.create({
        anchor: PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
        runtimePolicy: PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
        storage: this.storage,
        bundledManifests: BUNDLED_PROTOCOL_MANIFEST_HISTORY,
      });
      if (this.retired) throw new Error('peer host retired');
      this.host = this.createHost();
      this.host.setProtocolManifestController(this.controller);
      this.unattended.reset();
      this.caughtUp.clear();
      this.resetOffered();
      if (this.readResume()?.pub !== identity.pair.pub) { this.clearWaiting(); this.keepLeftPlace(null); } // another person's
      this.matches.reset();
      this.shares = null;
      // The key a person is known by (a contact's as the window keeps it), checked on every link's handshake.
      setP2PContactIdentityResolver((localUserId, otherUserId) =>
        localUserId === this.identity?.userId ? this.peerKeys.surePub(otherUserId) : undefined);
      this.dm = this.createDm();
    }
    await this.host!.startGraphLinks();
    // A window that starts in the Place it was closed in hears it again: the queue may be gone.
    if (!resumed && this.leftPlace) this.push({ type: 'place-left', placeId: this.leftPlace.id });
    if (!same) {
      // A window joining a new host gets the arrivals nobody decided on (the queue they were in
      // went with a node restart); it treats them as it does any arriving Talk.
      // Resumed with no window: the node looks for them itself (`takeUnattended`), and a window that
      // joins later is given what is left.
      if (!resumed) void this.offerUndecided();
    }
    return this.state();
  }

  /** Record what this window runs (merged into the last record), never the private keys. */
  private saveResume(change: Partial<Omit<ResumeState, 'userId' | 'stageName' | 'pub' | 'epub'>>): void {
    const identity = this.identity;
    if (!identity) return;
    if (this.retired) return;
    const previous = this.readResume();
    const same = previous?.pub === identity.pair.pub;
    const next: ResumeState = {
      ...(same ? previous! : {}),
      userId: identity.userId, stageName: identity.stageName, pub: identity.pair.pub, epub: identity.pair.epub,
      settings: change.settings ?? (same ? previous!.settings : this.settings!),
      ...('room' in change ? { room: change.room } : {}),
      ...('nearby' in change ? { nearby: change.nearby } : {}),
    };
    if (!next.settings) return;
    try {
      fs.mkdirSync(path.dirname(this.resumeFile), { recursive: true });
      fs.writeFileSync(`${this.resumeFile}.tmp`, JSON.stringify(next));
      fs.renameSync(`${this.resumeFile}.tmp`, this.resumeFile);
    } catch (error) { this.log(`[peer-host] could not save the resume state: ${String(error)}`); }
  }

  private readResume(): ResumeState | null {
    try {
      const state = JSON.parse(fs.readFileSync(this.resumeFile, 'utf8')) as ResumeState;
      return state?.userId && state.pub && state.epub && state.settings ? state : null;
    } catch { return null; }
  }

  /** The user stopped the host or erased the device: nothing to resume. */
  forgetResume(): void {
    try { fs.rmSync(this.resumeFile, { force: true }); } catch { /* already gone */ }
  }

  /**
   * Start the host the last window ran, with the pair the app's service read from OS keystore
   * custody. Only for that same identity; a running host is left as it is.
   */
  private async resume(pair: PeerHostIdentity['pair']): Promise<{ resumed: boolean; reason?: string }> {
    if (this.host) return { resumed: false, reason: 'running' };
    const saved = this.readResume();
    if (!saved) return { resumed: false, reason: 'nothing-to-resume' };
    if (!pair?.priv || !pair.epriv || pair.pub !== saved.pub || pair.epub !== saved.epub) return { resumed: false, reason: 'other-identity' };
    await this.start({ userId: saved.userId, stageName: saved.stageName, pair }, saved.settings, true);
    const restored = await this.restoreSaved();
    this.log(`[peer-host] resumed ${saved.userId.slice(0, 8)} with no window (room ${restored.room ? 'rejoined' : 'none'}, Nearby ${restored.nearby ? 'on' : 'off'})`);
    return { resumed: true };
  }

  private rename(stageName: string | undefined): boolean {
    if (!stageName || !this.identity || this.identity.stageName === stageName) return false;
    this.identity = { ...this.identity, stageName };
    return true;
  }

  private createHost(): PeerHost {
    const apiBase = this.options.apiBase;
    return new PeerHost({
      apiBase: () => apiBase,
      gun: () => this.options.gun,
      identity: () => this.identity,
      core: (request) => this.options.core(request) as Promise<any>,
      publicUser: (userId) => this.publicUser(userId),
      peerEpub: (userId) => this.peerEpub(userId),
      emit: (event) => this.push(event),
      nearbyConfig: () => this.settings!.nearbyConfig,
      authoritativeDirectTalkDelivery: this.settings?.authoritativeDirectTalkDelivery ?? true,
      forwardingSettings: () => this.settings?.forwarding,
      log: this.options.log ?? ((message) => console.warn(message)),
    });
  }

  /** A person's public keys (kept once found: a user id's keys do not change). */
  private async publicUser(userId: string): Promise<{ pub?: unknown; epub?: unknown } | null> {
    const known = this.publicUsers.get(userId);
    if (known) return known;
    const user = await this.lookUpPublicUser(userId);
    if (user && typeof user.pub === 'string' && typeof user.epub === 'string') this.publicUsers.set(userId, user);
    return user;
  }

  /** This person's keys, if the node has them: it signs their looks into the mailbox on the hub. */
  keysOf(userId: string): PeerHostIdentity['pair'] | null {
    return this.identity?.userId === userId ? this.identity.pair : null;
  }

  /** The key to encrypt with for this person; `hint` is one that came along with a Talk. */
  private async peerEpub(userId: string, hint?: string): Promise<string> {
    if (hint) this.peerKeys.learn(userId, { epub: hint }, 'hint');
    return await this.peerKeys.confirmed(userId, (id) => this.publicUser(id)) || String((await this.publicUser(userId))?.epub || '');
  }

  private async lookUpPublicUser(userId: string): Promise<{ pub?: unknown; epub?: unknown } | null> {
    if (this.options.publicUser) {
      const user = await this.options.publicUser(userId);
      return user && this.peerKeys.checked(userId, user);
    }
    try {
      const response = await fetch(`${this.options.apiBase}/api/users/${encodeURIComponent(userId)}`, { cache: 'no-store' });
      if (!response.ok) return null;
      const user = await response.json() as { pub?: unknown; epub?: unknown } | null;
      return user && this.peerKeys.checked(userId, user);
    } catch {
      return null;
    }
  }

  stop(): void {
    this.localSearch?.stop();
    this.catchUp.leaveRoom();
    if (this.nearby) { this.nearby.stop(); this.host?.releaseNearby(this.nearby); this.nearby = null; }
    this.host?.stop();
    this.host = null;
    this.graphOwedPeers = [];
    this.dm?.stop();
    this.dm = null;
    for (const wake of this.waiters) wake();
  }

  /**
   * Permanent device erasure, distinct from pausing connections or closing the WebView. `keep`: the
   * device's data goes into a backup file, so what this service stores stays, written out.
   */
  retire(keep = false): void {
    this.retired = true;
    this.stopCoreChanges?.();
    this.stopVersionNotices();
    this.localSearch?.dispose();
    this.stopFixes?.();
    this.options.radio?.follow('');
    clearInterval(this.unattendedTimer);
    clearTimeout(this.undecidedTimer);
    this.manifestTestGate?.release();
    this.stop();
    this.identity = null;
    this.settings = null;
    this.queue.length = 0;
    this.waitingForUser.clear();
    for (const listener of this.waitingListeners) listener();
    this.waitingListeners.clear();
    for (const done of this.guiCalls.values()) done(undefined);
    setP2PContactIdentityResolver(null);
    if (keep) { this.storage.flush(); return; }
    this.storage.retire();
    fs.rmSync(this.resumeFile, { force: true });
    fs.rmSync(`${this.resumeFile}.tmp`, { force: true });
  }

  /** Only what is still queued is known to reach the window that joins now. */
  private resetOffered(): void {
    this.offeredTalks.clear();
    for (const { event } of this.queue) this.noteOffered(event);
  }

  private noteOffered(event: PeerHostEvent): void {
    if (event.type === 'graph' && event.event.type === 'talk' && event.event.talk) this.offeredTalks.add(`${event.event.talkId}|${event.event.from}`);
  }

  /** The people on my list, connected by the node itself while no window shows the app. */
  private connectListed(members: Extract<PeerHostEvent, { type: 'nearby-roster' }>['members']): void {
    if (members.length > 0 && !this.hadListed) this.localSearch?.checkNow();
    this.hadListed = members.length > 0;
    const identity = this.identity;
    const position = this.position();
    if (!identity || !position || this.attended()) return;
    const roomId = position.scope?.startsWith('place:') ? position.scope.slice('place:'.length) : NEARBY_V3_ROOM_ID;
    const everyone = [...members, { userId: identity.userId, stageName: identity.stageName }];
    void this.call({ method: 'joinRoom', args: [roomId, everyone, { personal: true, replace: true }] })
      .catch((error) => this.log(`[peer-host] could not connect the people on my list: ${String(error)}`));
  }

  private push(event: PeerHostEvent): void {
    if (this.retired) return;
    this.noteOffered(event);
    if (event.type === 'nearby-roster') this.connectListed(event.members);
    if (event.type === 'link-opened') this.dm?.linkOpened(event.userId);
    if (this.ownsBroadcastOn) {
      if (event.type === 'neighbor-connected' || event.type === 'link-opened') this.catchUp.linkOpened(event.userId);
      if (event.type === 'nearby-roster' || event.type === 'manifest-compatibility') this.catchUp.schedule();
      if (event.type === 'graph' && event.event.type === 'declined') this.catchUp.declined(event.event.from);
    }
    if (event.type === 'graph' && event.event.type === 'owed') {
      this.graphOwedPeers = event.event.peers;
      if (this.nativeForeground === false) this.host?.mesh.setGraphOwed(this.graphOwedPeers);
    }
    this.queue.push({ seq: ++this.seq, event });
    while (this.queue.length > MAX_QUEUED_EVENTS) this.queue.shift();
    if (this.nativeForeground !== false) for (const wake of this.waiters) wake();
    if (event.type === 'graph' && event.event.type === 'answer') {
      const seq = this.seq;
      const answer = event.event;
      const timer = setTimeout(() => {
        // A window long-polls and gets each event at once: it runs the match step itself.
        if (seq <= this.deliveredSeq) return;
        void this.takeAnswer(answer);
      }, ANSWER_HANDOFF_MS);
      timer.unref?.();
    }
  }

  /**
   * An answer to one of my Talks that no window received within ANSWER_HANDOFF_MS is taken here: a
   * match gets its conversation and my Talk's files now. Waiting until the window had been gone for
   * the grace held the share 30 s and more (native-app/50, 2026-12-07); taking every answer, window
   * or not, doubled the match work during a starter-tag exchange and a C10's storage fell behind
   * (native-app/43, 2026-12-07). The event stays queued: a window that opens later still runs its
   * own match step, which merges the same conversation row and skips (or repeats under the same
   * message id) the share. A failed take, or an answer a window got and then died with, is taken
   * by `takeUnattended` once the window is gone.
   */
  private async takeAnswer(event: GraphEvent): Promise<void> {
    if (!this.host) return;
    // A match shares my files under their key: look it up beside the match checks, not after them.
    if (event.type === 'answer') void this.publicUser(event.from);
    const outcome = await this.matches.handle(event);
    if (outcome === 'matched' && event.type === 'answer') this.keepMatch(event.appTalkId ?? event.talkId, event.from);
    if (outcome !== 'skipped') this.log(`[unattended] answer: ${outcome}`);
  }

  private async events(ack: number | undefined, waitMs = 20_000, asker?: { open(): boolean }): Promise<PeerHostEventsAnswer> {
    if (typeof ack === 'number' && ack <= this.seq) while (this.queue.length && this.queue[0]!.seq <= ack) this.queue.shift();
    this.activePolls += 1;
    this.lastPollAt = Date.now();
    if (this.undecidedOwed && this.attended()) this.offerUndecidedIn(this.undecidedOfferMs, this.undecidedOwed);
    try {
      if (!this.retired && (this.nativeForeground === false || !this.queue.length) && waitMs > 0) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            this.waiters.delete(done);
            resolve();
          };
          const timer = setTimeout(done, Math.min(waitMs, EVENTS_WAIT_MAX_MS));
          this.waiters.add(done);
        });
      }
    } finally {
      this.activePolls -= 1;
      this.lastPollAt = Date.now();
    }
    if (this.nativeForeground === false) {
      return { events: [], seq: ack ?? 0, epoch: this.epoch, state: this.state() };
    }
    // Given to a window only if it is still there: a closed app leaves its last long poll open here
    // until it times out, and an answer handed to that would wait for the 30 s check.
    if (this.queue.length && asker?.open() !== false) this.deliveredSeq = Math.max(this.deliveredSeq, this.queue.at(-1)!.seq);
    return { events: this.queue.map((item) => item.event), seq: this.queue.at(-1)?.seq ?? this.seq, epoch: this.epoch, state: this.state() };
  }

  state(): PeerHostState {
    const host = this.host;
    const mesh = host?.mesh;
    const neighbors: PeerHostState['neighbors'] = {};
    for (const userId of mesh?.roomMemberIds() ?? []) {
      const pub = mesh?.neighborPub(userId);
      if (!pub) continue;
      const epub = mesh?.neighborEpub(userId) || this.peerKeys.epub(userId);
      neighbors[userId] = epub ? { pub, epub } : { pub };
    }
    for (const userId of mesh?.liveNeighborIds() ?? []) {
      const pub = mesh?.neighborPub(userId);
      if (!pub || neighbors[userId]) continue;
      const epub = mesh?.neighborEpub(userId) || this.peerKeys.epub(userId);
      neighbors[userId] = epub ? { pub, epub } : { pub };
    }
    const live = mesh?.liveNeighborIds() ?? [];
    return {
      running: !!host?.graph.isRunning(),
      neighbors,
      roomMemberIds: mesh?.roomMemberIds() ?? [],
      liveNeighborIds: live,
      openLinks: live.filter((userId) => host?.graph.isOpen(userId)),
      personalReady: mesh?.isPersonalReady() ?? false,
      nearby: this.nearby ? {
        entries: [...this.nearby.service.entries()],
        groupInfo: this.nearby.service.groupInfo(),
        audienceInfo: this.nearby.service.audienceInfo(),
        diagnostics: this.nearby.diagnostics(),
      } : null,
      ...(mesh ? { forwardingDiagnostics: mesh.getForwardingDiagnostics() } : {}),
      ...(this.dm ? { dm: this.dm.connections() } : {}),
      ...(this.networkPaused ? { networkPaused: true } : {}),
    };
  }

  private async call(call: PeerHostCall): Promise<unknown> {
    if (isDmCall(call as { method?: unknown })) return this.dmCall(call as unknown as DmCall);
    const host = this.host;
    if (!host) throw new Error('peer host is not started');
    const mesh = host.mesh;
    switch (call.method) {
      case 'joinRoom': {
        const joined = mesh.joinRoom(...call.args);
        this.catchUp.roomJoined(call.args[0], call.args[1]);
        await joined;
        if (this.host === host && mesh.getDiagnostics().roomId === call.args[0]) this.saveResume({ room: [...call.args] });
        return null;
      }
      case 'leaveRoom': this.catchUp.leaveRoom(); mesh.leaveRoom(...call.args); this.saveResume({ room: undefined }); return null;
      case 'networkChanged': mesh.networkChanged(); return null;
      case 'resumeRoomConnections':
        // The Android service keeps its own transports running while the WebView is detached.
        // Reconcile failed routes without dropping links the service may still be using.
        if (this.nativeForeground === undefined) await mesh.resumeRoomConnections();
        else mesh.networkChanged();
        return null;
      case 'setGraphOwed':
        mesh.setGraphOwed(this.nativeForeground === false ? this.graphOwedPeers : call.args[0]);
        return null;
      case 'offeredTo': mesh.offeredTo(call.args[0]); return null;
      case 'cacheTalkBody': mesh.cacheTalkBody(call.args[0], call.args[1]); return null;
      case 'openPersonalLink': return mesh.openPersonalLink(call.args[0]);
      case 'waitForConnectedNeighbor': return mesh.waitForConnectedNeighbor(call.args[0], call.args[1]);
      case 'updateForwardingSettings': mesh.updateForwardingSettings(call.args[0]); return mesh.getForwardingDiagnostics();
      case 'graphOpen': return host.graph.open(call.args[0]);
      case 'graphReopen': return host.graph.reopen(call.args[0]);
      case 'graphClose': host.graph.close(call.args[0]); return null;
      case 'localSearchState': return this.localSearch?.state() ?? null;
      case 'nearbyStart': this.nearbyAsked = true; this.saveResume({ nearby: true }); return this.startNearby(call.args[0]);
      case 'nearbyStop':
        this.nearbyAsked = false;
        if (this.nearby) { this.nearby.stop(); host.releaseNearby(this.nearby); this.nearby = null; }
        this.saveResume({ nearby: false });
        return null;
      case 'nearbyRefresh': await this.nearby?.service.refresh(); return null;
      case 'testSeekPath': return localPeerHostTestHooks(host).seekPath(call.args[0]);
      case 'nearbyGossipNow': return localPeerHostTestHooks(host).gossipNow();
      case 'nearbyAliveCheckNow': return localPeerHostTestHooks(host).aliveCheckNow();
      case 'nearbyDiagnostics': return localPeerHostTestHooks(host).nearbyDiagnostics();
      case 'testSession': return localPeerHostTestHooks(host).session(call.args[0]);
      case 'testReconnect': return localPeerHostTestHooks(host).reconnect(call.args[0], call.args[1]);
      case 'testMeshDiagnostics': return localPeerHostTestHooks(host).meshDiagnostics();
      case 'testProtocolManifest': return this.testProtocolManifest(call.args[0], host);
      case 'nearbyRefreshCounts': await this.nearby?.service.refreshCounts(); return null;
      case 'nearbyHubStats':
        if (!this.nearby) throw new Error('Nearby is not running');
        return this.nearby.hub.stats(...call.args);
      case 'nearbyHubVisited':
        if (!this.nearby) throw new Error('Nearby is not running');
        return this.nearby.hub.visited();
      case 'nearbyMeetNewPeople': return (await this.nearby?.service.meetNewPeople()) ?? false;
      case 'nearbyBackToFirstGroup': await this.nearby?.service.backToFirstGroup(); return null;
      default: throw new Error(`unknown peer call ${(call as { method?: string }).method}`);
    }
  }

  private async testProtocolManifest(action: 'hold' | 'status' | 'release', host: PeerHost): Promise<unknown> {
    const controller = this.controller;
    // Android passes this flag only for an explicitly enabled debug Activity.
    if (process.env.NODE_ENV === 'production' || process.env.IINPUBLIC_E2E_PORTABLE_CORE !== '1' || !controller) {
      throw new Error('manifest test controls unavailable');
    }
    if (action === 'hold') {
      if (this.manifestTestGate) throw new Error('manifest test gate already installed');
      const original = controller.acceptManifestSuffix.bind(controller);
      let resolveWait!: () => void;
      const wait = new Promise<void>((resolve) => { resolveWait = resolve; });
      const gate = {
        entered: false, wait,
        release: () => {
          controller.acceptManifestSuffix = original;
          resolveWait();
        },
      };
      this.manifestTestGate = gate;
      controller.acceptManifestSuffix = async (...args) => {
        gate.entered = true;
        await gate.wait;
        if (this.retired) throw new Error('peer host retired');
        return original(...args);
      };
    } else if (action === 'release') {
      this.manifestTestGate?.release();
    } else if (action !== 'status') {
      throw new Error('unknown manifest test action');
    }
    return {
      entered: this.manifestTestGate?.entered ?? false,
      checkpoint: JSON.parse(this.storage.getItem(PROTOCOL_MANIFEST_CHECKPOINT_STORAGE_KEY) ?? 'null'),
      archive: controller.publicArchive(),
      summary: controller.summary(),
      compatibility: controller.currentCompatibility(),
      mesh: await localPeerHostTestHooks(host).meshDiagnostics(),
    };
  }

  private startNearby(generation?: number): boolean {
    const host = this.host;
    if (!host) return false;
    if (this.nearby && generation === this.nearbyGeneration) return true;
    // A new GUI runtime (Nearby → a Place and back): stop the old one as the page does, which
    // leaves the hub, and start afresh for the new scope.
    if (this.nearby) { this.nearby.stop(); host.releaseNearby(this.nearby); this.nearby = null; }
    this.nearbyGeneration = generation;
    const runtime = host.createNearby({
      storage: this.storage,
      countIdentity: () => this.settings?.countIdentity ?? null,
      position: () => this.position() ?? null,
      pinnedAttestorKeys: () => this.settings?.pinnedAttestorKeys ?? [],
      // The node runs with no window; only an explicit pause from the GUI holds Nearby back.
      isPaused: () => this.settings?.paused === true,
      offScreen: () => !this.attended(),
      closePubs: () => this.closePeople.pubs(),
    });
    if (!runtime) return false;
    this.nearby = runtime;
    runtime.start();
    return true;
  }
}
