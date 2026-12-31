# 30 — Four-phone Nearby convergence
covers: SPEC-3.4, SPEC-5.2, SPEC-19.8

Four physical Android phones at the same confirmed location converge on one opaque Nearby room,
exchange Talks around a ring, and deliver to a phone that is backgrounded and then foregrounded.
The ordinary run keeps the LAN hub reachable and does not claim offline Wi-Fi Direct coverage.

Run with `E2E_REAL_ANDROID_FOUR_PHONE_NEARBY=1` and four configured phones.

**Bluetooth (BUG-51).** From Android 8 on, not one signal of another device may reach the app: the phone's Bluetooth chip passes on ours alone.
In the offline run every phone must have heard the others that way. The run prints both counts for each phone.

**The open line (FEAT-12).** In the online run the hub holds one open request of each phone.

The Android sweep selects the three-phone offline run from reserved devices that advertise Wi-Fi
Direct and run Android 10 or later. The offline group uses app-selected credentials. For a direct
offline run, set `E2E_NEARBY_OFFLINE_WIFI_DIRECT=1` and select three compatible phones with
`NATIVE_APP_ANDROID_SERIALS`. The sweep reports the gate as unscheduled if fewer than three meet
these requirements.
