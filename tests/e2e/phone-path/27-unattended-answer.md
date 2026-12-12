# Phone path 27 — the node answers with no window open
covers: SPEC-3.7, owner direction 2026-12-06 (step 3)

Alice is on phone A and Bob on phone B, on each other's Nearby list.

1. **J-AUTO-04:** Alice answers her own private Talk, so her chatbot knows the answer, and closes
   her app. Bob publishes a Talk asking the same question. Alice's phone node takes it in with no
   window open (`src/peer-host/unattended-talks.ts`), its chatbot answers, and Bob's device records
   the match. When Alice opens her app again, the conversation with Bob is there.

Added 2026-12-06: the GUI is a client of the node, so a phone in a pocket still exchanges.
