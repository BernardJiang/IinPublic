# A link looks for a better path while it is in use (J-TALK-14, FEAT-15)
covers: SPEC-29.6, REQ-CONN-06

Alice and Bob send each other a Talk every quarter of a second. Meanwhile first Alice's side, then Bob's looks for a better path of the running link, as a phone does when it joins a Wi-Fi network.

1. Between two phones.
2. Between a phone and a browser that made the link's first offer. Chromium's own WebRTC is on the other side.
3. Between a phone that made the first offer and a browser. Chromium says "disconnected" for 0.2 seconds when it takes the new offer, although messages go on; the app took that for a lost link.

Each time both sides must have looked twice, every Talk must arrive, and the link must be the same one as before.

All are on one computer, so the path found is no better than the old one. The move from mobile data to Wi-Fi itself is in `p2p-path-move.test.ts` (two real connections) and on real phones in `native-app/64` and `/65`.

Run: `npx playwright test -c tests/e2e/phone-path/playwright.config.ts 51-link-changes-path-in-use`
