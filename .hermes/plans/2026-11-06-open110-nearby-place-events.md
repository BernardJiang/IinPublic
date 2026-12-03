# OPEN-110 slice 2 — Nearby encounters and Place visits as events (REQ-GRAPH-49, nearby half)

Repo: /Users/hongyujiang/IinPublic (branch dev.qwen). Do NOT commit.
git binary: /Library/Developer/CommandLineTools/usr/bin/git.

Spec: a Nearby encounter and a Place visit become events (`with` / `place`, `where`) —
§31.13 REQ-GRAPH-49. §31.5 table event shapes; §31.7: `place/<id>` state node
`{ name, anchor: →cell/<region>, … }`, `where` on the event is the BLURRED cell link, the exact
point goes to the private `gps/<eventId>` sidecar (already implemented: slice 3 of OPEN-108,
`location-graph.ts` `stampEventWhere`/`maybeStampWhere`/`Locator`, wired for talks/answers via
`DeviceGraphOptions.locate`); `ix/cell/<region>/ev/<eventId>` index (§31.8, Chatrooms/map);
`outing/<id>` state node for outings (§31.7). Scope: graph-core write/read path + tests, same mold
as the committed messages slice (`0f4fe730`). Wiring the live Nearby/Places flows to call this is
a LATER slice (like the DM-view migration).

## Event shapes (§31.5 conventions, REQ-GRAPH-20 no-kind)

- Nearby encounter: `{ with: →person/<userId>, where: →cell/<region>, when, … }` — chained via
  `chainAndPut` (no `by` → mine, like arrivals). Optional `re` (the Talk event that brought us
  together) when the encounter came from a Talk.
- Place visit: `{ place: →place/<id>, where: →cell/<region>, when, … }` — chained. Optional
  `outing: →outing/<id>` for an outing sample per the §31.5 table.
- Both use the existing `maybeStampWhere` locator path so the exact point lands in `gps/<eventId>`
  and only the blurred cell link sits on the event.

## Existing pieces (read first)

- `src/core/device-graph/location-graph.ts` — `GpsPoint`, `stampEventWhere`, `maybeStampWhere`,
  `Locator`; `publicLocationRegion` snapping lives wherever the where-slice used it (check imports).
- `src/core/device-graph/device-graph.ts` — module assembly (`createDeviceGraph`), where
  `setLocator`/`locate` already flow.
- `src/core/device-graph/events.ts` — `putEvent`, `rebuildIndexes` switch to extend for the new
  shapes (`ix/cell/<region>/ev` for ANY event carrying `where`; a visits index if useful —
  check what the map/chatroom screens read, keep minimal per §31.8).
- `src/core/device-graph/talk-structure.ts` — `souls.mine('place/<id>')` style state nodes.
- `src/core/device-graph/sync/graph-host.ts` + `src/core/protocol.ts` — host request pattern.
- Tests: `src/test/unit/device-graph-where.test.ts` (memory store + locator) is the model.

## Implement

1. **`nearby-events.ts`** (new, small): `recordEncounter(graph parts, { personUserId, re? })` and
   `recordVisit({ placeId, name?, outingId? })`:
   - Build the event, stamp where via the graph's locator when available (same
     `maybeStampWhere(event, store, souls, locate, { gps: true })` flow as talk-events),
     `chainAndPut`, update the indexes.
   - `place/<id>` state node: create once (`{ name?, anchor: →cell/<region>, firstSeen: when }`),
     never overwrite an existing one; `anchor` from the current snapped cell.
   - `outing/<id>`: create once `{ startedAt }` when referenced and missing; `endedAt` left to the
     outing feature later.
   - Idempotence: an encounter with the same person inside a short window (say 15 min) writes ONE
     event — keep a small recent-encounter marker (`mine/enc/<person>` = last event link+when) and
     return the existing event id when within the window; same for a visit to the same place
     (`mine/visit/<placeId>`). Document the window constant.
2. **Indexes** — extend the `rebuildIndexes` switch: any event with a `where` link gets
   `ix/cell/<region>/ev` bucketed per the established index style (check whether §31.8 expects a
   plain map or day buckets — match the nearest existing pattern; `ix/cell` is listed without a
   bucket note, so a plain map per region is acceptable but consider node size: pick the
   established 16-way keyed-bucket ONLY if the code already has that helper handy — do NOT invent
   new machinery). Encounters also feed nothing else this slice.
3. **Host surface** — `graph.recordEncounter { personUserId, re? }` and
   `graph.recordVisit { placeId, name?, outingId? }` requests (graph-host.ts + protocol.ts),
   returning `{ eventId }`.
4. **Tests** — new `src/test/unit/device-graph-nearby.test.ts` (memory store, device-graph with
   `locate` injection, SEA pair, as in device-graph-where.test.ts):
   - encounter: chained event with `with` + blurred-cell `where` link, exact point in gps sidecar,
     not on the event;
   - visit: `place` link, place/<id> state node created once (second visit doesn't overwrite),
     anchor set;
   - idempotence: two encounters with the same person inside the window → one event (same id
     returned); after the window → a second event;
   - `ix/cell/<region>/ev` lists both events; `rebuildIndexes` restores the index after it is
     wiped;
   - chain verifies (`verifyChain` ok) after several records; trim smoke (a where-carrying event
     trims cleanly — light assertion, reuse the trim test's style);
   - host requests work.

## Verify

- `npx jest --runTestsByPath src/test/unit/device-graph-nearby.test.ts --forceExit`
- Regression: `npx jest --runTestsByPath src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts src/test/unit/device-graph-incoming-list.test.ts src/test/unit/device-graph-chain.test.ts src/test/unit/device-graph-where.test.ts src/test/unit/device-graph-trim.test.ts src/test/unit/device-graph-messages.test.ts src/test/unit/device-graph-location-budget.test.ts --forceExit`
- `npx tsc --noEmit` and `npx eslint src/core/device-graph/ src/core/protocol.ts src/test/unit/device-graph-nearby.test.ts`

Report: files changed, exact output tails, design decisions/deviations.
