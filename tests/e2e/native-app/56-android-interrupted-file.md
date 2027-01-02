# 56 — A file cut off while it arrives (two real phones)
covers: SPEC-10.4, SPEC-25.4 (REQ-MOBILE-BG-02, REQ-MOBILE-BG-06)

The real-phone run of `phone-path/32`. Alice and Bob match and chat, then Bob closes his app (BACK up to
Android 11, swiped away from recents on newer versions). Alice sends a 12 MB file in the chat. As soon
as Bob's node knows of the file, his app's process is crashed. Android starts the service again with
no window. The test checks that nothing of the file was held at that point, that the node still knows
which file it was getting, and that it then ends up with all 12 MB while the app stays closed. It
follows the file in the node's own log: the key for asking the node changes when its process does.

Opt in with `E2E_REAL_ANDROID_JOURNEYS=1` and two `NATIVE_APP_ANDROID_SERIALS` (Alice, Bob). Clears both
phones' app data.
