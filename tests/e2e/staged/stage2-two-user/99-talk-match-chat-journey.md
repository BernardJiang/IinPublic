# 99 — Talk, match and chat journey on the web route

covers: SPEC-3.6, SPEC-19.4

Alice broadcasts a Talk in her browser; Bob, in another browser, receives it and gives the matching
answer. Both get the conversation and chat over the direct link. For every message the sender's
composer clears at once, Send stays free, the message shows within 0.5 s, and it reaches the other
browser within 2 s, also while Alice's local saves are held back 4 s. Two quick messages arrive in
order, and nothing shows twice.

Covers J-TALK-01..03, J-CHAT-01 and J-CHAT-04 on the web route (`docs/testing/journey-coverage.md`).
The steps are `tests/e2e/journeys/talk-match-chat-journey.ts` and `dm-speed-journey.ts`, shared with
`phone-path/02` and `native-app/37`.
