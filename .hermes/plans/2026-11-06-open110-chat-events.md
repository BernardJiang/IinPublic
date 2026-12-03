# OPEN-110 slice 1 — Chat messages as chain events over the pair log (REQ-GRAPH-49, message half)

Repo: /Users/hongyujiang/IinPublic (branch dev.qwen). Do NOT commit.
git binary: /Library/Developer/CommandLineTools/usr/bin/git.

Spec: a chat message is an event `by, with, conv, text, re?` (§31.5 table), encrypted when it
leaves the device; `conv/<id>` = `{ with: →person/<userId>, talk?, startedAt, status }` state node,
conversation id stays the existing id (§31.6); `text` is never hashed into a content key
(REQ-GRAPH-27); order across devices by links first (`conv` + `re`), then `when` (REQ-GRAPH-24);
an event has no `kind` (REQ-GRAPH-20). OPEN-110's DM-view migration and old message-store
retirement are LATER slices — this slice lands the graph-core write/read path + tests only.

## Existing pieces (read first)

- `src/core/device-graph/sync/graph-sync.ts` — pair log; body union `GraphBody` (`offer`, `answer`,
  `deleted`, `deletedAnswer`, `declined`); `sendAnswer` is the model for a new sender;
  `apply()` handles bodies (line ~300); unknown bodies warn and are ignored (wire-compat for old
  peers — fine). Pair-log entries are already SEA-encrypted + signed + acked (slices 1/4).
- `src/core/device-graph/talk-events.ts` — how the sender writes its own chained event
  (`writeVersion` via `chainAndPut`), `theirEventId`, state nodes (`souls.mine('talk/<id>')`).
- `src/core/device-graph/events.ts` — `putEvent`, `rebuildIndexes` (the switch to extend for the
  message index), `readIndex` patterns.
- `src/core/device-graph/device-graph.ts`, `talk-structure.ts` (`souls.mine`, `souls.index`),
  `chain.ts` (`chainAndPut`), `sync/graph-host.ts` (request handlers + protocol types),
  `src/core/protocol.ts`.
- Tests: `src/test/unit/device-graph-ack.test.ts` two-device harness (real Gun + direct links);
  `device-graph-log-trim.test.ts` builds on it.

## Implement

1. **Body type** — extend `GraphBody` with `message?: { conv: string; text: string; re?: string }`
   (`re` = the sender's last seen message event id, optional, REQ-GRAPH-24 ordering hint).
2. **Sender** — `sendMessage(peerUserId, conv, text, re?)` on the sync API (mirror `sendAnswer`):
   - Validate the link exists (same pattern as sendAnswer's lookup).
   - Write MY chained event FIRST via `chainAndPut`: `{ by: link(me), with: link(person(peer)),
     conv, text, ...(re ? { re } : {}), when: now() }` — the event's `conv` is the conversation id
     (a plain string field, NOT a link; REQ-GRAPH-20 conventions, `conv` field stays the existing
     conversation id per §31.6 — check whether §31.5 wants `conv: →conv/<id>` as a link; the table
     says `conv` and §31.5 header says `conv: →conv/<id> optional` — so make it a LINK to the
     `conv/<id>` state node, mirroring how `talk` is handled in talk-events).
   - Ensure the `conv/<id>` state node: `souls.mine('conv/<id>')` — create once with
     `{ with: link(person(peer)), startedAt: when }`; never overwrite an existing one.
   - Append the log entry `{ message: { conv, text, re? } }` (encrypted+signed by append).
   - Update conversation indexes (see 4).
   - Return `{ eventId }` (or per the sendAnswer return pattern).
3. **Receiver** — `apply()` `message` branch: write the receiver's OWN private event (never
   shared, like arrivals): `{ with: link(person(sender)), conv: link(convNode), text, re: link to
   the sender's event id if provided (the body may carry the sender's eventId — decide: include
   `eventId` in the message body so the receiver's `re` can point at it), when: receiverNow }` via
   `chainAndPut` (receiver's chain: arrivals ARE chained per the slice-1 `by`-guard rule — no `by`
   field, so it is treated as mine; confirm that's the established behavior). Update indexes.
   Handle duplicates (same message arriving twice → REQ-GRAPH-22-style: one event; dedupe by
   sender eventId if carried in the body — keep an applied-marker per conv, e.g. on the conv node
   or an index entry; follow how `deleted`/repeat arrivals dedupe).
4. **Indexes + rebuild** — extend the `rebuildIndexes` switch (events.ts) for both event shapes
   (my sent message: has `by` + `conv` + `text`; received message: no `by`, has `with` + `conv` +
   `text`): maintain `ix/conv/<convId>/<dayBucket>` → ev links (same bucket mechanics as
   `mine-talks`/`received`), and a conversations listing `ix/convs` (convId → true / last-when) —
   keep it minimal and consistent with the existing index style. Dedupe rule on rebuild: the same
   sender-eventId arriving twice writes ONE event (check the marker before writing).
5. **Host surface** — `graph.sendMessage { peerUserId, conv, text, re? }` request in
   graph-host.ts + protocol.ts types (mirror the existing `graph.*` request patterns).
6. **Tests** — new `src/test/unit/device-graph-messages.test.ts` on the ack-test two-device
   harness:
   - send → my chained event exists with correct fields; conv state node created once;
   - receiver applies: its own private event (correct fields, receiver clock), `re` linkage,
     conv node on its side;
   - ordering: two messages with `re` chains read in order from `ix/conv/<id>`;
   - duplicate delivery (re-apply same body) writes one event;
   - signed ack flows for the message entry (the receiver's ack covers it — reuse the ack surface);
   - rebuildIndexes rebuilds `ix/conv` from events after the index is wiped;
   - trimming interplay smoke: a message event is trimmed like any other by trimHistory (a light
     assertion is enough — trim.ts already handles generic events; assert no crash + chain ok).
   - `graph.sendMessage` host request works.

## Verify

- `npx jest --runTestsByPath src/test/unit/device-graph-messages.test.ts --forceExit`
- Regression: `npx jest --runTestsByPath src/test/unit/device-graph-ack.test.ts src/test/unit/device-graph-sync.test.ts src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-app-answers.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts src/test/unit/device-graph-incoming-list.test.ts src/test/unit/device-graph-chain.test.ts src/test/unit/device-graph-trim.test.ts src/test/unit/device-graph-log-trim.test.ts --forceExit`
- `npx tsc --noEmit` and `npx eslint src/core/device-graph/ src/core/protocol.ts src/test/unit/device-graph-messages.test.ts`

Report: files changed, exact output tails, design decisions/deviations.
