# Phone path 16 — a message to a phone that is off (J-CHAT-02)
covers: SPEC-19.4

Alice is on a phone node this spec starts and stops; Bob is on phone B. They match and chat (the
shared `journeys/talk-match-chat-journey.ts`). Then Alice's app closes and her phone node stops,
Bob writes to her, and Alice's node and app start again on the same data. The test captures the
encrypted envelope from the isolated hub. It drops one success receipt after the actual mailbox
accepts the envelope and verifies the sender retries that envelope. Alice receives one message
after restart; before that, somebody else who knows her id asks the hub to delete the envelope, and
it stays (`src/shared/mailbox-ack.ts`). The test then replays the same envelope and verifies it remains a single copy.

**Found failing 2026-11-27 (OPEN-122), fixed the same day:** Bob's message was counted as delivered
into the link whose far end had just closed, so the offline mailbox was not used; and the sender's
own burst of messages took ~9 s to store. Now the receiver acknowledges each DM on arrival
(`dm-ack`), a DM without an ack in 5 s also goes to the mailbox, and queued saves go together.
Alice gets the message after her restart.

**The direct link comes back (2026-11-28, OPEN-122 cause 3):** after the mailbox message, Bob and
then Alice each send until one message is acknowledged over WebRTC (resending every 10 s, at most
6 tries). In practice the first one is: right after the restart both sides dial at once and cancel
each other once, then the link connects within ~15 s.
