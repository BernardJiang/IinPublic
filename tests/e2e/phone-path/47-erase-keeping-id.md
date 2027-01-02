# 47 — Erase my data, keep my ID, with the data in the phone's node

covers: SPEC-31.10, SPEC-19.14

The same as `staged/stage2/105`, between two people whose data is in a phone's node: Alice's node empties
its store on the disk and keeps only where its logs with the others stood. Without that Bob's phone would
refuse everything she sends afterwards, and send her all she erased.

The steps are `tests/e2e/journeys/erase-keeping-id-journey.ts`.
