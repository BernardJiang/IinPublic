# 46 — An app too old to talk to

covers: SPEC-19.13

Tom and Ann each run the current app on their own phone node; Olga's node says it is 1.0.499, older than
the oldest version the others talk to (`MIN_PEER_APP_VERSION`, 1.0.500). The hub has Olga's card and
introduces her to both. Tom and Ann list each other but not Olga, get each other's Talks but not Olga's,
and Olga gets none of theirs.

The steps are `tests/e2e/journeys/old-app-journey.ts`, shared with `staged/stage3/87` (three browsers).
