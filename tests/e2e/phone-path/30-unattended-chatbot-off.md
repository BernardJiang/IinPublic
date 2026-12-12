# Phone path 30 — the node keeps Talks for me when my chatbot is off
covers: SPEC-3.7, REQ-MOBILE-BG (respect the auto-answer setting)

Alice is on phone A and Bob on phone B, on each other's Nearby list.

Alice answers her own private Talk, so her chatbot knows the answer, then turns her chatbot off
and closes her app. Bob publishes a Talk asking the same question. Alice's node takes it in with no
window open but does not answer it: it keeps it as a question waiting for her (`GET
/api/peer/waiting` counts it) and Bob records no match. When Alice opens her app again, Bob's Talk
is in her Talks list, still unanswered.

Added 2026-12-09 (D10 qualification: policy changes).
