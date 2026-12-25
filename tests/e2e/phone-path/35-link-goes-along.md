# 35 — Two linked phones that change rooms keep their link
covers: SPEC-3.4, SPEC-31.9

Alice and Bob, each on a simulated phone, are linked by a Talk. Alice goes to another room, Bob follows three seconds
later. From the moment Alice leaves, every signal that could build a new link is held back on its way to the hub, and the
hub's answers about rooms take a second, as on mobile data.

1. **From Nearby to a Place.** Alice creates the Place, Bob enters it from his list.
2. **From one room to the next, twice** (rooms with a member list on the hub).

Checked:

- While Bob is still in the old room, the Talk Alice sends in the new one does not reach him, and she has no link there.
- When Bob arrives, the old link goes on: the waiting Talk arrives (1), or both sides say the link is ready (2), and a
  Talk in each direction arrives over it.
- Once Alice's links are out of the old room, they never go back to it (2).

Why: the first one to leave closed the link, and it was built again in the next room: 5 to 7 s on mobile data before a
Talk could go out (BUG-2, 2026-12-24). And while the hub was still being told about the move, a late member list of the old
room took the links back there. Unit tests: `peer-mesh-service.test.ts` ("a link through a room change"),
`p2p-session-fresh-offer.test.ts`, `active-exchange-room.test.ts`. Real phones: `native-app/29`. Design:
`docs/design/chatroom-scoped-p2p-traffic.md`, "Entering a room".
