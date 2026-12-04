# Phone path 21 — DM toast and inbox (J-DM-02)
covers: SPEC-26.1, SPEC-13.3

Alice on phone A and Bob on phone B match through a Talk and open their conversation (the shared
`matchIntoConversation` step of `journeys/talk-match-chat-journey.ts`). Bob goes to Settings.
Alice's first message lights Bob's inbox badge on that tab, and his inbox lists Alice; her second
message shows Bob a "New message from …" toast, and tapping it opens the conversation with that
message. Every check is on Bob's screen. Journey body: `journeys/dm-toast-journey.ts`.

The web route has the same cases in `stage2/73-dm-arrival-toast-navigation` and
`stage2/78-dm-inbox-affordance`, through a shortcut match; this one matches through the UI.
