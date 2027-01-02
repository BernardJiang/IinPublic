# Phone path 33 — Talks made just before a kill (D10)

covers: SPEC-5.2, SPEC-31.9

Alice makes ten Talks at once; 1 s later her phone node is killed outright. Started again on the same
data, all ten are still hers, and each reaches Bob once. `native-app/45` does the same on real phones.

`PHONE_PATH_KILL_AFTER_MS` changes the delay; `IINPUBLIC_RADISK_JOURNAL=0` runs without the write journal
(`src/node-app/radisk-write-journal.ts`).
