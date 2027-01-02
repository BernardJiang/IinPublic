# 99 — Place journey on the web route

covers: SPEC-3.3

Alice creates a Place in her browser. Bob, in another browser on the same hub, finds it in his
room list and enters; the hub lists both of them, and each sees the other in the member list. Both
go home; the empty Place is still listed for Bob and for Carol, who opens the app only after they
left, and it shows on Carol's map. Bob enters the empty Place again.

Covers J-PLACE-01..07 on the web route (`docs/testing/journey-coverage.md`). The steps are
`tests/e2e/journeys/place-journey.ts`, shared with `phone-path/01`.
