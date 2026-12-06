# TODO — Talk Statistics and Aggregation

## Product vision

IinPublic should enable efficient decentralized communication through chatbot automation. Structured Talks should provide reusable information for matching people and aggregating collective interests and answers, without requiring users to manually read every Talk or depend on a central analytics server.

## Status and prerequisite audit

The public README documents tag categorization, automated conversations and survey analysis. Earlier design documents describe locally derived tags and summaries. Similar-person matching has previously been discussed. Popular-tag ranking and general cross-Talk aggregation are not confirmed. The current dev branch could not be inspected; do not assume these features are absent.

- [ ] Inspect the current dev branch, TODO documents, UI, aggregation services and E2E tests for existing popular-tag, similarity and statistics features. Record file paths and implementation status. Reuse existing code; add only missing functionality to the repository TODO list.

## First milestone: Most Popular Tags

- [ ] Add a ranked tag view over eligible Talks, if not already available.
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
- [ ] Verify unauthorized/private Talks are excluded and incomplete data is labeled.
- [ ] Verify peers with identical eligible Talk datasets converge on identical rankings; peers with different datasets need not agree.
- [ ] Verify existing matching and chatbot behavior remains unchanged.

## Scope

The initial ranking metric, filters and local aggregation architecture are proposed defaults, not verified existing implementation. Start with popular tags; avoid building a large analytics platform before public testing. The repository has not been modified by this document.
