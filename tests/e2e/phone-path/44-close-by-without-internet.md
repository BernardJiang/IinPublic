# Close by without internet (J-NEARBY-12, NEAR-1)

covers: SPEC-29.5, SPEC-29.9

Two phones on one Wi-Fi, no internet. Alice's card says San Francisco. Bob's tablet has no GPS chip and still says Chicago. Each is on the
other's Nearby list, Alice's Talk reaches Bob, and his reaches her. Bob carries the Traveler mark ✈ for having no GPS, Alice does not; nothing
on the screen says how they were found. Then Bob turns on "Quiet
now" with "Hide me": his phone answers no visit from the phones around it any more.

The spec plays the Android service of both phones (`fake-android-radio.ts`): it reports their radios to their nodes and tells each phone what
the other one announces on the Wi-Fi. The phones then call each other at this computer's private address, so the spec needs one (it is skipped
without any).

Run: `npx playwright test -c tests/e2e/phone-path/playwright.config.ts 44-close-by-without-internet`
