# One-time location in a matched conversation

covers: SPEC-6.3, SPEC-20.6

Two Chromium profiles use a synthetic location. The sender checks the peer, coordinates and
accuracy in the confirmation, cancels once, then accepts. Both profiles must display the
message. Explicit cleanup starts as soon as the live copy appears. Each private history must
contain exactly one copy with the same message ID, and the sender's outbox must have cleared
it. Closing the tabs must produce no bridge, journal or cleanup timeout errors.
