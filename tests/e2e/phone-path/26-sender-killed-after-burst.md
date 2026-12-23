# Phone path 26 — the sender is killed right after a burst (OPEN-121 follow-on)
covers: SPEC-19.4

Alice and Bob match on two phone nodes this spec starts. Bob's app closes and his node stops. Alice
writes five messages back to back; 0.3 s after the last one shows, her node is killed outright
(SIGKILL, no shutdown work), like a crash or Android killing the app. That is after her saves land
and before the 5 s ack timeout queues any mailbox copy, so nothing has gone to Bob yet.

Alice's node and app start again on the same data: all five messages are still in her conversation.
Then Bob's start again: each of the five reaches him exactly once (sent after Alice's restart), and
Alice still shows each once.

**Found 2026-11-30:** killed 1.2 s after the burst, Alice kept 1 of the 5 messages she had on
screen. A burst takes ~3 s to store: each save waits for the one before it, and the node's disk
gathers writes for 1 s (`radiskFlushMs`, chosen for starter-exchange speed). With a 5 s delay the
kill raced the mailbox posts and each message still reached Bob once.
`PHONE_PATH_KILL_AFTER_MS=1200` reproduces the loss.

The simulated route for the "sender killed during a burst" and "restart with an unacknowledged
durable intent" cases; `native-app/45` is the same on real phones.

**Fixed 2026-12-01 (DM outbox, `src/core/dm-outbox.ts`):** in `test:all` run 5 the sender had kept 2
of 5 at 3.5 s, and on a slow hub the receiver got none in 2 of 4 runs: nothing durable said a message
was undelivered before its mailbox journal entry, and each save also waited ~1.5 s for a graph
refresh. Now the "still to deliver" record is stored with the message and re-sent at start, and
saves no longer wait for the refresh; five messages are stored by ~2.9 s. A kill at 1.2 s still keeps
only what was stored (1 of 5); those never showed as delivered. Runs by default (was opt-in with
`E2E_PHONE_PATH_CRASH=1`). `PHONE_PATH_DEBUG_LOG=<file>` notes each save time.

**2026-12-23 (D10): killed 0.3 s after the burst, all five are kept** (was 3.5 s; a kill at once kept 0
of 5). Two causes. Every save waited its full 1.5 s limit, because Nearby writes an empty record when its
member list has not changed and Gun never confirms one (`node-store.ts`). And a write counted as saved
only after Radisk's 1 s flush; now it is saved once it is in a small journal file
(`src/node-app/radisk-write-journal.ts`). A save takes 31-65 ms instead of 1.6-2.9 s. Killed 1 ms after
the last message shows, 4 of 5 were kept: that one still said "sending".
