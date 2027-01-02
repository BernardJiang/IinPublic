# 52 — An update keeps the data and talks to people who have not updated

covers: SPEC-5.2, SPEC-8.2

What a Google Play user goes through. Three real phones start on an older release: Uma, Olga and Bea.

1. On the old release Uma blocks Bea; Uma and Olga match on a Talk and exchange messages.
2. Uma updates in place (`adb install -r`). Her identity, name, Talks, answers, people, messages and the
   block must all be there, and no message twice.
3. Uma (new) and Olga (old) exchange a Talk and a message in each direction. Bea still cannot reach Uma.
4. Olga updates too: her data is kept and both still talk.

Not part of the release sweep: it needs a debug build of the old release, made in a worktree of its tag
with its own `npm ci` (Gun is patched differently in each release) and a copy of `android/app/libnode`.

```bash
E2E_REAL_ANDROID_UPDATE=1 E2E_UPDATE_OLD_APK=<old debug apk> NATIVE_APP_E2E_GUN_PORT=9078 \
NATIVE_APP_ANDROID_SERIALS=<uma>,<olga>,<bea> npx playwright test \
  --config tests/e2e/native-app/playwright.config.ts --workers=1 \
  tests/e2e/native-app/52-android-update-keeps-data.spec.ts
```

It removes the app from the three phones first: designated test phones only.
