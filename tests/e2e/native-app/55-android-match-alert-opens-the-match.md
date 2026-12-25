# 55 — A tap on the match alert opens the match
covers: SPEC-9.2

Two phones on a hub of their own. Bob likes Alice's Talk while her app is away: first behind HOME, then closed.

Checked, each time: her phone shows "New match"; she taps it in the notification shade and sees the conversation with
Bob, in that Talk, and it stays; her node ran on. At the end her app icon brings back the same window, not a second one.

Why: on 2026-12-24 the C10 (Android 14) put the alert and the lasting "running" notification into one group. A tap on
such a group only starts the app, so the match was lost, and a second whole app window lay over the first.
