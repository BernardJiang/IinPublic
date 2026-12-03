# OPEN-109 slice 2 — Trim old history (REQ-GRAPH-47)

Repo: /Users/hongyujiang/IinPublic (branch dev.qwen). Do NOT commit.
git binary: /Library/Developer/CommandLineTools/usr/bin/git.

Spec §31.13 REQ-GRAPH-47: "From 90% of the limit (REQ-GRAPH-36), whole days are removed, oldest
first, down to 80%: their events, index entries that point only to them, and content no remaining
event or index points to. Never removed: the last 30 days; my Talks that are still active and their
latest version; anything an open conversation, a confirmed deal or an unacknowledged pair-log entry
points to; the chatbot's remembered answers (`ix/ctx`, `ix/whenever`, `ix/typed`) and the content
they point to." REQ-GRAPH-46 (landed, `0028493d`): a signed checkpoint MUST be written before
events are removed. Final gate: "a store filled past 90% trims to 80% and still verifies; nothing
kept above is lost; the indexes rebuild from what remains."

## Existing pieces (read first)

- `src/core/device-graph/chain.ts` — `writeCheckpoint`, `verifyChain` (checkpoint-scoped),
  `chainHeadSoul`, `serialized` lock.
- `src/core/device-graph/storage-budget.ts` — `createStorageBudget({ usage, limitBytes, cacheMs })`,
  `status()` → `{ usedBytes, limitBytes, level }` ('near' ≥ 0.9). NOTE the 60s usage cache: trimming
  needs fresh readings — pass `cacheMs: 0` or inject `usage` directly.
- `src/core/device-graph/index-buckets.ts` — `readIndex`, `bucketOf(when, 'day')`; the day index
  `souls.index('day')` lists every event by write day.
- Index-clearing primitives already used for deletions: `answerIndexClears` (my answers),
  `theirAnswerClears` (their answers) from `answers.ts`; the deletion branches inside
  `rebuildIndexes` (events.ts) show what an event's index footprint is per event shape
  (version / my answer / their answer / arrival / deletion).
- `src/core/device-graph/redact.ts` — enumerates the content records one event owns
  (`s/<hash>` + contexts, `rev/<hash>` records) for unreferenced-content clearing.
- `location-graph.ts` — gps/<eventId> sidecars (clear with the event).
- Pair-log souls: `${prefix}sync/out/<peer>` `{ n, hash }`, `mine.logBlock(pairTag, block)` entries
  (bodies reference event ids: offer versionId / answer eventId), `ix/ack/<peer>` (slice 4),
  `${prefix}sync/owed`.

## Implement `src/core/device-graph/trim.ts`

`trimHistory(store, souls, signer, options: { usage: () => Promise<number | undefined>; limitBytes?: number; now?: () => number; keepDays?: number }): Promise<{ checkpoint?: ChainCheckpoint; days: string[]; events: number; content: number; done: boolean }>`

1. Read usage; if not a finite number or < 0.9 × limit → `{ days: [], events: 0, content: 0, done: true }`.
2. If `ix/head` exists and no checkpoint is current at head → `writeCheckpoint` FIRST
   (REQ-GRAPH-46); keep its result for the return value.
3. Group the day index by day bucket; candidate days = older than `now - keepDays` (default 30).
4. Build KEEP sets before removing anything:
   - `keepEvents`: ids of events referenced by (a) `mine/talk/<id>` with `active !== false` — the
     talk's first event + `latest` link; (b) unacknowledged pair-log entries — for each owed peer
     (or simpler and safer: each peer in `ix/ack` ∪ `sync/owed`), my log entries with n above the
     peer's ack n (read `sync/out/<peer>` for the range; read those log-block entries, collect
     `versionId`/`eventId`/`talkId` their bodies name); (c) every event id any `ix/ctx/*`,
     `ix/whenever/*`, `ix/typed/*` node's `ev` field links; (d) events `re`/`rev`/`gave`-linked
     FROM kept events one hop deep where needed for readability (a kept version needs its rev
     content, not its previous version — one hop of EVENT references via `re` only when the target
     is a kept Talk's latest).
   - `keepContent`: every `rev`/`gave` hash referenced by any event NOT being removed (scan ALL
     events once, subtract the removal set).
5. Remove candidate days oldest-first, one day at a time, re-reading usage between days, stopping
   when usage < 0.8 × limit (set `done: true`) or no removable days remain (`done: false` when the
   80% target was not reached). For each removed event: null-clear `ev/<id>` is WRONG — events are
   trimmed, not redacted: REMOVE the event fields (null them like the gps sweep does — Gun has no
   delete; nulling all fields + removing its day-index entry is the trim), clear its
   `gps/<eventId>`, clear content it solely owned (redact.ts enumeration ∩ NOT keepContent), and
   clear its index footprint using the deletion-shaped primitives (answerIndexClears /
   theirAnswerClears for answer events; the incoming/received/incoming-at removal for arrival
   events; mine-talks bucket removal for versions of inactive Talks; deleted/ buckets for deletion
   events — follow the events.ts rebuild switch inverted; a small `clearEventFootprint` helper is
   expected). Remove the day's bucket entry from ix/day; drop the empty day bucket node.
6. After trimming, run `rebuildIndexes` (no chain option needed here) so remaining indexes are
   consistent, and return the summary.

Safety rails: NEVER touch the last `keepDays` days, `mine/talk` active Talks' first+latest events,
`cp/` and `ix/cp` nodes, `ix/head`, pair-log blocks/heads/state, `person/`, `contact/`, settings.

## Tests — `src/test/unit/device-graph-trim.test.ts` (@jest-environment node)

memoryNodeStore + createDeviceGraph with `now` injection (advance a fake clock across 40 days) +
SEA pair (as in device-graph-chain.test.ts) + a `usage` mock computing the store's approximate
size (e.g. JSON length of all nodes) against a small `limitBytes` so ~90% is reachable:
- Seed: old days (>30d) with Talk versions, answers, arrivals; recent days; an ACTIVE Talk whose
  first+latest version events are >30 days old; a chatbot-remembered answer >30d (write ctx
  via answers.answer); an unacknowledged pair-log entry naming a >30d event id (craft the
  sync/out + log block directly — see graph-sync append() shape).
- usage at ≥0.9·limit → trimHistory → a checkpoint was written BEFORE any event was removed
  (assert cp exists and every post-cp event chain-verifies), usage < 0.8·limit or done:false
  documented, >30d unreferenced events gone from both the store and the day index, and:
  the active Talk's events KEPT, the chatbot answer + its s/ content KEPT, the unacked-referenced
  event KEPT, the last-30-days KEPT, `verifyChain` ok from the checkpoint, `rebuildIndexes` clean
  and no index entry links a removed `ev/<id>` (scan the known indexes for dangling ev links).
- usage below 0.9 → no-op result.
- A second trim run with nothing more to remove is a no-op.

## Verify

- `npx jest --runTestsByPath src/test/unit/device-graph-trim.test.ts --forceExit`
- Regression: `npx jest --runTestsByPath src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-app-answers.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts src/test/unit/device-graph-incoming-list.test.ts src/test/unit/device-graph-chain.test.ts src/test/unit/device-graph-where.test.ts src/test/unit/device-graph-redact.test.ts src/test/unit/device-graph-location-budget.test.ts src/test/unit/device-graph-sync.test.ts --forceExit`
- `npx tsc --noEmit` and `npx eslint src/core/device-graph/ src/test/unit/device-graph-trim.test.ts`

Report: files changed, exact output tails, design decisions/deviations.
