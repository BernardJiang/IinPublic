# TODO — Talk Statistics and Aggregation

## Product vision

IinPublic should enable efficient decentralized communication through chatbot automation. Structured Talks should provide reusable information for matching people and aggregating collective interests and answers, without requiring users to manually read every Talk or depend on a central analytics server.

## Gun.js is the statistics store (owner direction, 2026-12-05)

Build these statistics from the existing Gun.js device graph and **save their persisted state in
Gun.js**. Reuse its people, Talk, answer and event records, and its existing indexes. Where a
figure needs additional persisted derived values or indexes, keep them in the appropriate private
Gun graph namespace and make them rebuildable from graph events and content (§31, REQ-GRAPH-02
and REQ-GRAPH-53). Maintain them when an eligible record changes, is retracted or deleted, and
deduplicate replays; they must survive a normal restart and be repairable without a second source
of truth. Avoid storing a second copy of a source fact just to render a statistic.

This applies to all three initial figures and later aggregation. Do not introduce a separate
database, a parallel analytics datastore or a central statistics service. A temporary in-memory
cache or view is permissible for speed, but it is disposable and cannot be the only persisted
copy of a required statistic. Persisted per-user figures, including those derived from private
answers, stay in the user's authorized local Gun graph; do not publish them to a hub or other
people merely because they are statistics. Sharing remains governed by the existing graph and
identity rules. Existing server-provided supplementary tag counters noted in the audit below are
current behavior, not the source of truth for this new work.

## First release: three useful figures (owner priority, 2026-12-05)

Prioritize useful everyday answers over completing a general aggregation architecture. The order
below is a product hypothesis, not measured usage; check it with real users and adjust. Reuse
the existing graph and statistics views, keep the presentation simple, and implement no general
analytics framework merely as a prerequisite.

1. **Person — last interaction with me.** In Contacts show the last qualifying Talk, answer or
   message interaction with that person, such as “Answered your Talk · 2 hours ago,” and allow
   sorting by it. This is not the person's last online time; passive presence is not an interaction.
2. **Talk — people who answered and latest answer.** On a Talk I sent, show the number of distinct
   known responders and when the latest answer was received, such as “3 people answered · latest
   yesterday.” Count each responder once across duplicate deliveries and answer changes; label it as
   a local, known count, not everyone in the network. Keep the Talk's version policy explicit.
3. **Me — my most recent answers.** Show the latest current answers in time order, with the Talk,
   answer and when I answered, such as “Walking: weekends · Monday.” Keep private answers on my
   device; do not count an edit or synchronization replay as an additional current answer.

Use the event times already available where they actually represent these meanings; unknown times
remain unknown. Start with the current local data and a simple time display; advanced charts,
arbitrary date ranges, cross-Talk correlations, global rankings and a new aggregation platform are
later possibilities. These three figures are a product scope to build and validate, not a claim
that current bounded projections already meet the definitions. See OPEN-123 in `docs/TODO.md`.

## Existing implementation audit (2026-12-05)

This is a source-code audit, not a claim that every view or Android background case was tested.
Reuse these capabilities and verify their current behavior before adding another aggregation path.

- `src/core/tag-graph.ts` and `src/core/tag-stats.ts` already build a local person↔tag graph,
  rank tags by distinct people who like them, and rank people by shared liked tags and similarity.
  That is a **people who like a tag** metric, not the distinct-Talks-per-tag metric proposed below.
- `src/shared/talk-stats.ts` contains response summaries, answer distributions, day/week/month
  buckets, peer summaries, response-ranked Talks and cohort masking. `src/web/ui/local-statistics.ts`
  builds a dashboard from local exchanges and also tries to fetch supplementary broadcast-tag
  counters from server endpoints. The two data sources must not be presented as one complete,
  authoritative network-wide dataset; audit coverage and privacy before reuse.
- `src/core/device-graph/sync/graph-host.ts` provides `graph.personHistory`, `graph.talkPeople`
  and `graph.tabSnapshot`, with timestamps and bounded traversal. `graph.personHistory` reads at
  most 200 rows per request and at most 12 index buckets; the tab snapshot bounds person history
  to 50 entries. `graph.talkPeople` uses a sent-version index for some recipient relationships,
  so its `lastWhen` is not necessarily the time a person actually received or answered the Talk.
- `graph.answerHistory` and `src/web/ui/graph-answer-history.ts` provide the user's latest answer
  records. Verify the underlying event history and pagination before claiming a complete timeline
  of every earlier answer or edit. The Talks list already sorts parts of its views by interaction
  or incoming time; audit existing Contacts and Me controls before adding duplicate controls.
- Existing tests include `core-tag-stats.test.ts`, `tag-graph.test.ts`, `talk-stats.test.ts`,
  `local-statistics.test.ts`, `graph-answer-history.test.ts`, and the statistics dashboard and
  survey characterization tests. Actual background, large-history and cross-device coverage for
  the proposed views is still to be assessed.

## People, Talks, answers and time (owner request, 2026-12-05)

The owner wants statistics on **a person**, **a Talk**, and **my own answers**, with time as a
dimension—for example the most recent person, Talk or answer. The defaults below are proposed
interpretations for product review, not an assertion that they are already implemented. Each view
must let the user see what was counted, which time field was used and the locally visible scope.

| View | Useful questions / proposed measures | Proposed meaning of “most recent” |
|---|---|---|
| Person | Who have I interacted with most recently? How many distinct Talks and answers did we exchange? Which interests do we share? | Latest **qualifying interaction with me** observed on this device; offer an explicit alternative for latest encounter. Do not label an observed interaction as the person's last online time. |
| Talk | Which of my or received Talks has the most responses, distinct responders, matches or recent activity? Which answers were chosen? | Separate sorts for last received, authored/edited and answered activity; label the selected event and distinguish a Talk from a revision. |
| My answers | What did I answer recently, manually or automatically? Which questions have I answered and later changed? | Latest answer event or latest current answer, selectable and explicitly labeled. An older revision/history event is not a separate current answer. |
| Time | What changed in a period? Compare counts or answer distributions across days/weeks/months. | Filter by an explicitly chosen event time and window; show timezone, scope and freshness. |

**First useful journey:** On Contacts, sort by **Most recent interaction** and open a person's
history; on Talks, sort by **Recently received** or **Recently answered** and open its response
breakdown; on Me, sort **My answers** by answer time and open the associated Talk. A compact
date-range control can offer all time, last 24 hours, 7 days, 30 days and custom dates. These are
design proposals; retain existing defaults until the owner approves any UI change. A Talk/person
with no valid qualifying timestamp appears as “Time unknown,” not as just now or 1970.

**Example:** Alice received Talk A on Monday, answered it on Tuesday and exchanged a message with
Bob on Wednesday. At the end of Wednesday, Bob is most recent by *interaction*, Talk A is most
recent by *my answer* on Tuesday, and the answer is shown under Tuesday—not Wednesday's message
time. If she edits that answer Thursday, current-answer view shows the Thursday choice once;
history view may show both answer events if they are retained and available. A replay of Tuesday's
event does not create a new answer or make the interaction recent again.

### Time, counting and privacy contracts to resolve

- **Event time vs observed time:** Keep a peer-authored event's claimed time separate from the
  device's local receipt/apply time. A signed timestamp proves who signed it, not that their clock
  was correct. Use locally observed time for “recently received/encountered” and the answer's own
  event time for “my answer”; label peer-authored times and handle missing, invalid or implausibly
  future clocks without making them artificially newest. Do not silently rewrite the source event.
  [Google Cloud's event-time discussion](https://docs.cloud.google.com/dataflow/docs/concepts/streaming-pipelines)
  explains late arrivals; no cloud service is required by this design.
- **Windows:** Store instants in UTC; use the user's chosen local timezone for calendar-day/week/
  month display, with half-open `[start, end)` boundaries and a stated week start. “Last 24 hours”
  is a rolling duration, not the same as “today.” Calculate daylight-saving transitions and local
  midnight correctly. Define whether a custom end date is inclusive in the UI and convert it to an
  exclusive boundary internally. Late events update their proper window without counting replay
  as new activity. With P2P/offline peers, show “based on data on this device as of …”; do not
  invent a global completeness watermark or imply other peers have synchronized.
- **Counting units:** A person is a permitted app identity; a Talk is its stable graph Talk ID;
  edits are versions of that Talk (§31). Report distinct respondents separately from response or
  answer events, and count duplicate delivery once. A current-state metric uses the latest valid
  answer per responder/Talk/version under an explicitly chosen revision policy; an activity metric
  counts qualifying events, including edits only when labeled. A Talk shared by multiple people is
  not necessarily multiple Talk identities. Linked-device/person deduplication remains subject to
  the existing identity decision; never infer one human from stage name or network route.
- **Question compatibility:** Compute answer distributions only over compatible question and
  choice schemas and a stated Talk version/context. State whether the denominator is people who
  reached the question, answered it, or all eligible respondents; show unknown/unavailable where
  that denominator cannot be established. Route branches that were not reached are not necessarily
  skipped answers. Multi-select percentages can total more than 100%.
- **Privacy and scope:** Apply authorization, blocks, deletion and visibility before counting.
  The owner may inspect their own private answer history locally; private answers must not leak
  through shared statistics, peer summaries, server counters or exports. Use only data actually
  available and authorized on the device, exclude synthetic demo identities, and label incomplete
  history or a bounded result. Evaluate small-cohort and differencing risks for any shared/exported
  aggregate; an existing threshold is not by itself proof of anonymity. See the [NIST definition
  of aggregation risk](https://csrc.nist.gov/glossary/term/data_aggregation).
- **Ordering and performance:** Sort by the chosen time descending with stable ID tie-breakers and
  cursor pagination; define a separate policy for unknown timestamps. Do not treat a bounded UI
  snapshot as a whole-history total. Prefer exact counts and rebuildable local indexes first;
  consider approximate counting only after measured scale requires it and label any approximation
  and its error. [Apache DataSketches](https://datasketches.apache.org/docs/Architecture/KeyFeatures.html)
  describes that tradeoff; this does not select it as a dependency. Handle delete, retract, edit,
  late arrival, changed authorization and retention/trim by revising derived views rather than
  treating a cached count as authoritative.

### Decisions and implementation checks

- [ ] Confirm whether “most recent person” defaults to last meaningful interaction or encounter,
  and whether messages, Talk sends, answers, passive presence and blocked/deleted contacts count.
- [ ] Decide which Talk events determine default recency, and whether “my answers” opens latest
  current answers, the full retained event history, or both. Make counts and tie behavior explicit.
- [ ] Verify actual timestamp availability and graph index coverage for each view, including the
  12-bucket / 50-row / 200-row bounds above. Define a safe paginated or rebuildable data source
  where existing projections cannot answer a query completely; label older or trimmed data.
- [ ] Prototype one person, one Talk and one own-answer view using existing graph indexes and
  local derivations; avoid a parallel central data collector. Scope shared/exported aggregates and
  server-derived broadcast counters separately from the owner's local view.
- [ ] Add synthetic, receiver- and sender-checked tests for duplicate deliveries, changed answers,
  revisions, clock skew, unknown times, timezones/DST, window boundaries, late arrivals, deletion,
  filters, private answers, small groups, blocked contacts, more than one index page, retained
  history limits and two devices with different authorized datasets.

## Later candidate: Most Popular Tags

- [ ] Decide whether a distinct-Talks-per-tag ranking is useful alongside the existing distinct
  people-who-like-a-tag ranking; do not replace one metric with the other under the same label.
- [ ] Reuse existing tag normalization and visibility rules.
- [ ] Count distinct Talk IDs per tag; optionally display distinct participating identities separately when available and permitted. Do not count repeated synchronization events or duplicate tags within one Talk.
- [ ] Allow filtering by available chatroom, geographic scope and time window; start with the current locally available scope.
- [ ] Display tag, Talk count and scope; clicking a tag opens the corresponding filtered Talks.
- [ ] Update counts incrementally as Talks arrive, change or are deleted. Handle reconnects and out-of-order updates.
- [ ] Label results as based on locally available/authorized data, not global network statistics. Avoid exposing private Talks or sensitive small-group aggregates.

## Second milestone: Reusable aggregation

- [ ] Audit and reuse existing similar-person matching (including existing tag similarity logic, if present).
- [ ] Design a shared client-side aggregation interface for eligible Talks and structured Q&A.
- [ ] Support frequency distributions, answer counts and percentages, common interests, and popular questions across compatible Talks. Do not combine incompatible questions or answer schemas; define denominators and distinguish respondents from responses.
- [ ] Explore using aggregate results to guide chatbot automation, e.g. discover common questions or relevant people without automatically overriding user-defined answers or preferences.
- [ ] Keep calculations deterministic and independent of AI services. Do not introduce a mandatory central collector or relay for Talk data.

## E2E-first acceptance tests

- [ ] Create three Talks with tags [hiking, cycling], [hiking, diving], [hiking, cycling]. Verify hiking=3, cycling=2, diving=1.
- [ ] Verify repeated tags and duplicate P2P delivery do not inflate counts.
- [ ] Verify edits, deletions, reconnects and late arrivals update results correctly.
- [ ] Verify scope filters and tag-click navigation.
- [ ] Verify unauthorized content is excluded, the owner's private data stays local, shared
  results exclude private data, and incomplete data is labeled.
- [ ] Verify peers with identical eligible Talk datasets converge on identical rankings; peers with different datasets need not agree.
- [ ] Verify existing matching and chatbot behavior remains unchanged.

## Scope

The additional person, Talk, answer and time views are research and deferred product work; they
are not claimed to be implemented. Existing tag ranking and statistics are described in the audit
above. Validate one useful end-to-end slice before building a large analytics platform.
