# Android and web adoption before native iOS

Use the Android app and the website to find an audience and learn what gets people to their first
successful Talk exchange. [PLAT-1](../TODO.md#5-ios-and-other-platforms) started its simulator
work on 2026-12-28. Pilot feedback can still guide the scope of the native launch.

## Two-week pilot

1. Invite 15–25 adults from one group you can reach directly. Pick one use case the group already
   has, such as finding a tennis partner, and use the matching [starter Talk](../design/actionable-first-run-starter-talks.md#starter-talks-owner-2026-12-15).
2. Give everyone the [web link](https://iinpublic.com) and give Android users the
   [Google Play link](https://play.google.com/store/apps/details?id=com.iinpublic.app). Invite the
   group to try it around the same time so each person has someone to exchange a Talk with. Include
   iPhone users through Safari.
3. Use Play Console impressions, clicks, and acquisitions to see where people drop off on Android.
   Observe a few first sessions, with consent, and keep aggregate counts of real peer exchanges,
   unprompted returns within seven days of first use, and specific Safari limitations.
4. Try a second group if at least five participants complete a real peer exchange and at least three
   return on their own within seven days. These are pilot targets. If participants stall before an
   exchange, use their feedback to improve the invitation, onboarding, or peer availability before
   expanding outreach.

## When to prepare a native launch

Revisit the native launch scope if engaged iPhone users repeatedly hit a specific Safari limitation or if a group
commits to using IinPublic and needs a native app. Check that the proposed native capability would
address the observed blocker before promoting the work. Reuse the pilot's audience, message, and
onboarding for the common marketing plan for Google Play and the App Store.

## Shared core and simulator milestone

- Android and iOS must build from the same [TypeScript device core](../design/device-core-architecture.md),
  Gun data model, and peer protocol. Reuse the shared WebView UI wherever possible. Keep Talk
  exchange, matching, chat, identity, sharing, and persistence rules in shared code. Use Swift and
  Kotlin adapters for platform startup, permissions, key storage, radios, and lifecycle.
- The [Mobile Safari journeys](../../platforms/mobile/README.md#mobile-safari-journeys) passed
  on the Mac mini's iOS 26.5 simulators. They cover first run, a slow Places response, and
  Talk exchange, matching, and chat with both a native iOS 27.3 peer and a Safari peer through TURN.
  The native shell also passed Android's portable core contract suite.
- Before buying the first test iPhone, verify that the native simulator app exchanges a Talk in
  both directions with an independent peer using the hub for discovery and signaling. Relaunch
  the app and confirm that its identity and the exchanged Talk persist in its local Gun store.
  This milestone passed on two iOS 27.3 simulators. The runner stopped the discovery relay and
  the other peer before each relaunch. [Simulator exchange runbook](../../platforms/mobile/README.md#ios-simulator)
- Use the first physical iPhone for Android interoperability, cellular data, real lock-screen
  recovery, and device performance. Wi-Fi Aware qualification requires compatible physical phones.

For the foreground beta, budget roughly 2–3 engineer-weeks of simulator work within a 3–5 week
total, assuming a supported iOS Node runtime builds early. Re-estimate if that runtime needs a
substantial port.
