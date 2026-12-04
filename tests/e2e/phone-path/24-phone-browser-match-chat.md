# Phone path 24 — phone ↔ browser Talk, match and chat, both ways
covers: SPEC-19.4, SPEC-31.9

The shared talk-match-chat journey runs twice between Alice on phone A (her core in the phone node)
and Web, a plain browser on the hub (its core in the web worker): first the phone writes the Talk
and the browser answers, then the browser writes and the phone answers. Each time: both are in the
same Nearby room and see each other, the Talk arrives, the matching answer gives both the
conversation, the direct link connects, a message reaches the other screen, and the DM speed checks
pass. `phone-path/13` checks only the Talk's arrival (J-TALK-06).
