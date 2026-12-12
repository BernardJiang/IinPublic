covers: SPEC-5.1

# Start-up time budget

Three new devices each start the app once as a new user, then reload it as a returning user. The
time to the app's own `initialSyncComplete` start-up mark (ms from navigation start) is read on
each start; the median must stay within budget: 2.0 s for a new user, 2.5 s for a returning one.
Healthy times are about 1 s on an idle machine; the budgets leave room for test:all load.

Why: on 2026-12-03 a new user's start had grown from ~1.0 s to ~2.5 s with every test still
passing. The device core's empty-store shortcut ended at its first request (the capability probe),
so each start-up snapshot waited ~1.5 s on records that were never written, and start-up also
waited ~0.7 s for the support greeting's encrypted save.

Override the budgets with `E2E_STARTUP_BUDGET_FRESH_MS` and `E2E_STARTUP_BUDGET_RETURNING_MS`.
`scripts/test-timing-report.mjs` also flags a slow `bootstrapUser` step at the end of test:all.
