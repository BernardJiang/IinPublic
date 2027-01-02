# Hidden from the first moment of a start (J-NEARBY-11, BUG-19)

covers: SPEC-5.3, SPEC-6.1

Alice turns on "Quiet now" with "Hide me". Bob opens the app after that. Then Alice's app is stopped and started again, twice. Bob's page
notes everyone who appears in his Nearby list, however briefly: Alice never does. Her own page never has a Nearby point while it
starts. When she turns quiet off, Bob sees her.

Bob comes second because somebody who already had Alice's card keeps it for some minutes after she hides (that is the design).

Once with Alice on a phone whose node is killed too, once in a browser.

Run: `npx playwright test -c tests/e2e/phone-path/playwright.config.ts 43-hidden-from-the-start`
