# Native app 63 — Two real phones at rest, off the cable (two phones)
covers: SPEC-5.2

A measurement for FEAT-12 (each radio adapts to the moment while the app is off the screen), not a pass or fail:

1. Bluetooth off and on on both phones, the app's data cleared, two new people on a hub of this Mac who see each other.
2. The app goes to the back, the screens go off, the battery record starts anew. At `READY` somebody pulls the cables.
3. The phones rest. A recorder between them and the hub notes when each one used the network, without contents or ids.
4. Once a phone is back on the cable, its records are saved before anything else runs on it: battery, alarms, logs, and whether the app ran
   through. Last, the app's own radio counters.

    E2E_REST_HOURS=16 NATIVE_APP_ANDROID_SERIALS=<one>,<other> caffeinate -ims \
      npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/63-android-resting-phones.spec.ts
    node scripts/read-resting-phones.mjs test-results/resting-phones/<time>

`E2E_REST_STOP_APP_MIN=90` makes one evening of it: 90 minutes after the cable came out the phones stop the app themselves, and what they use
after that they use without IinPublic. Leave them alone for another 75 minutes. The script then prints both parts side by side.

`E2E_REST_ON_CABLE_MIN=3` tries the set-up on the cable. Its numbers mean nothing: Android's limits for a phone on battery do not all apply.
Choose phones that keep the app with the screen off (not the C10, not the M10). Without either variable the test is skipped. The hub is in the
same Wi-Fi, so this says nothing about mobile data.
