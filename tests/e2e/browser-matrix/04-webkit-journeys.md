# Browser matrix 04 — WebKit through the UI: first start, Talk, match and chat
covers: SPEC-4.4, SPEC-5.5, SPEC-19.4

A WebKit user starts with a fresh identity (J-START-01) and runs the shared talk-match-chat journey
through the UI against a Chromium peer, twice: once writing the Talk, once answering it. Each run
checks the broadcast, the matching answer, the conversation and the direct link, a message on the
other screen and the DM speed checks. (`00-chromium-webkit-talk` uses a shortcut match.)

**WebKit ↔ WebKit goes through a TURN relay (2026-12-03).** Two headless WebKits on one host never
connect directly (WebKit offers only mDNS-hidden host candidates, with no switch to show real ones).
The third test starts a TURN server on loopback (`tests/e2e/helpers/local-turn-server.ts`, node-turn)
that checks credentials the way production coturn does (`use-auth-secret`). In mixed-browser runs
the hub mints them (`TURN_SHARED_SECRET`/`TURN_SERVER_HOST` from playwright.config.ts), and the
pages fetch them (`?e2e_hub_turn=1`, e2e builds only). The test fails if the hub has no TURN server
configured or if no relay allocation was ever made, so it also covers the app's TURN path.

Desktop WebKit stands in for an iPhone only; it is not native iPhone qualification (OPEN-21).

    npm run test:e2e:mixed-browsers -- tests/e2e/browser-matrix/04-webkit-journeys.spec.ts
