# 49 — An attachment stays available with the app closed (two real phones)

covers: SPEC-10.4, SPEC-25.4

REQ-MOBILE-BG-02 / §25.4. Alice's app publishes a public file; it is stored and pinned by her
phone's node (Helia in the embedded node, not the WebView). Alice closes the app (BACK up to Android 11, swiped away on newer versions): the
Activity and WebView are destroyed, the node keeps running. Bob's app asks his own node for the
CID; his node fetches the block from Alice's node over bitswap (peers found by mDNS on the LAN).

Passes when Bob's side reads the exact bytes while Alice's app is still closed and her node's
process is the same one. The first phone named is Alice's. Clears both phones' app data.
