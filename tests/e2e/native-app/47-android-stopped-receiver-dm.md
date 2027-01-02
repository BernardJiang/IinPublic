# Stopped Android receiver DM

covers: SPEC-19.4, SPEC-5.2

Two named physical Android phones match and chat, then the receiver's app and embedded node are
force-stopped. The sender writes a unique DM, the isolated hub confirms a new mailbox envelope,
and the receiver restarts with the same identity and displays the message once. This tests the
physical stopped-app path, not a powered-off phone or a long-duration background/battery gate.

Opt in with `E2E_REAL_ANDROID_JOURNEYS=1` and two comma-separated
`NATIVE_APP_ANDROID_SERIALS`. The test clears both phones' IinPublic app data before starting.
