# 87 — An app too old to talk to (browsers)

covers: SPEC-19.13

Tom, Ann and Olga are near each other in three browsers; Olga's app says it is 1.0.499, older than the
oldest version the others talk to (`MIN_PEER_APP_VERSION`, 1.0.500). The hub has Olga's card and introduces
her to both. Tom and Ann list each other but not Olga, get each other's Talks but not Olga's, and Olga gets
none of theirs. Same steps as `phone-path/46` (`tests/e2e/journeys/old-app-journey.ts`).
