# Deferred feature: automatic reach in large crowds

**Status:** Deferred. This is a proposal for later, not current behavior or an approved implementation design.

## Goal

Allow a user who chooses to do so to reach more eligible people automatically in a large crowd, such as a 10,000-person arena, while preserving Talk audience and privacy settings and keeping per-device work bounded.

Today a Nearby group defaults to at most 498 people. In a pageable crowded area or Place, the user can select **Meet new people** to move to another group; active Talks are then offered to eligible people in that group. Moving between groups is not currently automatic. See [peer concurrency analysis](design/peer-concurrency-analysis.md) and [Nearby design](design/nearby-and-place-chatrooms.md).

## Decisions and implementation work

- [ ] Define an explicit opt-in for automatic rotation, including when it starts and stops, what audience it covers, and how users can review or cancel it.
- [ ] Define group-rotation conditions, fairness, time and resource budgets, behavior when people enter or leave, and when an incomplete or unreachable group is revisited.
- [ ] Preserve per-Talk audience and privacy rules. Explain that automatic rotation can expose active Talks to more people than the current group.
- [ ] Retain the journal and existing per-peer event and sync structures. Define durable progress, idempotency, retries, and recovery without requiring disk persistence to block delivery unnecessarily.
- [ ] Reuse bounded adaptive delivery concurrency and receiver admission limits; specify backoff, pacing, battery and network constraints, and foreground/background behavior.
- [ ] Provide meaningful progress and failure information, distinguishing discovered, attempted, acknowledged, pending, and unreachable recipients without promising complete coverage.
- [ ] Evaluate privacy-preserving relay-assisted distribution or an opt-in venue feed for larger audiences. Assess access control, consent, abuse resistance, confidentiality, resource costs, and how acknowledgments and the journal remain authoritative.
- [ ] Model and load-test discovery and delivery under crowd churn and many simultaneous senders, then validate practical capacity on real Android devices. Record latency, coverage, battery, CPU, memory, bandwidth, and failure recovery; do not infer production capacity from code limits alone.
- [ ] Decide whether and when to implement based on user benefit, test results, and the cost of the chosen distribution model.

## Scaling constraint

Rotating groups allows one user to attempt more recipients without connecting to everyone simultaneously. If every attendee sends to every other attendee, however, the total number of directed deliveries grows approximately with the square of the crowd size. Automatic rotation alone does not solve that venue-wide load or guarantee delivery to everyone.
