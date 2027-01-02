# 20 — Row gestures with a finger, seen by the author

covers: SPEC-13.6

Alice and Bob are on two phone nodes with touch screens. Alice makes two tag Talks and sends them.
Bob has both in his Talks list and swipes with a finger: one left (Pass), one right (Like). His list
shows the passed Talk as passed and the liked one as kept. Alice's device decides Bob's Like as a
match, and both get the conversation (J-ROW-01, checked on the author's side).

The steps are `tests/e2e/journeys/row-gesture-journey.ts`, shared with `native-app/44`.
