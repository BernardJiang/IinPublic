# Phone path 31 — the file of a withdrawn Talk
covers: SPEC-25.4, SPEC-10.4 (REQ-IPFS-06, REQ-MOBILE-BG-02)

Alice and Bob match and chat (the shared `journeys/talk-match-chat-journey.ts`), so their DM link is
up. Alice then makes a private Talk with a file attached in the editor.

- She turns the Talk on and off again. Her own phone still has the file, but Bob's phone, asking for
  it by its id, gets nothing.
- She turns it on again: Bob's phone gets the whole file.
- She makes a second Talk with a file and deletes it. The file is gone from her own phone, Bob's
  phone cannot get it, and the first Talk's file is still there.

A file Bob had already received stays with him: it cannot be recalled.

Added 2026-12-22. It found that the record the editor stores a file under before its Talk has an id
was never dropped, so a withdrawn Talk's file stayed offered (unit: `node-content-service`).
