# Blocked without a network (J-BLOCK-02, BUG-15)

covers: SPEC-3.8, SPEC-5.2

Alice's phone has no network when she blocks Bob from the room's member list. Her own phone refuses him at once. The app is
killed and started again, still without a network; the hub knows nothing. When the network is back, the hub learns of the block by itself.

The same in a browser: Bob blocks Alice while the hub cannot be reached and closes the page. When he opens it again, the hub hears of it.

Run: `npx playwright test -c tests/e2e/phone-path/playwright.config.ts 42-blocked-without-a-network`
