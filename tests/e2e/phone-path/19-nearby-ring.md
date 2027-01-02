# 19 — Nearby ring across three phones

covers: SPEC-6.1, SPEC-3.7

Alice, Bob and Carol each run on their own phone node (the third one the spec starts itself), all
at the same spot. Each of them must have the other two on their own Nearby list (J-NEARBY-01).
Then each makes a Talk and sends it, and the next person in the ring (Alice → Bob → Carol → Alice)
must find it in their incoming list (J-NEARBY-02). Every check is on the receiving side.

The steps are `tests/e2e/journeys/nearby-ring-journey.ts`, shared with `staged/stage4/07` (four
browsers) and `native-app/30` (real phones).
