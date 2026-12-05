# Android unattended Talk exchange

Status: implementation in progress, 2026-12-05. The user wants the embedded Android node to
continue eligible Talk exchange and saved-answer chatbot work when the app is off-screen or its
screen is off. Only new questions needing an answer should produce an actionable alert. This is
separate from Android's ongoing foreground-service status notification. The current implementation
only partially provides this behavior; no screen-off delivery guarantee is claimed.

## Current boundaries

- `NodeForegroundService` owns node startup, native discovery and the mailbox watcher. Native
  custody provisions a loopback-only legacy background mailbox agent. Android can still suspend
  networking or stop the process; Force stop and reboot do not promise unattended operation.
- Device-graph Talk storage, answer memory and the `graph.chatbot`/`graph.answer` commands live in
  the core. But `GraphLinkBridge` in the page owns peer-key lookup, link lifecycle, direct frames,
  `graph.pull` acknowledgment and dispatch of graph events. `IinPublicApp` owns roster catch-up,
  intake admission and chatbot orchestration. A running node by itself does not replace these.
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
