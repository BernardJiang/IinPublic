# stage1/72 — Erase this device

covers: SPEC-19.14  <!-- auto-seeded; refine by hand -->

Covers TODO item **J** (redesign §11, catalog T11).

The single-tab case requires the exact word `ERASE`. Cancel preserves the identity,
a localStorage marker and a private graph record. On confirmation the test waits for
the main frame to navigate and the app to boot, then checks that the identity changed
and both markers are gone. No test helper deletes IndexedDB on reload.

The two-tab case opens the same identity twice. The first erase attempt must ask the
user to close the other tab and leave the identity intact. After that tab closes,
the user can type `ERASE` again and complete the operation.
