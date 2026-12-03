# OPEN-108 slice 5 — Redaction (erase a deleted record's content, keep its event and hash)

Repo: /Users/hongyujiang/IinPublic (branch dev.qwen, TypeScript, jest). Do NOT commit.
git binary: /Library/Developer/CommandLineTools/usr/bin/git.

Spec §31.13: "A change or deletion is a new event; no signed event is rewritten. A deleted record's
content may be erased on request (redaction: its content node is cleared, the event and its hash
stay), so the chain still verifies."

## Context

- Events (`ev/<id>`) are chained + signed (slice 1, `src/core/device-graph/chain.ts`): the event
  node itself must NEVER be touched by redaction, or `verifyChain` breaks.
- Content records an event points to: `rev/<hash>` (a Talk version's structure — see
  `writeTalkStructure`/`structureRecords`/`readTalkStructure` in
  `src/core/device-graph/talk-structure.ts`) and `s/<hash>` + `s/<hash>/<context>` (an answer set —
  see `souls.answerSet`/`souls.answerSetEntry` in talk-structure.ts and how answers.ts writes them).
- `q/<key>` and `a/<hash>` text records are content-addressed and SHARED across Talks — do NOT
  clear them (a redacted Talk must not damage another Talk's structure). Clear only the records
  the redacted record uniquely owns: the `rev/<hash>` structure record(s) for a version, the
  `s/<hash>` root + its `s/<hash>/<context>` entries for an answer.
- `gps/<eventId>` exact-location sidecars are already deletable (location-graph sweep); redaction
  of an event SHOULD also clear its `gps/<eventId>` point (that is the privacy point of the
  feature) — erase the fields, same as the sweep does.
- "Cleared" = overwrite the node's fields with nulls (Gun merge semantics — see how
  location-graph.ts sweep() nulls gps fields), not removing the soul.

## Implement

1. `src/core/device-graph/events.ts` (or a small new `redact.ts` — your call, match codebase
   style): export `redactEvent(store, souls, eventId, options?: { gps?: boolean }): Promise<{ cleared: string[] }>`:
   - Load the event; if missing → `{ cleared: [] }`.
   - If `linkSoul(event.gave)`: clear `s/<hash>` and every `s/<hash>/<context>` entry (list the
     context entries the same way answers.ts writes/reads them — check how answerSet reads them).
   - If `linkSoul(event.rev)`: clear the `rev/<hash>` record(s) that `writeTalkStructure` wrote for
     it (read `structureRecords`/`writeTalkStructure` to enumerate exactly which souls one
     structure write owns — clear ONLY those whose soul starts with the rev/ prefix for this hash,
     never shared q//a/ records).
   - Clear `gps/<eventId>` fields (unless options.gps === false).
   - Idempotent: a second run clears nothing (`cleared: []`).
   - Never writes to `ev/<id>` itself.
2. Surface it on the device core: `src/core/core-handler.ts` — add a CoreRequest
   `deviceGraph.redact { eventId }` handled where `deviceGraph.status` etc. are dispatched
   (protocol.ts types the request union — add it there too), calling `redactEvent` with
   `graphSouls(graph.prefix)` and returning `{ cleared: string[] }`.
3. Tests — `src/test/unit/device-graph-redact.test.ts` (@jest-environment node, memoryNodeStore +
   createDeviceGraph + SEA pair as in device-graph-chain.test.ts):
   - Redact my answer event: the `s/<hash>` root + context entries are null-cleared; the event
     node is byte-identical (compare before/after); `verifyChain` still ok; `gps/<eventId>`
     cleared when a locator had stamped it (install one — see device-graph-where.test.ts).
   - Redact my Talk version event: the `rev/<hash>` records are cleared; the event intact; a
     SECOND Talk sharing some of the same question/answer texts still reads fine (its structure
     and the shared q//a/ records survive).
   - Redact after deletion (talks.remove + redact the version): chain still verifies; the Talk no
     longer reads (`graph.talks.read(talkId)` → undefined).
   - Idempotent second redact returns `cleared: []`.
   - `rebuildIndexes` on the redacted store does not crash (degraded reads are tolerated).
   - Core request: `handle({ name: 'deviceGraph.redact', eventId })` returns `{ cleared: [...] }`
     (see how existing deviceGraph.* requests are tested, e.g. device-graph-host.test.ts or
     core-level tests; pick the closest practical seam).

## Verify

- `npx jest --runTestsByPath src/test/unit/device-graph-redact.test.ts` (all pass)
- Regression: `npx jest --runTestsByPath src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-app-answers.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts src/test/unit/device-graph-incoming-list.test.ts src/test/unit/device-graph-chain.test.ts src/test/unit/device-graph-where.test.ts src/test/unit/device-graph-location-budget.test.ts` (use --forceExit if jest hangs on open handles)
- `npx tsc --noEmit` and `npx eslint src/core/device-graph/ src/core/core-handler.ts src/core/protocol.ts src/test/unit/device-graph-redact.test.ts`

Report: files changed, exact output tails, design decisions/deviations.
