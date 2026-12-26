# Native app 61 — A deal on two real phones
covers: SPEC-30.2

Adam buys an iPhone for $500–600 and sells a notebook for $300–400; Eve sells the iPhone for $550–650 and buys the notebook for
$350–450 (J-DEAL-01, the steps of `tests/e2e/journeys/deal-journey.ts`). Both turn the chatbot on, only Adam broadcasts. Both phones end
with exactly one conversation, each other. Clears both phones' app data.

    E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
      npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/61-android-deal-match.spec.ts
