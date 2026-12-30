# Phone path 49 — somebody else's keys

covers: SPEC-19.4

A user ID made since 1.0.516 is computed from its owner's two public keys (`src/shared/user-key-id.ts`). Bob is on a
phone node this spec starts and stops, Alice on a browser. A stranger who knows Bob's ID gives the hub a pair of its
own for it: over `POST /api/users` (refused) and as a program that writes `users/<id>` into the shared graph
(left out). Alice has never met Bob; they match and chat (`journeys/talk-match-chat-journey.ts`). Then
Bob's phone is off, the stranger tries once more, and Alice writes. The hub does not show the stranger Bob's mailbox,
with no signature or with the stranger's own. The message that waits there does not open with the stranger's keys, and
Bob reads it once his phone is back.

In the second test the stranger tries to give Bob another name and picture and to block Alice for him: without a
signature, with one made with the stranger's own keys, and over the shared graph. The hub keeps Bob's record as Bob
signed it (`src/shared/own-word.ts`), and Alice goes on seeing him. Then Bob takes a new name: Alice sees it, and his
old record, signed by him, does not bring the old name back.

IDs from before 1.0.516 are random: there the first keys seen stay. That half is in unit tests:
`user-key-registry.test.ts` (server) and `peer-key-book.test.ts` (app).
