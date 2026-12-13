# 32 — Android protocol-manifest upgrade
covers: SPEC-5.3, SPEC-19.13

Two physical phones run deliberately different protocol histories. The older phone blocks ordinary
Talk exchange until it verifies the signed manifest suffix, persists the accepted checkpoint and
archive, exchanges in both directions, and retains the upgrade after restart.

The fixture selects its history in both the WebView and the embedded Node bundle. The
test reads Node's checkpoint and pauses acceptance on its peer host through the
authenticated debug-only device API. A shared test room keeps the manifest check independent
of Nearby discovery and its reconnect timing.

Run `npm run test:e2e:android-protocol-manifest` with the two devices selected in
`NATIVE_APP_ANDROID_SERIALS`. This runner builds both fixtures and restores the current APK.
