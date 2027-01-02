# 45 — Someone nearby is suddenly gone

covers: SPEC-23.7, SPEC-5.2

Alice, Bob and Carol each run on their own phone node and are near each other. Alice's Talks reach
both. Then Carol's phone dies without a goodbye. Alice writes two more Talks and switches them on:
each must be on Bob's phone about as fast as before (3 seconds more at most), although Carol is still on Alice's list and
cannot be reached. Before 1.0.504 Alice's phone first tried Carol for 5 seconds, twice per Talk.

The steps are `tests/e2e/journeys/someone-just-left-journey.ts`, shared with `staged/stage3/86`
(three browsers).
