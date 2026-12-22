# Phone path 22 — v1 journal across host versions

This opt-in test runs a built older embedded-node checkout and the current checkout against the
same temporary device data. It stages and leases a synthetic v1 intent on the old node, restarts
with the current node and completes it, then stages another on the current node and completes it
after downgrading. It checks the device identity on both transitions and that the old host
advertises domain commands. A second case runs old and new phone hosts concurrently and verifies
Talk arrival in both directions.

The oldest supported build is 1.0.381, the first official release (tag `v1.0.381`). Failures against
an earlier build are not bugs.

Build each checkout's embedded output first. Set `E2E_LEGACY_PHONE_REPO` to the absolute path of
the older built checkout and run this spec with the phone-path Playwright configuration. The two
web build stamps must differ. The test is skipped when the legacy checkout is not specified.
Build stamps identify Git HEAD only; record dirty state and actual artifact digests separately.

The test covers v1 journal interoperability across sequential host replacement and a concurrent
old/new Talk exchange. It does not establish compatibility for every protocol or version, prove
exactly-once remote effects, or qualify a release.
