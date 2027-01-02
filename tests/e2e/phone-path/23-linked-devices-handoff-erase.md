# Phone path 23 — two phones of one person: link, hand over, unlink, erase (J-LINK-01, J-ERASE-01)
covers: SPEC-11.2, SPEC-11.3, SPEC-31.3

A is on phone A; B is on a phone node this spec starts on a data folder that survives a stop
(`$TMPDIR/iinpublic-e2e-phone/link-<port>`, wiped at the start).

1. **Link.** A shows a one-time code, B enters it, A approves B's signed request; both rows say
   "Linked" (B checks both signatures itself).
2. **Hand over before erase.** A opens Erase → "Save to ⟨device⟩ first". The archive is built,
   encrypted to B and sent; Done stays disabled. B finds the archive, imports it, and has A's
   marker Talk. Only then does A's Done enable, and Erase unlocks after typing ERASE (§11.3). A
   cancels: A keeps its data.
3. **Unlink while away.** B's app closes and its node stops. A unlinks B ("Removed"). B's node and
   app start again on the same data, and B's row turns "Removed" from A's signed revocation.
4. **Erase the retired device.** B erases ("No linked device is online"); the next start has a new
   identity. The server no longer shows the old person's public answers (BUG-65).

Journey body: `journeys/device-link-journey.ts`. Web route: `stage2/73-identity-link-mutual`,
`stage2/74-device-handoff-transfer`, `stage2/72-sync-before-erase`.
