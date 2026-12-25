# Phone path 37 — many Talks over a slow line that keeps breaking
covers: SPEC-5.2, SPEC-19.4

Ann, in a browser, sends Bob's phone 100 Talks at once. Chrome lets at most 20 KB a second through on her line, WebRTC
included (about 4 KB a second in fact, because every new connection starts slowly), and the direct connection is replaced
every 3 seconds. All 100 must reach Bob's list.

Talks travel in signed steps of up to 64. Until 2026-12-25 what had arrived of a step was thrown away with the
connection, so on a line that broke sooner than a step was over nothing ever arrived. Now a large step goes in small named
pieces, and the next connection goes on after the last piece that arrived. `src/test/unit/graph-sync-bad-line.test.ts`
measures the same on a simulated line.

`PHONE_PATH_BAD_LINE_BPS` and `PHONE_PATH_BAD_LINE_LOSS` (percent of packets lost, 0) change the line.

What it found (0 of 100 Talks in 3 minutes before, all in 36–42 s after):

- A step of up to 64 Talks was sent in 60 KB pieces and began again from nothing after a break.
- Each new connection was sent the connection messages of all earlier ones of the last minutes, over Gun and again with
  every poll of the hub, until there was no room for anything else.
- The side that needs the link did not ask for it again after a break, and the other side dropped it: the offer went
  unanswered until its timeout, and two of those meant five minutes of silence.
- When the browser made the new connection, the phone took 4–6 s to answer: it asks the hub for messages only every 15 s
  while its old link looks alive, and went on only when that link timed out. Now the knock that comes just before the
  offer makes it look at once (8–10 s per break became 3–4 s, which the journey checks). Who makes the new connection
  depends on the two random ids; the log line says which it was.
