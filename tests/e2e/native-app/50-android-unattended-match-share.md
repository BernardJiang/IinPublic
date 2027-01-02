# 50 — A match on my Talk while my app is closed (two real phones)

covers: SPEC-10.4, SPEC-29.8

Steps B and D of "everything goes into the node" (owner 2026-12-07); same journey as phone-path/28.

1. Alice (Android ≤ 11) and Bob meet on each other's Nearby list.
2. Alice creates a Talk with a file attached in the editor, broadcasts it, and closes the app (BACK up to Android 11, swiped away on newer versions; the WebView is destroyed, the node keeps running).
3. Bob answers with the match.
4. Alice's node keeps the conversation and sends Bob the file (an IPFS_SHARE message and a mailbox copy posted by the node); Bob's node fetches and keeps the bytes.
5. Alice opens the app again on the same node: the conversation with Bob is there, and the file was shared exactly once on both sides.

Clears both phones' app data.
