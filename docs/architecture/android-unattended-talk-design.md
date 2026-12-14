# Implementing the existing Android unattended service requirements

Status: implementation in progress, 2026-12-05. The authoritative requirement is
`docs/specs/iinpublic-technical-specifications.md` §10.4 (REQ-MOBILE-BG-01–08), applying the
existing Android node decision D10 (§31.1) and automatic Talk exchange (§6.1a), together with
the IPFS attachment requirements (§25.4). This document is an implementation plan for those
requirements, not a new optional product design. The user wants the embedded Android node to
continue eligible Talk exchange and saved-answer chatbot work when the app is off-screen or its
screen is off. Only new questions needing an answer should produce an actionable alert. This is
separate from Android's ongoing foreground-service status notification. The current implementation
only partially provides this behavior; no screen-off delivery guarantee is claimed.

The same service boundary must support IPFS/Helia attachment pinning, availability, fetching and
queued transfers in the background. Lazy initialization remains allowed when there is no content
work or availability requirement; IPFS is not the structured-data store. **2026-12-07 (1.0.318,
Node 24):** the node owns Helia where it runs the peer host (`src/node-app/content-node-service.ts`,
`content.*` core requests): blocks and pins live on its disk (`<dataDir>/ipfs`, blockstore-fs and
datastore-fs), Helia starts on the first content request or, when something is pinned, 15 s after
node start with no window. Its libp2p is small: TCP and WebSockets, LAN mDNS, the configured
bootstrap peers, DHT only when `IINPUBLIC_P2P_DHT_ENABLED`; no WebRTC, UPnP, delegated HTTP routing
or gateways. The page's `WebContentNodeService.useHost` sends store, fetch and unpin there and keeps
encryption and decryption itself, so no key reaches the content service. Erase wipes the store. A
browser still runs Helia in its page. Not done: the DM DataChannel that serves a matched peer's
`requestAttachment` is still page-owned, so with no window only bitswap serves the block. Checked on
real phones (native-app/49, 1.0.321): P30→C10 and FRD→M10, 1.6–1.8 s from app closed to fetched.

## Current boundaries

- `NodeForegroundService` owns node startup, native discovery and the mailbox watcher. Native
  custody provisions a loopback-only legacy background mailbox agent. Android can still suspend
  networking or stop the process; Force stop and reboot do not promise unattended operation.
- The Android Node service owns peer links, the graph pump, unattended intake and automatic
  Broadcast On catch-up. It uses its current Nearby or Place list, saved Talk and audience
  settings, and pairwise block status to select eligible offers. The shared graph records each
  offer and checks its eligibility before committing it to the encrypted pair log. The WebView
  processes presentation events, including sent-to indicators and match collection associations.
  The browser runs its peer links and catch-up in the page.
- The old background mailbox agent recognizes legacy Talk bodies and responses. The current graph
  route must not be assumed to deliver those bodies to it. Its policy snapshot is not a substitute
  for graph-owned saved answers and versioned answer state. Its journal holds at most 500 events;
  when full, the legacy agent leaves additional envelopes in the mailbox until events are consumed.
  Mailbox retention limits and service-owned graph durability still need independent qualification.
- `graph.pull` has one acknowledgement stream for frames and page events. Starting a second
  independent consumer against it can acknowledge data the other consumer has not handled; a
  background runner must not do that. A host restart also loses in-memory pull state.
- Current Nearby mode and scope, Broadcast On, contacts, blocks, intake/age filters, user-approved
  answer modes, location consent and Talk revision rules are product constraints, not optional
  optimizations. Availability must not broaden audiences or infer new answers.
- The native Nearby checkpoint expires after 20 minutes without a page refresh and stops the
  radios, including in `always` mode. A service-owned session must renew an authorized, current
  scope itself or deliberately stop when it cannot verify freshness; removing the expiry alone
  would continue advertising a stale room or identity.

## Target ownership and contracts

On Android the foreground service is the lifecycle owner and the embedded Node core is the sole
owner of the active graph session. The Activity is a client that can attach, detach and render
durable state. The page must never start a second graph pump for that session. Browser and desktop
hosts retain their existing page-owned transport until they explicitly support the host protocol.

The service starts while an Activity is visible, using native custody to provision the active
identity into the local node over the authenticated loopback channel. Its versioned snapshot must
bind the user ID to the SEA public key, selected room and approved policies, including the chatbot
switch and location-comparison consent. Only one identity/scope generation is active; a newer
snapshot, logout or Off invalidates old timers and in-flight work before further transmission.
Persist only the minimum policy required for this job, encrypted with Android Keystore. The node
must reject a policy for a different custody key and must not send a Talk under an earlier room.

The Android host supplies an authenticated peer-transport adapter compatible with the current
WebRTC/mesh handshake and `graph-gun` frames. Native discovery supplies route candidates, never
identity; the existing signed identity and room checks decide whether a link is eligible. The
adapter exposes peer-up, peer-down and received-frame events, plus a bounded send operation with
backpressure. It owns signaling and link replacement independently of Activity and WebView. Pair
logs remain end-to-end encrypted and must not be published to a general Gun relay. Android peers
must interoperate with existing web peers; a new native-only LAN route is an optimization, not a
replacement for this compatibility requirement.

The Node host alone consumes `graph.pull`, routes frames through the adapter and records graph
events in a durable work inbox before acknowledging the graph batch. The page observes an
independently acknowledged projection and cannot advance the host's cursor. Persisted records
identify the session generation, sender, Talk ID and version (or response event ID); replay is
idempotent across process death. If storage is full or a journal write fails, retain the original
work and retry: no bounded queue may silently evict unconsumed questions or replies. Durable
completion must precede deletion of a mailbox envelope or acknowledgment of its graph batch.

For an eligible discovery, run the same Broadcast On, audience, room and exchange-ledger checks
as foreground catch-up, then queue only the versions owed to that peer. On receipt, perform the
same intake, age and block checks before accepting a Talk. Use `graph.chatbot` with the saved
location consent and `graph.answer` with the approved complete answer; preserve partial/unknown
questions as actionable state. Version changes create new work; duplicate frames and already
answered versions do not. Peer responses are stored and classified through the same graph and
match rules, whether or not an Activity is attached.

The notification projection is derived from persisted actionable questions, keyed by identity,
Talk revision and question. It is reconciled after retries, manual answers, passing a tag, Talk
deletion, policy changes and Activity attachment. A disabled notification permission changes only
presentation: pending work remains available in the app. The foreground-service status remains a
separate Android notification. Do not infer that an unclassified envelope needs the user's answer.

## Handoff and recovery details

- Negotiate an explicit Android host capability before starting a graph pump. A capable host owns
  `graph.identity`, `graph.open`, `graph.hear`, `graph.close` and `graph.pull`; the page subscribes
  to a host event view and invokes ordinary commands. If the host is unavailable, show a degraded
  state and retry the host: do not quietly start a competing page pump. Older native shells without
  this capability continue to use the existing page bridge.
- The host journals each pulled batch, including unsent frames and event references, before its
  next `graph.pull` acknowledgement. Frame send completion means only local transport acceptance;
  peer graph-log acknowledgements still control delivery and retry. Store page-projection work under
  a separate cursor so the Activity cannot acknowledge service work. On restart, replay pending
  records before accepting a new graph batch; if an interrupted write cannot be recovered, retain
  the source batch rather than silently advancing. A new version and each responder event need
  stable IDs in the event contract; the current `talk` event lacks an explicit version ID.
- The active session snapshot must have an explicit revision and native custody key binding.
  Process policy changes on one ordered lane, cancel retry timers and close old-scope links, and
  prevent stale continuations from sending after their generation is invalidated. Persist a
  disabled/tombstone state on logout before reporting logout complete. A request already handed
  to the network cannot be recalled; the implementation must define the transition boundary and
  ensure no new request starts under the old generation afterward.
- Rebuild eligible peer catch-up from the current active roster and graph exchange ledger, not
  from a cached WebView roster. A confirmed connection is a route, not proof the peer belongs in
  the current list. Room membership, Broadcast On, recipient limits and in-flight offers must be
  checked again immediately before queueing, including after a restart or link replacement.
- Do not renew the 20-minute Nearby checkpoint merely because the service timer fired. Renewal
  needs a still-authorized identity and room, and a current location/scope obtained under the
  applicable Android permission. If scope freshness cannot be established, stop advertising and
  retain unsent work until the user or a permitted source establishes a new scope.
- Use separate state for `pending`, `answered`, `passed`, `rejected` and `deleted` per Talk
  revision and sender; do not turn delivery, response or generic wake events into question alerts.
  Reconcile notification IDs from that state instead of counting envelopes, including after process
  recreation and when notification permission is later granted. A response queued in a durable
  outbox counts as an answer, but merely deciding to answer does not.

## Code migration and compatibility

1. Add a versioned host capability and native loopback protocol in the embedded Node routes and
   `BackgroundAgentCoordinator`. Include generation and identity on every operation, bounded
   payload sizes, authorization and explicit errors. Do not expose SEA private keys to the page.
   Extend the persisted native policy with a public-key binding and logout tombstone before using
   it to initialize a graph session.
2. Implement the native peer adapter for the same handshake, signaling and data-channel frame
   protocol used by `p2p-webrtc-session.ts` and `peer-mesh-service.ts`; forward native discovery
   candidates to it independently of `MainActivity`. The current Android build has no Node WebRTC
   provider, so selecting and integrating an Android-supported WebRTC implementation is real
   implementation work, including ABI, licensing, packaging and interoperability tests. Prefer
   running the existing signed signaling and encrypted-session state machine in Node with a narrow
   authenticated bridge to native WebRTC primitives over reimplementing the security protocol in
   Kotlin. The adapter must cover peer-connection lifecycle, SDP/ICE, data-channel state and
   backpressure; its events must be generation-fenced and must never pass private keys to JavaScript
   in the Activity. The [WebRTC Android build](https://webrtc.github.io/webrtc-org/native-code/android/)
   and [webrtc-sdk Android package](https://github.com/webrtc-sdk/android) are candidates to
   evaluate, not dependencies already chosen or qualified for this project.
3. Extract the shared link pump from `graph-link-bridge.ts` behind transport and journal ports.
   Run it once in Node for the capable Android host; on an old host or website retain the existing
   page pump. The new host exposes independently acknowledged page events and the page disables its
   own pump only after capability and session ownership are established. Exercise attach/detach,
   Activity recreation and host restart without overlapping owners.
4. Extract the admission and catch-up rules from `handleMeshTalkBody`,
   `catchUpPeerInActiveRoom` and their dependencies into host-callable operations. Inputs include
   a verified peer, fresh active roster, Talk version, current policies and exchange ledger. Move
   side effects through the graph and durable outbox rather than depending on UI controllers or
   page timers. Continue to enforce each existing receiving and broadcast limit.
5. Add the graph chatbot and answer-state worker, then notification projection and native bridge
   reconciliation. Keep old legacy mailbox support behind its existing route while old peers may
   still send those payloads; do not conflate its events or its progress with graph completion.
   Ship the host mode only when end-to-end tests prove both legacy and current graph paths, with
   web↔Android interoperability and no duplicate replies under page/service overlap.

Required crash boundaries include after graph apply but before inbox write, inbox write before
graph acknowledgement, answer intent before graph send, transport acceptance before peer ack,
and notification post before state reconciliation. Tests must restart the actual embedded node
and assert receiver-visible outcomes; in-memory mocks alone do not establish persistence.

`background-graph-inbox.ts` now implements an encrypted capture-before-ack handoff and separate
service/page event completion. It is not wired into production. On a failed disk write the pump
holds its pulled batch in memory and retries it without another pull; a node-process crash at that
point can still lose this in-memory batch. The production owner must recover applied graph work
from durable source state or journal it before graph application acknowledges the peer. The
current primitive alone does not establish crash-safe end-to-end graph delivery.

On 2026-12-05 the handoff's isolated filesystem tests covered encrypted restart, a real
`createPullBuffer` on failed journal replacement, independent service/page completion, stale
generations, serialized pulls and bounded-capacity backpressure. These tests do not start an
Android owner or verify actual peer exchange. The full Jest rerun passed 4,170 tests (15 skipped);
Jest forced a worker to exit. The partial-auto browser journey passed after the notification
refactor; an earlier edited-Talk browser run passed four cases. The full `test:all` run was
interrupted in browser phases and is not a passing full-suite result.

On 2026-12-06 the legacy policy snapshot gained `publicKey` and `revision`. The embedded node
rejects a snapshot whose key differs from the custody pair (stopping the running session) and a
lower revision for the same user and key; Android's store refuses the same stale write before it
persists it; `IinPublicApp.logout()` sends a disabled snapshot first. This is the binding the
host-owned session will reuse; the session, generation fencing of graph work and tombstone
persistence for a future graph owner are not implemented.

### WebRTC in the embedded node (owner decision 2026-12-06: option 1)

The owner chose a WebRTC implementation driven by Node over a native-only LAN route. Selected for
evaluation and now in the tree: **werift 0.24.4** (pure TypeScript, MIT). 0.24.x is the last
release line that supports Node 16+; 0.25+ require Node 22, and the phone runs nodejs-mobile
18.20.4, so the version is pinned. It needs no native ABI build, no Kotlin WebRTC bridge and no
AAR. A native libwebrtc AAR remains the fallback if phone CPU or battery measurements rule
werift out.

Evidence so far (2026-12-06, desktop only, not yet on a phone):
- werift on Node 18.20.4 ↔ Chromium (Playwright) data channel, werift as answerer and as offerer:
  open in 130–250 ms, text both ways, 20 × 60 KB in ~48 ms.
- `src/node-app/werift-webrtc.ts` gives Node the `RTCPeerConnection`, `RTCSessionDescription`
  and `RTCIceCandidate` globals the page's `P2PConversationSession` uses (Buffer messages become
  strings; one URL per ICE server; `max-message-size` advertised as 1 MiB because werift's
  64 KiB default refused an encrypted 256 KiB `graph-gun` frame).
- `src/test/unit/node-webrtc-session.test.ts`: two unchanged `P2PConversationSession`s in Node
  (real SEA keys, signed handshake, encrypted channel, real ICE/DTLS/SCTP on loopback) connect in
  ~0.6 s and carry a small and a 200 KB mesh frame each way. Signalling uses an in-memory stand-in
  for the Gun calls, because Gun does not echo writes inside Jest.
- The wrapper bundled by esbuild with `target: node18` (1.6 MB) runs on Node 18.20.4 and carries
  a 300 KB message between two peers in 257 ms.

### The GUI as the node's client (owner direction 2026-12-06)

The intended design from the start: a Node.js service owns everything that talks to other phones,
and the GUI is its client. A browser has no such service, so it runs the same code in the page.

- `src/peer-host/peer-host.ts` (`PeerHost`) wires, once, the core `PeerMeshService`, the
  `P2PConversationSession` transport, `GraphLinkBridge` (the single `graph.pull` consumer) and
  `NearbyV3Runtime` (knocks, gossip, unreachable probes), behind ports. It reports to the GUI as
  `PeerHostEvent`s (graph events, neighbor connected, link opened, Nearby roster and counts,
  manifest compatibility, pings).
- `src/peer-host/client.ts`: the GUI holds a `PeerHostClient` — `PeerHost` in a browser, or
  `RemotePeerHost`, which drives the node's host with `peer.*` requests on the authenticated core
  channel (`/api/core` and the device WebSocket) and long-polls `peer.events` (own cursor, a node
  `epoch` so a restarted node is started again). It keeps a mirror of the node's state (neighbor
  keys, open links, room members, Nearby list) for the GUI's synchronous reads.
- `src/node-app/peer-host-service.ts` (`PeerHostService`): the node's host, started by the GUI's
  `peer.start` with my identity and settings (Nearby position, count identity, attestor keys);
  events queue (up to 5,000) while no window polls. Nearby's list state lives in
  `peer-host-storage.json` in the node's data dir. `core-routes.ts` answers `peer.*` and adds
  `peerHost` to `core.capabilities`; the page probes it at `resolveCoreHost` and, when present, runs
  no mesh, links or Nearby of its own (`window.__iinpublic_peer_host()`).
- The node supplies `globalThis.crypto` from `require('crypto').webcrypto` when it installs the
  WebRTC globals: Node 18 on the phone has no global WebCrypto, and the session handshake needs it.
- E2E hooks that work on either host: `window.__iinpublic_peer_test()` (`session`, `reconnect`,
  `gossipNow`, `nearbyDiagnostics`). `IINPUBLIC_PEER_HOST=off` on the node turns the capability off
  (the page runs the host, as before) for A/B checks.
- Found by the phone-path run in this mode, fixed:
  - werift's close alone did not tell the other side: it waited on a dead link for over 10 s, and
    a person who walked into a Place stayed on the other's Nearby list (04 J-ROOM-03).
    On a final close (the session was disposed, `markFinal()`), `NodeRTCPeerConnection.close()`
    now closes its channels first (SCTP stream reset) and the connection 50 ms later; the other
    side notices in ~50 ms (`node-webrtc-session.test.ts`). A rebuild closes without that: an early
    channel close raced the peer's own rebuild (07b).
  - A rename reached the node only at `peer.start` (06): the stage name now travels with the
    settings, and a rename reissues my card.
  - Nearby commands go to the node in order, my settings (point and scope) before a refresh or
    start, and each new GUI runtime (a new scope) gets a fresh node runtime, as in the page.

Evidence: `node-peer-host.test.ts` (two devices, each a `RemotePeerHost` driving a
`PeerHostService` over a real device-graph host and werift: links open, each GUI hears its
neighbor, a graph message crosses); phone-path 13 asserts the phone runs `remote` and the browser
`local`, and Talks cross both ways; the phone-path suite runs in that mode.

#### Step 3: the node answers with no window

- The node treats a gap of `IINPUBLIC_UNATTENDED_GRACE_MS` (default 30 s) with no `peer.events`
  poll as no window. A window polls again within its 20 s wait, so only a closed or frozen one
  leaves that gap. Every 2 s the node then takes the Talks still queued for the window
  (`UnattendedTalks`, `src/peer-host/unattended-talks.ts`).
- It applies the same rules as the window, from the same places:
  - the intake policy the window sends with its settings (`unattended`: filters, contacts,
    Travelers, age verification, chatbot on/off, location consent), checked by
    `backgroundTalkPassesPolicy`;
  - a block in either direction (hub block-status);
  - the chatbot's answers from the device graph (`graph.chatbot`).

  A Talk these rules refuse is declined (`graph.declineArrival`), as in the window. An answer is
  committed and sent by the portable `ResponseSubmitEffects` (`response.commit`, then
  `graph.answer`).
- What only the window keeps waits for it: its exchange records, a conversation on a match, the
  answered row. The node queues an `unattended-answered` event, and the window does its own part
  with `skipSend` (the commit is repeated with the same response id and version; nothing is
  sent again).
- The page no longer leaves the peer room on unload when the node owns the host: the node stays
  on the list and keeps answering.
- Left for the window: a Talk the chatbot cannot answer yet (`wait`), a passed tag (`pass`), and
  the strangers-per-minute budget.
- Evidence: `unattended-talks.test.ts` (answer, decline by policy, block or age gate, keep, no
  double answer) and phone-path 27 (J-AUTO-04). In phone-path 27, Alice's app is closed and Bob's
  Talk is answered by her node's chatbot about 30 s later. Bob records the match, and Alice's
  reopened app has the conversation.
- Found while writing 27: a Talk created right before the app closes may not yet have its
  self-answer in the graph. The node then keeps it for the window rather than answering.

Kept across a node restart (2026-12-06): the node writes each `unattended-answered` note to the
device core (collection `unattendedAnswers`) before the answer goes out, then again with the
outcome; a failed send removes it. The window finishes the notes as they arrive and, about 3 s and
30 s after it starts, those a restart left behind (taking the outcome from its own commit when the
note has none), then removes each one (phone-path 27, second case: the node is restarted before
the app reopens).

Catch-up: arrivals nobody decided on (neither accepted onto the incoming list nor declined;
declines are now recorded locally as `ix/declined/<talkId>`, so a later re-offer is open again)
are listed by the core request `graph.undecided`. A node going unattended takes them in with its
queued events (and looks again every 5 min); a window joining a new host (after a node restart)
gets them as ordinary Talk events.

Resuming with no window (owner chose "native hands key over", 2026-12-06): each window start
saves what it runs, without private keys, to `peer-host-resume.json` in the node's data folder
(identity, public keys, settings, the room it joined, Nearby on or off); erase and `peer.stop`
delete it. When the service starts the node, `BackgroundAgentCoordinator.resumePeerHost` waits for
`/health`, reads the pair from Keystore custody (`readPairForBackground`, as the background agent's
provisioning does) and sends `peer.resume` over `/api/core` with the service's token. The node
starts the saved host only for a pair whose public keys match, rejoins the room and restarts
Nearby; a running host is left alone. Checked on the C10 (1.0.313): after `am crash`, Android
brought the process back ~45 s later and the node logged "resumed … room rejoined, Nearby on" and
accepted a knock. Unit test: `node-peer-host.test.ts` (resume, other identity refused, stop
forgets). idle signalling churn (OPEN-124); the node keeps its own
protocol manifest controller (bundled history, not the page's activated one); DM sessions stay in
the page; real-phone numbers are in docs/testing/android-transport-measurements.md (2026-12-06, step 4).

## Android limits

The app must start the foreground service from an allowed user-visible state and satisfy the
declared service type's prerequisites. Android restricts background foreground-service starts,
especially when a service uses while-in-use permissions; a foreground service is not a guarantee
of uninterrupted network access in Doze. Force-stop, user-stopped services, reboot and vendor
restrictions need explicit, separately tested behavior. See Android's
[background start restrictions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start),
[foreground service type requirements](https://developer.android.com/about/versions/14/changes/fgs-types-required)
and [Doze guidance](https://developer.android.com/training/monitoring-device-state/doze-standby).

## Required implementation sequence

1. Define a host-owned, restartable session for the active identity and room. Provision it from
   native custody and a versioned local policy snapshot; verify user/identity matching, reject stale
   or malformed snapshots, and invalidate the session on logout or scope/settings changes. The
   WebView may observe and update state, but its absence must not stop the owner.
2. Move peer discovery and the graph-frame transport behind host-owned ports, including explicit
   Android-native connectivity handoff. Preserve authenticated peer identity, room eligibility,
   direct/relay privacy, compatibility with peers that do not support the new route, and bounded
   reconnect/backoff. Do not forward pair-private Gun traffic to a general hub merely for uptime.
3. Give transport and event processing durable, independent ownership. Persist intent/event identity
   and acknowledgments before removing an envelope or acknowledging a graph batch; replay after
   crashes without dropping frames or having page and host consume one another's acknowledgments.
   Preserve existing host-generation, lease and duplicate protections.
4. Run the graph's own saved-answer lookup and answer command for eligible received Talk versions.
   Reuse the same intake, block, age, answer-mode, edit and deduplication rules as the foreground.
   Only an approved complete answer may be sent automatically. Persist unknown or partially answered
   questions as actionable work; record peer replies and match outcomes without requiring the page.
5. On eligible peer discovery, recover the current Broadcast On Talk set, calculate what that peer
   is owed using the existing graph exchange ledger, and deliver it with the existing limits. Room,
   user and settings changes must cancel stale work, not send it under the wrong scope.
6. Derive notifications from durable actionable state keyed by Talk version and unanswered question,
   not mailbox envelope count. Deduplicate retries and suppress alerts for complete auto-answers,
   responses, filtered/rejected content and already answered versions. Reconcile notification state
   on app open and manual answer. If content cannot be classified, retain it for retry; do not
   label it answered or delete it. The current generic mailbox fallback remains until this path can
   classify graph arrivals, so the requested notification rule is not yet fully implemented.

## Evidence required

Use synthetic identities and data in tests. Cover no-WebView node startup, known/unknown and partial
answers, join/catch-up, filtered and blocked peers, duplicate/out-of-order versions, crash boundaries,
concurrent page/service ownership, retries and policy/identity/room changes. Verify exactly-once
logical outcomes at the receiver despite retries and preserve data when notification permission is
absent. Then run current-build physical Android tests with screen off, Activity closed and ordinary
process recreation; record devices, versions, network, elapsed time and battery conditions. Test
force-stop/reboot separately without implying they restart the app. Fixed-location/USB tests do not
replace carried-field or vendor-power qualification.
