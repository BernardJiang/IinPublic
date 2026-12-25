# Phone path 38 — a chat after its connection broke
covers: SPEC-19.4

Someone in a browser and Bob on his phone have a match and a chat. The browser's end of the direct connection goes away
six times, and each time it sends a message 0.1 s later. Three times Bob's phone notices at once, three times only after 5 s,
as when a network is lost. Each message must be on Bob's screen once, and the chat must be connected again soon: median
under 3 s when the phone noticed, under 5 s when it did not. The two ids decide who makes the new connection, so there is one
test for each.

What it found (2026-12-25):

| Median | Before | After |
|---|---|---|
| Connected again, phone noticed: browser / phone dials | 0.8 / 3.9 s | 0.9 / 1.4 s |
| Connected again, phone did not notice: browser / phone dials | 6.3 / 5.8 s | 1.1 / 1.1 s |
| The message has left the browser | 3.1 s | 0.02 s |

- A phone hears of a new connection only by asking the hub: every 15 s while its old link looks alive, every 3 s after a loss.
  A chat sends no knock. Now the phone asks often for 5 s after losing a live link, and whenever mail arrives from that
  person: mail means they have no link and are dialling.
- A message without a link goes to the mailbox. The browser wrote it into its journal first, which takes 3 s in a browser
  (1.5 s of it to be sure that an id is new). Now it is posted while the entry is written.

Bob's page looks for mail every 3 s here. A real Android phone is told of mail at once, so its times should be shorter.
The pauses between breaks differ on purpose: equal ones met that 3 s rhythm at the same point every time.
