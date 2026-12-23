# IinPublic Docs

Last updated: 2026-10-04

This folder is organized around four canonical documents (everything else is operational guides or
archive). As of 2026-06-08 the scattered spec/roadmap/status/backlog files were consolidated into
these four; their sources live in [Archive](archive/consolidated-2026-06-08/README.md). A second
consolidation pass on 2026-07-29 folded the remaining design documents scattered under `docs/`
(GUI redesign/layout catalog, the S3 embedded-node native-client design, the Gun database
architecture/scalability/retention design, and the current TechSupport K1–K6 contract) into the
Technical Specification's new Part VI (§26–28) and §19.7; sources live in
[Archive](archive/consolidated-2026-07-29/README.md). `docs/current/` and `docs/zh/` (stale,
unmaintained) were retired into the same archive folder. A third pass on 2026-09-08 folded six
`docs/TODO-*.md`/`docs/TODO_*.md` files that had accumulated outside the canonical TODO document
back into it (Priority 3's "Cross-platform E2E test matrix" subsection, Priority 6, and two small
leftover open items); sources live in
[Archive](archive/consolidated-2026-09-08/README.md). The 2026-12-06 reorganization consolidated current work into three lists; detailed identity and reliability plans are retained within those lists.

- [Technical Specification](specs/iinpublic-technical-specifications.md) — **all feature/design detail**: requirements, architecture, data model, UI contracts, P2P deep dives (§19–25), testing strategy, future enhancements, plus consolidated design documents (§26–28: GUI navigation shell + layout catalog, cross-platform native clients, Gun database architecture/scalability/retention).
- [Test Plan](testing/testplan.md) — **all test detail**: E2E catalog, strategy, plus flake investigations & benchmarks (Appendix C).
- [Owner actions](OWNER-TODO.md) — decisions, physical work, credentials and outside help.
- [Open work](TODO.md) — everything still open, in five categories: bug fixes, tests, GUI, features, other platforms.
- [TODO history](TODO-HISTORY.md) — measurements and attempts behind the open issues.
- [Feature details](FEATURE-TODO.md) — features by status, with their design plans.
- [Completed Work](completed.md) — **all completed tasks**: durable ledger for finished features.
- [How To Run](guides/HOW_TO_RUN.md) — local setup, validation commands, and dev workflows.
- [Port Usage Scenarios](design/port-usage-scenarios.md) — shared-dev, E2E, native app, LAN, mobile, and production port model.
- [Chatroom-Scoped P2P Traffic](design/chatroom-scoped-p2p-traffic.md) — decision record for one active exchange room, capacity and sparse-neighbor bounds, manual room switching, nearby transports, background operation, and million-user scaling.
- [Native App E2E Strategy](testing/native-app-e2e-strategy.md) — plan for testing Electron/native app instances alongside browser E2E.
- [Balanced TechSupport and User Production Security](security/techsupport-and-user-production-security.md) — proportional trust model, keyless website posture, root/delegate custody, ordinary-user defaults, and incident response.

## Spec-Aligned Map

| Spec area | Current docs | Notes |
|---|---|---|
| Product requirements, architecture, data, APIs, UI, feature design | [Technical Specification](specs/iinpublic-technical-specifications.md) | Single source of truth. Update this when the product contract changes. |
| Implementation evidence by requirement area | [Completed Work](completed.md) | Shipped-feature ledger; the former spec-gap matrix's "Implemented" rows were folded in (2026-06-08 entry). |
| Current work queues | [Owner actions](OWNER-TODO.md), [open work](TODO.md), [features](FEATURE-TODO.md) | Move completed work into [Completed Work](completed.md). |
| Completed feature ledger | [Completed Work](completed.md) | Shipped feature history + retired status/audit facts. |
| Build, test, and operation | [How To Run](guides/HOW_TO_RUN.md), [Debug Guide](guides/DEBUG_GUIDE.md) | Keep commands aligned with `package.json`. |
| Port and native topology | [Port Usage Scenarios](design/port-usage-scenarios.md), [Native App E2E Strategy](testing/native-app-e2e-strategy.md) | Shared-dev versus isolated E2E ports, native embedded-node app testing. |
| Testing plans & flake history | [Test Plan](testing/testplan.md), [Manual Verification Guide](guides/manual-verification-guide.md) | Automated catalog + flake/benchmark appendices. |
| Historical/imported source docs | [Archive](archive/README.md) | Not authoritative. 2026-06-08 consolidation sources: [here](archive/consolidated-2026-06-08/README.md); 2026-07-29 consolidation sources (GUI redesign/catalog, S3 embedded-node shell, Gun DB architecture, TechSupport K1–K6 contract): [here](archive/consolidated-2026-07-29/README.md); 2026-09-08 consolidation sources (scattered TODO-*.md/TODO_*.md files merged into TODO.md): [here](archive/consolidated-2026-09-08/README.md). |

## Current Implemented Feature Baseline

The spec areas below are merged into the current implementation and should not be re-added to TODO as greenfield work:

- Profile editor and viewer-filtered public profile rendering.
- Intake filters, server-side moderation, blocking/unblock, age gating, reputation scoring, and bulk-capacity enforcement.
- Custom/business chatrooms, hierarchy navigation, single-room travel mode, and same-room broadcast delivery.
- Tag catalog, mandatory broadcast preamble, interest targeting, distance caps, tag popularity, and tag trend stats.
- Talk creation, matching, answer history, contacts, messaging, cancellation/deletion paths, and contextual chatbot choice memory.
- Generic per-talk stats endpoints, cross-question/time-series/chatroom/peer/dashboard stats, dedicated Statistics tab, survey analytics dashboard, low-count masking, CSV exports, follow-up survey creation, and peer relationship stats.

## Maintenance Rules

- Keep `docs/specs/iinpublic-technical-specifications.md` authoritative.
- Keep `docs/TODO.md` short and future-facing.
- Move completed TODO items into `docs/completed.md` with concrete evidence.
- Archive stale phase reports, imported design notes, and old coverage snapshots instead of leaving them in active paths.
- When a feature ships, record concrete file/test evidence in `docs/completed.md`.
