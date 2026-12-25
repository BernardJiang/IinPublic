# Phone path 29 — the phone node takes a waiting DM with no window (J-CHAT-02, D10)
covers: SPEC-19.4, REQ-MOBILE-BG

Alice is on a phone node this spec starts and stops; Bob is on a browser. They match and chat (the
shared `journeys/talk-match-chat-journey.ts`). Alice's app closes and her node stops, then Bob
writes to her, so his DM waits in her mailbox on the hub.

Alice's node starts again **with no window** and resumes from her stored pair (`peer.resume`, what
Android does from Keystore custody). The test then calls the background drain that Android's
mailbox watcher calls after counting new envelopes (`POST /api/native/background-agent/drain`).
The node's DM host takes the DM into the conversation and acknowledges the envelope, so it is gone
from the hub before any window opens. Alice's app then shows the message once.

Before Alice opens her app, her phone changes networks: every connection to the hub breaks, also the
request with which Android's watcher waits for mail (`GET /api/mailbox/<id>/wait` on her node). Bob
writes again, and the watcher must be told within seconds. Until 2026-12-24 the node did not repeat
that request, and the phone heard nothing for up to four minutes (BUG-2). Signals that could open a
direct link are held back in this part, so that the messages really take the mailbox.

Added 2026-12-08 with `DmHost.receiveMailbox` (unit: `node-dm-host-mailbox-receive`). Only an
ordinary DM for a conversation already in the list, from that conversation's other person, is
taken; anything else stays queued for the window.
