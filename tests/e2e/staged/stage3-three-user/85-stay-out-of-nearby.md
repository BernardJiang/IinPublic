# 85 — Staying out of Nearby
covers: SPEC-6.3, SPEC-9.2

Jerry opens the page with `?nearby=off`, before Tom and Eve open it as usual at the same spot.

Checked: Tom and Eve find each other, and Jerry is on nobody's Nearby list and has an empty one. Jerry and Tom
then join the same private room and each receives the other's Talk there.

Why: the mobile-data tests run on www.iinpublic.com, where real people are in Nearby. On 2026-12-24 both test phones
kept matching with one of them. Phones pointed at a hub outside this network now start with
`--ez stay_out_of_nearby true`, which opens the page this way (`isLocalTestHub`, `native-app-android.ts`).
