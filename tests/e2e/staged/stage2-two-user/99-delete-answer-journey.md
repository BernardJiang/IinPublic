# 99 — Delete my answer on the web route

Alice broadcasts a Talk in her browser; Bob, in another browser, answers it as a match and both
get the conversation. Bob then deletes that answer from his Me tab (long-press, Delete answer). The
row leaves his Me tab at once and the Talk no longer counts as answered. Alice's device forgets how
it decided Bob's answer, and her conversation with Bob is withdrawn with "They deleted their
answer".

Covers J-ANS-01..03 on the web route (`docs/testing/journey-coverage.md`). The steps are
`tests/e2e/journeys/delete-answer-journey.ts`, shared with `phone-path/11` and `native-app/44`.
