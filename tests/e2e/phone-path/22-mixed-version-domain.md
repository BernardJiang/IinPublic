# Phone path 22 — v1 journal across host versions

covers: SPEC-19.13, SPEC-31.9

This opt-in test runs a built older embedded-node checkout and the current checkout against the
same temporary device data. It stages and leases a synthetic v1 intent on the old node, restarts
with the current node and completes it. It checks that the device identity stays and that the old host
advertises domain commands. There is no way back to test: Android installs no older version over a newer
one. A second case runs old and new phone hosts concurrently and verifies Talk arrival in both directions.

A third (2026-12-25) is what a release does: someone on the released version matches and chats with the new
one, updates on the same data, finds the chat complete with what was sent meanwhile, and writes on. The old app is given
10 s before it is closed: 1.0.395 itself loses its own message when closed within a second of sending it (seen in 2 of 3
restarts without any update). The current version kept it in 4 of 4 (`E2E_LEGACY_PHONE_REPO` = this checkout and
`E2E_LEGACY_SETTLE_MS=0`).

Use the previous release: what it writes must still open. Data and apps before the release that follows 1.0.490 do not
count (owner, 2026-12-29); apps before 1.0.505 are refused (`46-old-app-refused`), so the second and third case are skipped for
them and start to matter with the release after that one.

Build each checkout's embedded output first. Set `E2E_LEGACY_PHONE_REPO` to the absolute path of
the older built checkout and run this spec with the phone-path Playwright configuration. The two
web build stamps must differ. The test is skipped when the legacy checkout is not specified.
Build stamps identify Git HEAD only; record dirty state and actual artifact digests separately.

The test covers v1 journal interoperability across sequential host replacement and a concurrent
old/new Talk exchange. It does not establish compatibility for every protocol or version, prove
exactly-once remote effects, or qualify a release.
