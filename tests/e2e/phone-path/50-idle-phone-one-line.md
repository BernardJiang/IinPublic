# A phone at rest keeps one request open at the hub (J-NEARBY-14, FEAT-12)
covers: SPEC-19.8

Alice's app is closed. Her node goes on searching (a simulated Android service reports a Wi-Fi to it) and Android's watcher waits for her mail.

1. For one minute everything her node asks of the hub is counted: no wait for contact requests of its own, no check whether the hub is there, and the one open
   request is not renewed. Up to 1.0.525 there were three and two of them a minute. With nobody near, it asks the hub for people at most once (it was twice a minute).
2. Bob, who was never there before, opens the app next to her: his direct link to her opens although her app is closed.
3. A letter for her is announced to Android's watcher within 5 seconds.

Run: `npx playwright test -c tests/e2e/phone-path/playwright.config.ts 50-idle-phone-one-line`
