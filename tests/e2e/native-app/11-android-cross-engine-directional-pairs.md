# 11 — Android cross-engine directional pairs
covers: SPEC-3.4, SPEC-5.5, SPEC-19.4

A physical Android phone shares one hub with Chromium, WebKit, and Firefox. The test completes
Talks on the receiving side for Chromium → Android, Android → WebKit, and Android → Firefox.

Set `NATIVE_APP_ANDROID_SERIAL` to the selected device and run
`npm run test:e2e:android-directional-pairs`. To include Android → macOS App, build the
desktop package and set `IINPUBLIC_ANDROID_SWEEP_DESKTOP=1`.
