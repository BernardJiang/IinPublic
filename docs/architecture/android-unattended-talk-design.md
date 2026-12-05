# Android unattended Talk exchange

Status: implementation in progress, 2026-12-04. The user wants the embedded Android node to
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
