# Browser matrix 04 — WebKit through the UI: first start, Talk, match and chat
covers: SPEC-4.4, SPEC-5.5, SPEC-19.4

A WebKit user starts with a fresh identity (J-START-01) and runs the shared talk-match-chat journey
through the UI against a Chromium peer, twice: once writing the Talk, once answering it. Each run
checks the broadcast, the matching answer, the conversation and the direct link, a message on the
other screen and the DM speed checks. (`00-chromium-webkit-talk` uses a shortcut match.)

**WebKit ↔ WebKit is opt-in (`E2E_WEBKIT_PAIR=1`) and skipped by default.** Two headless WebKit
instances on one host never connected their WebRTC link (2026-11-29, every attempt timed out after
~9 s): WebKit offers only mDNS-hidden host candidates and has no switch to show real ones, and the
test hub has no TURN server. It needs a TURN server or two hosts. A skip is not a pass.

Desktop WebKit stands in for an iPhone only; it is not native iPhone qualification (OPEN-21).

    npm run test:e2e:mixed-browsers -- tests/e2e/browser-matrix/04-webkit-journeys.spec.ts
