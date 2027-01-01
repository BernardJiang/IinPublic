# 52 — A device whose clock is off

covers: SPEC-19.13.6

Alice's phone is three minutes ahead, its node and its page; Web is a browser ten minutes behind. Both learn the
hub's time from its answers and sign and check with that. They find each other in Nearby, Alice's Talk reaches Web,
Web answers it as a match, and messages arrive both ways. Before BUG-57 neither saw the other.

The steps are `tests/e2e/journeys/talk-match-chat-journey.ts`; `staged/stage2/108` runs them with two browsers.
