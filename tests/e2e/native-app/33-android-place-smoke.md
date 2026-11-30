# 33 — Android release smoke: Places on two phones
covers: SPEC-3.3, SPEC-6.1

Two real phones, fresh app data, pointed at a hub this spec starts on the Mac's LAN address with
the release capacity (never the public hub — Places there are public and undeletable). Phone 1
creates a Place; phone 2 finds it and enters; each sees the other; both go home; phone 2 still
sees the empty Place and enters it again.

Opt-in (`E2E_REAL_ANDROID_PLACE_SMOKE=1`) and destructive (clears app data on the two phones named
in `NATIVE_APP_ANDROID_SERIALS`). Part of `npm run test:android:release-smoke`.

**J-PLACE-06 (2026-11-29):** while both phones are in the Place, a plain Chromium on the Mac opens
the app from the same LAN hub (the website route), finds the phone-made Place in its list and
enters it; phone 1 must show the browser user in its member list, and the browser phone 1.
`E2E_PLACE_SMOKE_WEB_VIEWER=0` leaves this step out.
