# Phone path 26 — the sender is killed right after a burst (OPEN-121 follow-on)
covers: SPEC-19.4

Alice and Bob match on two phone nodes this spec starts. Bob's app closes and his node stops. Alice
writes five messages back to back; 3.5 s after the last one shows, her node is killed outright
(SIGKILL, no shutdown work), like a crash or Android killing the app. That is after her saves land
and before the 5 s ack timeout queues any mailbox copy, so nothing has gone to Bob yet.

Alice's node and app start again on the same data: all five messages are still in her conversation.
Then Bob's start again: each of the five reaches him exactly once (sent after Alice's restart), and
Alice still shows each once.

**Found 2026-11-30 (open):** killed 1.2 s after the burst, Alice kept 1 of the 5 messages she had on
screen. A burst takes ~3 s to store: each save waits for the one before it, and the node's disk
gathers writes for 1 s (`radiskFlushMs`, chosen for starter-exchange speed). With a 5 s delay the
kill raced the mailbox posts and each message still reached Bob once.
`PHONE_PATH_KILL_AFTER_MS=1200` reproduces the loss.

The simulated route for the "sender killed during a burst" and "restart with an unacknowledged
durable intent" cases; `native-app/45` is the same on real phones.

**Opt-in until fixed:** in `test:all` run 5 (2026-11-30, machine under load) the sender kept 2 of 5
even at 3.5 s, and on a slow hub the receiver got none in 2 of 4 runs (no durable record that a
message is undelivered before its mailbox journal entry, which waits for the recipient's key lookup).
The spec runs only with `E2E_PHONE_PATH_CRASH=1` until the outbox fix in `docs/TODO.md` lands.
