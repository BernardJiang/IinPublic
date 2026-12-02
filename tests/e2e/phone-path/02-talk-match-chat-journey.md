# Phone path 02 — Talk, match and chat across two phones
covers: SPEC-3.4, SPEC-19.4

Alice (phone A) and Bob (phone B) stand at the same spot: they land in the same Nearby room and
see each other in it. Alice writes and broadcasts a flow Talk; Bob receives it and gives the
matching answer; both get the conversation and the direct P2P channel connects; a message Alice
sends appears on Bob's screen.

With `E2E_INJECT_TALK_RECEIPT_LOSS=1`, the sender drops a success receipt after a real offer;
the test verifies that the embedded host reclaims and retries that intent and that Bob retains
one matching Talk before answering.

It then checks that sending never makes anyone wait (J-CHAT-04,
`tests/e2e/journeys/dm-speed-journey.ts`): in both directions the composer clears and Send stays
free at once, the sender sees the message within 500 ms and the receiver within 2 s, including
while the sender's local save is held back 4 s. Two quick messages arrive in order, and every
message shows exactly once.
