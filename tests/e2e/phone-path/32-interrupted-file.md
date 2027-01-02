# Phone path 32 — a file cut off while it arrives
covers: SPEC-25.4, SPEC-10.4 (REQ-MOBILE-BG-02, REQ-MOBILE-BG-06)

Bob is on a phone node this spec starts and stops. Alice and Bob match and chat, then Bob closes his
app. Alice sends a 12 MB file in their chat. As soon as Bob's node knows of it, the node is killed;
the test checks the file had not arrived yet.

Bob's node starts again **with no window** and resumes from his stored pair (`peer.resume`). It still
knows the file it was getting, asks Alice's phone for it, ends up with all 12 MB and drops it from its
waiting list.

Added 2026-12-22 with the `pendingFiles` collection (unit: `node-dm-host`). After a node restart the
file starts again from its first part. While the node keeps running, a transfer that breaks off
continues from the first missing part (unit).
