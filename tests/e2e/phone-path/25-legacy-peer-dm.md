# Phone path 25 — DMs between a current app and one without DM acks (mixed versions)
covers: SPEC-19.4

The old build is **v1.0.286** (Play Alpha and the website, 2026-11-23); DM acknowledgements
(`dm-ack`, OPEN-122) came on 2026-11-27. Bob on phone B runs as that build through the protocol
stand-in `window.__test_legacy_dm_v1` (`src/web/services/p2p-webrtc-session.ts`): he sends no ack,
ignores one, and counts a DM as delivered once the channel takes it. Alice on phone A is current.

1. **Current → old.** Alice's DM reaches Bob live; no ack comes back, so after 5 s Alice's app also
   queues it to the mailbox (her log says "queueing to mailbox"). Bob gets the mailbox copy too and
   must show the message exactly once, 15 s later and again after his app restarts.
2. **Old → current.** Bob's DM reaches Alice once; her ack is ignored without harm.

The stand-in reproduces the old wire behaviour only; it is not the old app. A run against the real
v1.0.286 bundle is still owed (OPEN-121 follow-on).
