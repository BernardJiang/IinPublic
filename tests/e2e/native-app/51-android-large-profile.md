# 51 — A large profile on real phones (measurement)

covers: SPEC-5.1, SPEC-31.9

Measures how phones behave with many stored Talks (D10): how long they take to receive them, how
often storage does not answer, and how long a cold start and a reopen take afterwards. Not part of
the release sweep: it runs only when asked.

1. Browser users offer `E2E_LARGE_PROFILE_TALKS` (default 1300) Talks to every named phone, at most
   700 each (one person's daily limit is 1,000). The phones know the senders as contacts, so the
   per-minute limit for strangers does not apply. The clock starts when each phone has one Talk
   from every sender.
2. Each phone must have every Talk, read back 40 at a time from its own node.
3. Second test: `E2E_LARGE_PROFILE_ROUNDS` (default 3) rounds of a cold start after Force stop, then
   a reopen while the node keeps running. The incoming list must end up holding every Talk (those that
   arrived while the phone was too busy to list them come back by themselves, within 4 minutes), and
   the phone's own history must have no gap. With
   `-g reopens` it runs alone on what the phones already hold, so two builds (`adb install -r`
   keeps the data) can be compared without receiving everything again.
4. Numbers go to `test-results/android-measurements/large-profile-<receive|reopen>-<time>.json`.

```bash
E2E_REAL_ANDROID_MEASURE=1 NATIVE_APP_E2E_GUN_PORT=9078 \
NATIVE_APP_ANDROID_SERIALS=<s1>,<s2> npx playwright test \
  --config tests/e2e/native-app/playwright.config.ts --workers=1 \
  tests/e2e/native-app/51-android-large-profile.spec.ts
```

The first test clears the app data of the named phones. Keep IinPublic closed on any other phone on the same
Wi-Fi during a run: phones find each other there and exchange Talks of their own.
