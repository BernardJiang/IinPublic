# Journey coverage — everyday use cases × where they run

`coverage-matrix.md` maps design-spec sections to spec files. This page asks the user's question
instead: **for each simple thing a person does, is there a test that does it, on the route a real
phone takes, and checks the result on someone else's screen?**

## Why this page exists (2026-10-13/14)

Five phone-only bugs reached users or a phone while every browser spec passed:

| Bug | Why the browser suite could not see it |
|---|---|
| Place creation threw on Android (`crypto.subtle` undefined) | Browser specs talk to a desktop Node hub, which has WebCrypto. The phone's Node has none. |
| Phone Places never reached the hub | The phone node's relay to the hub was not on any spec's route. |
| Entering a Place on a phone always failed (browser gave up after 4 s; the relay takes ~7 s) | In-memory test hubs answer at once; through a phone node the same call makes two hub trips. |
| One Place with people made every phone's room list fail (503) | The hub's room list spent 2–3 s on visit counters; the phone relay waits 2.5 s. |
| Durable presence never saved on phones (`Invalid data: Date`) | Only the embedded node's presence store hit it. |

The last three were found by the phone-path suite below on its first runs. They are fixed in
`src/web/services/web-chatroom-service.ts` (`PLACE_ADMISSION_REQUEST_TIMEOUT_MS`),
`ChatroomManager.getChatroomMeta`, and `toGunPresenceRow`, each with a unit test. Its second
batch of journeys (03–05, 2026-10-14) found three more, and the 2026-10-15 phone sweep one more:

| Bug | Found by | Fixed in |
|---|---|---|
| Tapping a person (a plain DM, `talkId: 'direct'`) showed "1 match" on BOTH people's status bars and "You matched!" in the empty DM — web too, not only phones | `phone-path/04` J-TALK-05 | `countMatchConversations` (`status-bar.ts`), `conversation-detail-view.ts`; `status-bar.test.ts` |
| A block made on a phone stayed on that phone: the hub and the blocked person's phone never learned it, so the blocked person still saw the full profile | `phone-path/04` J-TALK-05 | phone node relays blocks and asks the hub for status (`user-routes.ts`, `EmbeddedHubRelayClient.setBlock/getBlockStatus`); `user-routes.test.ts` |
| Phone-path nodes ran mDNS LAN discovery: phone A and B could sync without the hub, and real phones on the Wi-Fi fed in their data (a release-smoke Place appeared on a fresh node with a dead hub) | `phone-path/03` | `scripts/e2e-phone-node.mjs` turns LAN discovery off |
| A renamed user's TechSupport welcome went back to the old name ~5 s later (web too): the message subscription re-emitted only when the message ids changed, so a rewrite under the same id never arrived | `native-app/08`, `09` on real phones (setup waits for a welcome with the user's name) | `GunMessageStore.subscribeToMessages` signs id + text; `DirectP2PConversationTransport.mergeLiveMessages` replaces a rewritten record; `direct-p2p-conversation-transport.test.ts`, `phone-path/06` |
| A deleted answer stayed on the Me tab (web too) until the core's forget landed and something else redrew it: the Me list merged the graph's records in a second time, past the page's deletions | `phone-path/11` J-ANS-01 | `answers-view.ts` reads `getFlatAnswerHistory` only (the merge is removed); `answer-history-storage.test.ts` |
| A phone and a browser linked but never exchanged a frame (about one key pair in four): the encrypted session's transcript ordered the two keys with `localeCompare`, which the phone's Node (no ICU) does by code unit and a browser by collation, so the two derived different sessions and dropped each other's frames; the mesh flagged the neighbor reconnected every second | `native-app/12` on the PH-1 (release attempt 11, 2026-12-17) | `p2p-secure-session.test.ts` (code-unit order whatever the collation); `p2p-session-handshake-race.test.ts` (a handshake of an earlier channel no longer keys the session for good) |
| After Wi-Fi came back the PH-1 stayed off its network for over a minute: Wi-Fi Direct discovery waited a fixed 15 s, the phone had not rejoined by 19 s under load, and the peer scan then held the radio | `native-app/12` on the PH-1 (2026-12-17) | `WifiDirectRejoinGraceTest` (waits until Wi-Fi has rejoined, at most 45 s) |
| Two neighbors stopped exchanging room traffic for good after a manifest upgrade: the behind phone asked for the chain twice (the summary reached it twice), the second copy was verified after the first had moved it on, failed, and un-readied and rejected the sender, who already counted it ready and never spoke again | `native-app/34` core parity on the PH-1 and C10 (release attempts 14 and 17, 2026-12-17) | `peer-mesh-service.test.ts` (the same chain arriving twice while the first is being verified keeps the sender ready) |
| A phone dropped a live neighbor after two swaps failed while their link was still opening, and the tombstone kept the neighbor off its Nearby list for up to 3 min (its next reissue) although everyone else listed it | `native-app/30` online on the PH-1 and C10 (release attempt 16, 2026-12-17) | `nearby-v3-service.test.ts` (a dropped person others still list is asked directly and taken back if they answer; one who left stays out) |
| On phones no Talk reached the device graph (every write failed): the grammar filter used Unicode property escapes (`\p{L}`), which the embedded Node (no full ICU) cannot compile | `native-app/07` on the C10 (1.0.224) | `grammar-filter.ts` uses case mapping and code point blocks; `device-graph.test.ts` (no property escapes in core/shared) |
| Two phones of one person never linked: the hub's graph relay (`/api/relay/graph/*`) lost every write — a chained Gun put under a new parent never lands on a memory-only Gun — and its chained reads missed records pages wrote at the full path | `phone-path/23` J-LINK-01 (2026-11-29) | `graph-relay-routes.ts` reads/writes the full-path soul; `graph-relay-routes.test.ts` |
| Without internet a phone stayed "joining" for good: the app joined the Wi-Fi Direct group while its own peer search was in the middle of a scan, which left the PH-1's Wi-Fi refusing every later scan until it was restarted | `native-app/30` offline on the PH-1 (release attempt 2026-12-27) | `JoinAfterSearch.kt` stops the search and waits for its last scan; `JoinAfterSearchTest` |

## The four places a journey can run

| Column | What runs | Command |
|---|---|---|
| **Web** | Browser → desktop hub (the root Playwright suite) | `npm run test:e2e` |
| **Phone path** | Browser → phone-like embedded node (production relay mode, no global WebCrypto, release capacity) → hub. Two phone nodes, so "the other user" is on another phone. | `npm run test:e2e:phone-path` |
| **Slow hub** | Phone path with 400 ms added to every hub API call (mobile round trip) | `npm run test:e2e:phone-path:slow-hub` |
| **Real phone** | The Android app on real phones against a LAN test hub | `npm run test:android:release-smoke` (short) / `scripts/run-android-phone-e2e-sweep.mjs` (full: every `native-app/` Android spec; 08/09/27 need the TechSupport keys in `.env.local`, 29 a phone with a SIM, 13/30/31 three phones) |

`npm run test:all` runs the phone path as its last phase (`TEST_ALL_PHONE_PATH=0` skips it).

Phone-path files: `tests/e2e/phone-path/` (config, helpers, specs),
`scripts/e2e-phone-node.mjs` (starts one phone node), `scripts/e2e-phone-runtime.cjs` (hides
`globalThis.crypto` like Node 18 on the phone), `src/server/middleware/e2e-latency.ts` (slow hub).

What the phone path does **not** cover: the Android shell itself (WebView quirks, permissions,
backgrounding, the native location bridge, Honor's log filtering). That is the Real phone column.

## The matrix

✅ covered and checked on the other user's side (or in the hub's data) · ◐ covered only on the
actor's own screen, or only part of the case · — not covered · ⏳ written, not yet run

| ID | Use case | Web | Phone path | Real phone |
|---|---|---|---|---|
| **Start** | | | | |
| J-START-01 | Fresh install opens, an identity is made, app is usable | ✅ `stage0/*`, `platform-smoke/00` | ✅ every phone-path spec | ✅ `native-app/05` |
| J-START-02 | Restart keeps the same identity | ✅ `platform-smoke/01` | ✅ `phone-path/05` | ✅ `native-app/12` |
| J-START-05 | The app is closed while its starter Talks are made: the next start makes the rest, each once (2026-12-24) | ✅ `stage1/102-starter-talks-interrupted` | — | — |
| J-START-07 | A Talk and a setting survive closing the tab at once, and a killed browser one second later | ✅ `stage1/105-closed-right-after` | — | — |
| J-START-06 | Moving to another install or phone with a backup file: the same person to her friend, old messages there, what was sent meanwhile arrives, both write on; also with a file older than what the friend has (2026-12-25) | — (browsers have no backup file) | ✅ `phone-path/39` | ✅ `native-app/59` |
| J-START-08 | The app is opened again and I rename myself while my record is still being read: the new name stays, also for others; half a typed name is neither lost nor saved (BUG-43) | ✅ `stage1/99-startup-rename` | — | — |
| J-START-03 | Location given → placed in the right Nearby room | ✅ `stage1/27` | ✅ `phone-path/02` | ✅ `native-app/30` |
| J-START-04 | Location refused → still usable | ✅ `platform-smoke/02` (opt-in, production bundle) | ✅ `phone-path/17` | ✅ `native-app/35` (re-ask from Settings, OPEN-54) |
| J-PROFILE-01 | Rename → the welcome and other people show the new name | ◐ `native-app/08` setup | ✅ `phone-path/06` | ✅ `native-app/44` |
| **Rooms** | | | | |
| J-ROOM-01 | Two people nearby share one room and see each other in it | ✅ `stage2/01` | ✅ `phone-path/02` | ✅ `native-app/30` |
| J-NEARBY-01 | Several people nearby each have all the others on their own list | ✅ `stage4/07` | ◐ `phone-path/08` (two people) | ✅ `native-app/30` |
| J-NEARBY-02 | Each person's Talk reaches the next person in a ring | ✅ `stage4/07` | ✅ `phone-path/19` (three phones) | ✅ `native-app/30` |
| J-NEARBY-03 | A Talk sent to a backgrounded phone is there when it comes back | — (needs the Android shell) | — | ✅ `native-app/30` |
| J-NEARBY-04 | Three people send Talks at once; each receives the other two | ✅ `stage3/81` | — | ✅ `native-app/13` (1.0.186) |
| J-NEARBY-05 | A Talk sent while someone is offline arrives when they return; the others carry on | ✅ `browser-matrix/06` (browser process exits and reopens the same profile)<br>◐ `stage3/81` (browser offline may keep WebRTC up) | — | ✅ `native-app/13` (1.0.186) |
| J-NEARBY-06 | "Meet new people" appears only when the hub reports another page of a crowded area or Place (OPEN-86 E1); it swaps the whole group for the next one (my Talks go to them), disappears on the last page; "Back to group 1" | ✅ `stage4/08` (area pages), `stage5/14` (area + Place pages) | — | ✅ `native-app/30` (1.0.190, P30 + C10: everyone fits on one page, no paging action) |
| J-NEARBY-08 | Audience shapes (OPEN-86): everyone fits; sparse nearest-C with no page 2; exactly R = C; crowded area pages inside it; green/yellow map dots; travel and a larger area restart at group 1; a Place shows occupancy − me | ✅ `stage5/15`, `stage5/14` | — | ✅ `native-app/30` with `E2E_NEARBY_AREA_SIZES=neighborhood,regional`, offline Wi-Fi Direct and online (1.0.190) |
| J-NEARBY-09 | One tag per page reaches exactly that page (5 Nearby pages, 2 Place pages, 2 pages after travel); each person likes it, the author collects exactly those likes, nobody else holds it | ✅ `stage5/14` | — | — |
| J-NEARBY-10 | Someone nearby is suddenly gone; my next Talk still reaches the others at once (BUG-42) | ✅ `stage3/86` | ✅ `phone-path/45` | ◐ `native-app/55` (when a phone beside it leaves) |
| J-NEARBY-07 | Online dots (Contacts, room members) come from the hub's card heartbeats; "Online now" filter | ✅ `stage4/08` (dots), unit (filter) | — | ✅ `native-app/30` (1.0.187: query through the phone's node) |
| J-NEARBY-10 | "Quiet now" in one window hides me through the other one too | ✅ `stage2/104-two-windows-one-quiet` | — | — |
| J-NEARBY-11 | Hidden ("Quiet now", "Hide me"), my app is stopped and started twice: someone who came after I hid never sees me (2026-12-26) | ✅ `phone-path/43` (its browser part) | ✅ `phone-path/43` | — |
| J-NEARBY-13 | Somebody near me has an app older than the oldest accepted version: neither listed nor heard, the others go on as usual (2026-12-29) | ✅ `stage3/87` | ✅ `phone-path/46` | — |
| J-NEARBY-14 | My app is closed and nothing happens: my phone keeps one request open at the hub and sends no other for mail, contact requests or the hub itself; someone new near me and a letter still reach it at once (FEAT-12, 2026-12-31) | — (needs a phone's node) | ✅ `phone-path/50` | ◐ `native-app/30` (the line is open) |
| J-DM-FULL-01 | My phone has no storage space left: the app says so, and what I write meanwhile is saved once there is space again (BUG-66, BUG-67, 2027-01-01) | — | ✅ `phone-path/53` | — |
| J-ERASE-FULL-01 | My phone has no storage space left and I erase it, keeping my ID or everything: it works and frees the space (BUG-68, 2027-01-01) | — | ✅ `phone-path/53` | — |
| J-NEARBY-15 | My device's clock is off by seconds or minutes: I am found in Nearby, and Talk, match and chat work as with a right one (BUG-57, 2027-01-01) | ✅ `stage2/108` | ✅ `phone-path/52` | — |
| J-NEARBY-16 | Five people stand together in one square; all see the sixth within seconds, not only the three the newcomer greets (BUG-61, 2027-01-01) | ✅ `stage5/16-newcomer-in-a-crowd` | — (the same core code) | — (needs five phones at once; `native-app/30` has four) |
| J-NEARBY-17 | I have ten public Talks and 300 people are around me, more arrive every second: my page keeps answering (BUG-63, 2027-01-01) | ✅ `stage1/106-page-in-a-crowd` | — (the outing and the list are drawn by the same page code) | — |
| J-NEARBY-12 | Two phones on one Wi-Fi, no internet, points in different cities: each lists the other, Talks go both ways; hidden, a phone answers no visit (NEAR-1, 2026-12-28) | — (a browser has no radios) | ✅ `phone-path/44` | — |
| J-ROOM-03 | Leaving a room updates everyone else's headcount | ✅ `stage2/01`, `stage2/42`, `43` | ✅ `phone-path/04` | ✅ `native-app/38` |
| **Places** | | | | |
| J-PLACE-01 | Create a Place; the creator stands in it | ✅ `stage1/54-place-creation-rules`, `stage2/99` | ✅ `phone-path/01` | ✅ `native-app/33` |
| J-PLACE-02 | The hub has the Place and lists it as a room with people | ✅ `stage2/99` | ✅ `phone-path/01` | ✅ `native-app/33` |
| J-PLACE-03 | Another user (another phone) finds it in their list and enters | ✅ `stage2/99` | ✅ `phone-path/01` | ✅ `native-app/33` |
| J-PLACE-04 | Both see each other in the Place | ✅ `stage2/99` | ✅ `phone-path/01` | ✅ `native-app/33` |
| J-PLACE-05 | Everyone leaves; the empty Place is still listed for others | ✅ `stage2/99` | ✅ `phone-path/01` | ✅ `native-app/33` |
| J-PLACE-06 | A plain web user sees a Place made on a phone | ✅ `stage2/99` (made in a browser, seen by a user who opens the app later) | ✅ `phone-path/01` | ✅ `native-app/33` (a Mac browser enters the phone's Place; P30 + C10, 2026-11-30) |
| J-PLACE-07 | An empty Place can be entered again | ✅ `stage2/99` | ✅ `phone-path/01` | ✅ `native-app/33` |
| J-PLACE-08 | Refusals: too few incoming Friend marks, one Place per person | ✅ `stage1/54` | ✅ `phone-path/03` | ✅ `native-app/46` (P30 + C10, 2026-12-01) |
| J-PLACE-09 | Refusals: same name in the cell, cell full | ◐ unit + integration only | ✅ `phone-path/03` | ✅ `native-app/46` (4 Mac browsers fill the cell) |
| J-PLACE-10 | Hub unreachable while creating → clear error, nothing kept locally | ◐ integration only | ✅ `phone-path/03` | ✅ `native-app/46` (hub stopped) |
| J-PLACE-11 | A Place with no visits for 30 days disappears from lists and the map | ◐ unit only | ✅ `phone-path/03` (lists + map marker removal) | ✅ `native-app/46` (list + map of a running app; catalogue refetched every 10 min) |
| J-PLACE-12 | The Place shows on the map as a block at the right spot | ◐ `stage1/54-chatroom-tree-and-map` | ✅ `phone-path/01` | ✅ `native-app/46` (block inside the map on both phones, anchored in the creators' cell) |
| J-PLACE-13 | Walking away from a Place with the app closed: back in Nearby for others, and when the app opens; the Nearby tab does not re-enter it | ◐ `stage1/99-place-auto-leave` (app open, and the tab) | — | ✅ `native-app/54` |
| **Talks** | | | | |
| J-TALK-01 | Write and broadcast a Talk in the room | ✅ many (`talks-matching/*`, `stage2/*`) | ✅ `phone-path/02` | ✅ `native-app/07` |
| J-TALK-02 | The other person receives it and answers | ✅ many | ✅ `phone-path/02` | ✅ `native-app/37` |
| J-TALK-03 | Matching answer → both get a conversation | ✅ many | ✅ `phone-path/02` | ✅ `native-app/37` |
| J-TALK-04 | Non-matching answer → no conversation for either | ✅ `stage3/11` | ✅ `phone-path/04` | ✅ `native-app/38` |
| J-TALK-05 | Blocked person's Talks stop arriving | ✅ `stage2/15b` | ✅ `phone-path/04` | ✅ `native-app/38` |
| J-BLOCK-02 | A block made without a network: the hub hears of it once there is one, also after the app was killed | ✅ `phone-path/42` (its browser part) | ✅ `phone-path/42` | — |
| J-TALK-06 | A phone and a browser offer each other a Talk right after they meet; each arrives | — | ✅ `phone-path/13` | ◐ `native-app/12` setup |
| J-TALK-08 | A Talk sent before the link to the other person is up goes out when the link opens (2026-12-24) | — (the browser sends from the page) | ✅ `phone-path/34` | ✅ `native-app/29` (time measured) |
| J-TALK-09 | Two linked people who go to the same Place, or on to the next room, keep their link; nothing crosses between rooms (2026-12-24) | — (same code; unit tests) | ✅ `phone-path/35` | ✅ `native-app/29` (private rooms, time measured) |
| J-TALK-10 | Someone whose storage is busy gets many Talks: each arrives, and is sent about once (2026-12-24) | — (unit `device-graph-sync`) | ✅ `phone-path/36` | ✅ `native-app/51` (1,300 Talks, time measured) |
| J-TALK-11 | 100 Talks over a slow line that breaks every 3 seconds all arrive, and each new connection is up within 6 s (2026-12-25) | — (unit `graph-sync-bad-line`) | ✅ `phone-path/37` | — |
| J-TALK-12 | How long a message and a Talk take between two phones: Wi-Fi, Wi-Fi Direct, mobile data, one on each (2026-12-25) | — | — | ✅ `native-app/58` (a measurement, in no gate) |
| J-TALK-13 | Two phones on one Wi-Fi network that has no internet: their Talks go over it, not over mobile data (2026-12-31) | — | — (unit `network-rank`) | ✅ `native-app/64` (bytes of each network counted) |
| J-TALK-14 | We exchange Talks while my phone is on mobile data; I come home and it joins the Wi-Fi: the exchange goes on over Wi-Fi by itself, no Talk is lost (2026-12-31) | ✅ `phone-path/51` (its browser part; the link looks for a path while in use) | ✅ `phone-path/51` (units `p2p-path-move`: from "mobile data" to Wi-Fi, `mobile-data-just-up`: dialling right after leaving a Wi-Fi) | ✅ `native-app/64` (Wi-Fi without internet, the same link), `native-app/65` (any phone with a SIM) |
| J-TALK-07 | Phone ↔ browser: Talk, match and DM, each side writing once; also with a browser that hides its address (2026-12-24) | — | ✅ `phone-path/24` (2026-11-29) | ✅ `native-app/62` (PH-1, 2026-12-26) |
| J-TALK-15 | A Talk lost on the way comes within seconds, while the other person goes on sending (2026-12-31) | ✅ `stage2-two-user/98-lost-talk` | — (same code; unit tests) | — (BUG-53 in the TODO list) |
| J-ANS-01 | Answer a Talk its author had corrected before sending it (2026-12-24), then delete my answer from Me: it leaves my Me tab at once; the author's device forgets it and withdraws our conversation ("They deleted their answer") | ✅ `stage2/99-delete-answer-journey` | ✅ `phone-path/11` | ✅ `native-app/44` |
| **Walk the graph (2026-12-25)** | | | | |
| J-WALK-01 | Statistics, a Talk's page, its replies, a person and a chat are each left in one step, by ‹ and by the browser's Back; the tabs stay in reach under a person and a chat | ✅ `stage1/97` | — (same page code) | — (the phone's Back key: not tried yet) |
| J-WALK-02 | Every number leads to exactly the answers, people or Talks it counts, and back; a Survey names nobody | ✅ `stage1/97b` | — (same page code) | — |
| J-WALK-03 | My Talk has one page: what I wrote, what came back, Edit in its top bar; an edit shows on it at once, an edited copy too | ✅ `stage1/97c`, `stage2/82` | — (same page code) | — |
| J-WALK-04 | An incoming row names its sender, and the name leads to them | ✅ `stage2/74` | — (same page code) | — |
| **Signed log (OPEN-108)** | | | | |
| J-GRAPH-01 | After an exchange each device's own event chain verifies and each holds the other's signed acknowledgement | ✅ `stage2/97` | ✅ `phone-path/12` | ✅ `native-app/37` (full sweep), `native-app/39` (standalone) |
| J-GRAPH-02 | One of my own events rewritten in the stopped device's store is reported after restart (first bad seq), never repaired | ✅ `stage2/97` | ✅ `phone-path/12` | ✅ `native-app/37` (full sweep), `native-app/39` (standalone) |
| J-GRAPH-03 | A leased domain intent survives host restart, is reclaimed once and exposes only aggregate diagnostics | ✅ `stage1/96` (shared and elected dedicated workers) | ✅ `phone-path/21` (embedded-node restart, 2026-11-29) | — |
| **Chat** | | | | |
| J-CHAT-01 | A message sent appears on the other person's screen | ✅ `stage2/09` | ✅ `phone-path/02` | ✅ `native-app/37` |
| J-CHAT-04 | Sending never makes anyone wait: own message at once, Send stays free, arrival within 2 s, even during a slow local save | ✅ `stage2/99-talk-match-chat-journey` | ✅ `phone-path/02` | ✅ `native-app/37` |
| J-CHAT-02 | Message to someone offline arrives when they come back | ✅ `cross-platform/x6`, `talks-matching/05` | ✅ `phone-path/16` (receiver's app and node stopped, OPEN-122), `phone-path/18` (sender's burst survives a restart), `phone-path/26` (sender killed outright after a burst to a stopped receiver; each message arrives once after both restart) | ✅ `native-app/13` (receiver offline, app running); ✅ `native-app/45` (receiver force-stopped, sender killed mid-burst, Wi-Fi off; P30 + C10 on 1.0.295 with the DM outbox, 2026-12-01) |
| J-CHAT-06 | A message written without a network goes out once there is one, and is unread for the other person although they wrote later (2026-12-26) | — (a browser asks the hub itself; `direct-p2p-conversation-transport` unit) | ✅ `phone-path/40` | ✅ `native-app/60` |
| J-CHAT-05 | After the direct connection of a chat broke, a message sent at once arrives once, and the chat is connected again within seconds (2026-12-25) | — (the phone is the slow side) | ✅ `phone-path/38` (who dials: both ways) | — |
| J-CHAT-07 | One of two linked people restarts the app and opens the chat: linked again within seconds, without a message (BUG-46, 2026-12-29) | ✅ `stage2/106` | — (same code; unit tests) | — |
| J-CHAT-03 | A sleeping phone is notified and the message is there on wake | — | — | ✅ `native-app/28` |
| **TechSupport** | | | | |
| J-KEYS-02 | A stranger who knows my user ID cannot change my name or picture, nor block for me; my own new name reaches the others (2026-12-30) | ◐ unit: `own-word`; integration: `own-word-routes` | ✅ `phone-path/49` | — |
| J-SUPPORT-01 | New user gets the signed greeting | ✅ `stage1/03` | ✅ `phone-path/06` | ✅ `native-app/44` (signature verified on each phone) |

| **Added 2026-11-26 (OPEN-121): features newer than this matrix** | | | | |
| J-AUTO-01..03 | Auto exchange: a Talk switched to Broadcast reaches people with no send step; *Auto* answers it; replies come back (OPEN-112) | ✅ `stage2/98` | ✅ `phone-path/14` | ✅ `native-app/42` |
| J-AUTO-04 | The app is closed; the phone's node takes a Talk in and its chatbot answers; the reopened app has the conversation (step 3, 2026-12-06) | — (browsers have no node) | ✅ `phone-path/27` | ✅ `native-app/48` (Android 14 and 16 with the app swiped away, 2026-12-24) |
| J-MARK-01 | A device without GPS carries the ✈ on its avatar for everybody; one with GPS only while it is somewhere else (2026-12-28) | ✅ `stage2/98-traveler-without-gps` | ✅ `phone-path/44` | — |
| J-MARK-02 | "👥 1" and "1 match" on my Talk lead to who answered it: 🤖 on the avatar if their chatbot did, none after an answer by hand, none in Nearby (2026-12-29) | ✅ `stage2/98-chatbot-mark-on-avatar` | — | — |
| J-AUTO-05 | Two phones with closed windows find each other when quiet hours end, and a Talk goes across (2026-12-23) | — (browsers have no node) | — | ✅ `native-app/53` (screens off, Doze forced; Android 14 and 16, 2026-12-24) |
| J-AUTO-06 | Someone matches her Talk while her app is away; she taps the phone's alert and sees that conversation, app still open behind or closed (2026-12-23); her icon then finds the same window (2026-12-24) | — (Android alert) | — | ✅ `native-app/55` |
| J-LOC-01 | Saving a quiet place brings the explanation up, "Not now" leaves it off, "Agree" switches it on (2026-12-27): with her app closed, someone reaches a quiet place and leaves the other person's Nearby list; in the next town they are back there; their own daily track shows the way; Android's "all the time" question is answered on its real page (2026-12-23); the other person did not switch it on, and their closed app asks for no location (2026-12-26) | — (browsers have no node) | — (unit `node-peer-host`) | ✅ `native-app/54` (Android 16; Android 14, 2026-12-27; Android 10 for the closed-app fix) |
| J-KILL-01 | Ten Talks made just before the app is killed are kept, and each arrives once (2026-12-23) | — (browsers have no node) | ✅ `phone-path/33` | ✅ `native-app/45` |
| J-FILE-01 | A Talk turned off gives its file to nobody, turned on gives it again, deleted removes it (2026-12-22) | ◐ `talks-matching/09-ipfs-auto-share` (sharing only) | ✅ `phone-path/31` | ✅ `native-app/60` (2026-12-26) |
| J-FILE-02 | The receiver's node is killed while a file arrives; restarted with the app closed, it gets the whole file (2026-12-22) | — (browsers have no node) | ✅ `phone-path/32` | ✅ `native-app/56` |
| J-FILE-03 | A browser and a phone-like node each save the file the other sent in chat | — | ✅ `phone-path/41` | — |
| J-TAGS-01 | Starter tags: each person likes some tags; everyone's Contacts list orders the others by tags in common, with the right counts | ✅ `stage5/starter-tags-similar-people`, `stage2/88` | ✅ `phone-path/15` (2 phones) | ✅ `native-app/43` (4 phones) |
| J-ROW-01 | Talks row gestures: ✕ / swipe left = Pass, tap / swipe right = Like, long-press selects; same on every row | ◐ `stage1/83-incoming-talk-gesture-actions` (own screen) | ✅ `phone-path/20` (finger swipes; the author gets the match, a Pass sends nothing) | ✅ `native-app/44` (CDP touch on the WebView) |
| J-LINK-01 | Link two devices of one person; both show the link; history moves; unlink supersedes | ✅ `stage1/71`, `stage2/73-identity-link-mutual`, `74-device-handoff-transfer`, `95-device-sync-continuous` | ✅ `phone-path/23` (two phones; unlink while one is off, 2026-11-29) | ✅ `cross-platform/x3` (website ↔ phone, in `test:android:full`) |
| J-DEAL-01 | Buy/sell Talks whose prices overlap match and open a deal conversation | ✅ `stage2/87`, `89`, `stage4/04` | ✅ `phone-path/22` (2026-11-29) | ✅ `native-app/61` (P30 + C10, 2026-12-26) |
| J-MAP-02 | An area I have looked at is shown again without the map service, also when it is out of reach; a new area is drawn as soon as there is a network; Erase takes the saved map with it (2026-12-31) | ✅ `stage1/100-saved-map` | — (same page code; unit `map-store`) | — (tried by hand) |
| J-MAP-03 | The map service is silent: Talks arrive all the same, and the list takes the map's place by itself, with the people on it (2026-12-31) | ✅ `stage2/107-no-map-no-matter` | — (same page code; unit `map-start`) | — (tried by hand) |
| J-MAP-01 | Map tab: Places and areas at the right spot; tap opens them | ✅ `mass/06`, `stage1/54-chatroom-tree-and-map`; tap on a Place → `stage2/99-place-journey` (2026-12-03) | ✅ `phone-path/01` (Place block; a web user taps it and enters, seen by the hub and the phone user, 2026-12-03) | ✅ `native-app/60` (a finger on a Place opens it, 2026-12-26) |
| J-DM-02 | A DM arriving elsewhere shows a toast that opens it; the inbox lists senders | ✅ `stage2/73-dm-arrival-toast-navigation`, `78-dm-inbox-affordance`, `stage3/79` | ✅ `phone-path/21` (2026-11-29) | ✅ `native-app/60` (a tap on the notice opens the chat, 2026-12-26) |
| J-SHELL-01 | Right after launch every tab and AppBar action responds within budget | ✅ `responsiveness/*` | ✅ `phone-path/10` (hung hub) | ✅ `native-app/41` |
| J-SHELL-02 | A phone or tablet turned on its side, with the keyboard open or in a window of another size: nothing lies under a bar, the field stays in sight, what is being typed stays (2026-12-30) | ✅ `platform-smoke/00` (the same sizes in three browsers), `stage1/100` (scrolled on, then the keyboard changes its height) | — (needs the Android shell) | ✅ `native-app/62` (all five test phones, 2026-12-30) |
| J-PERM-01 | Permissions asked in one batch; camera / files / location each work or degrade cleanly | — (needs the Android shell) | — | ✅ `native-app/36`, `26`, `35` |
| J-ERASE-01 | Erase this device: everything local is gone, after offering to sync first | ✅ `stage1/72` (also: the server no longer shows my answers, tags and card, 2027-01-01), `stage2/72-sync-before-erase` | ✅ `phone-path/23` (the same on the server; handoff to the other phone gates erase; erased phone gets a new identity, 2026-11-29; and lists none of the old person's Talks — the node's store was not wiped before 2026-12-03) | ✅ `native-app/18` (a Talk added before the erase is gone after, 2026-12-04) |
| J-ERASE-02 | "Erase my data, keep my ID": I start empty and am the same person to a friend nobody told; chats and Talks go on both ways, nothing of before comes back, whom I blocked stays blocked (FEAT-14, 2026-12-29) | ✅ `stage2/105` | ✅ `phone-path/47` | ✅ `native-app/18` (C10, 2026-12-29: key, ID and name stay, the Talk is gone, also after a restart) |
| J-KEYS-01 | A stranger who knows my user ID publishes other keys for it: what a friend writes still reaches me and opens only with mine, and the stranger does not learn that it waits (2026-12-30) | ◐ unit: `user-key-registry`, `user-key-id`, `peer-key-book`; integration: `mailbox-look` | ✅ `phone-path/49`, `phone-path/29` (another app on the phone) | — |
| J-SUPPORT-01 | The chat with TechSupport: nothing of it can be read on the hub, a stranger cannot write in TechSupport's name, it survives a restart and goes with an erase; answers arrive, also later (UI-45, 2026-12-29) | ✅ `stage1/06b`; with TechSupport's key `stage1/07`, `09`, `stage2/00l`–`00n` | ✅ `phone-path/48` | ◐ `native-app/08`, `09` (opt-in, need the key) |
| J-WEBKIT-01 | WebKit user: first start, Talk, match and chat through the UI, writing and answering | ✅ `browser-matrix/04` (with a Chromium peer, and WebKit ↔ WebKit through the hub's TURN relay with a local TURN server, 2026-12-03; `npm run test:e2e:mixed-browsers`, not in test:all) | — | — |
| J-WEBKIT-02 | WebKit opens and local controls respond while the hub is slow | ✅ `browser-matrix/05` (`npm run test:e2e:mixed-browsers`, 2026-12-26) | — | — |

The [Mobile Safari simulator runs](../../platforms/mobile/README.md#mobile-safari-journeys)
cover J-WEBKIT-01 with a native iOS peer and with a second Safari peer over TURN. They
cover J-WEBKIT-02 with the Places request held until Safari responds to its local controls.

### Gaps worth filling next (in order; OPEN-121, 2026-11-26)

The October list is done (J-START-04, J-PLACE-11/12, real-phone J-TALK-02/03, J-CHAT-01). Next,
cheapest first, each checked on the other user's side:

1. **Real phone:** ~~J-ANS-01, J-SUPPORT-01, J-PROFILE-01, J-ROW-01~~ (`native-app/44`, P30 +
   C10, 2026-11-28; journey bodies shared with `phone-path/06`, `11`, `20`).
2. **Phone path:** ~~J-AUTO-01..03, J-TAGS-01~~ (`phone-path/14`, `15`, 2026-11-26); ~~J-START-04~~ (`phone-path/17`), ~~J-CHAT-02~~ (`phone-path/16`, after OPEN-122), ~~J-NEARBY-02~~ (`phone-path/19`, 2026-11-28),
   ~~J-ROW-01~~ (`phone-path/20`).
3. **Web:** ~~J-PLACE-02..06~~ (`stage2/99`, shared journey `journeys/place-journey.ts`, 2026-11-28), ~~J-ANS-01~~
   (`stage2/99-delete-answer-journey`), ~~J-CHAT-04~~ (`stage2/99-talk-match-chat-journey`), 2026-11-28,
   the same journey bodies as the phone path and real phones.
4. **Phone runtime without UI:** the unit files themselves run on phones (200 files, 1,866 tests,
   2026-12-03; `docs/testing/android-core-test-plan.md`); what stays host-only is listed with a
   reason in `src/test/support/portable-jest/suites.json`.
5. ~~**WebKit:** a few key journeys (start, Talk + match, chat) as the iPhone stand-in~~ (`browser-matrix/04`;
   WebKit ↔ WebKit through TURN since 2026-12-03).

## Rules for new tests

1. **Assert on the other side.** A step one user takes is checked on another user's screen or in
   the hub's data (`hubListsPlace`, `hubRoomMembers`, `hubActiveRoomIds` in
   `tests/e2e/phone-path/phone-path-helpers.ts`), never only on the actor's screen.
2. **Every bug found on a device gets two tests:**
   - the smallest one that reproduces it (a unit or integration test at the layer that broke —
     e.g. `cid.test.ts` for no-WebCrypto hashing, `place-admission-timeouts.test.ts` for the
     timeout budget, `presence-durable-row.test.ts` for the Date write);
   - a journey that walks the user's steps to it, on the phone path if a phone was involved.
   Add the journey's row (or ✅) to the matrix above in the same commit, and name the bug in the
   spec header so the reason survives.
3. **Cover the empty and first-use states**: an empty room, a new user with no contacts, a Place
   nobody is in, no location.
4. **Never create a Place against www.iinpublic.com** in a test: Places are public and cannot be
   deleted. The phone path and the release smoke both run their own hub.
5. **A new button, row action or dialog must respond with the hub stalled.** The click sweep
   (`tests/e2e/responsiveness/02-click-sweep-stalled-hub.spec.ts`) covers it automatically if
   it is on a swept surface. Otherwise, add its surface to the sweep or a targeted test —
   `docs/testing/gui-responsiveness-test-plan.md`.

## Release smoke (before every Play upload)

```bash
NATIVE_APP_ANDROID_SERIALS=<serial1>,<serial2> npm run test:android:release-smoke -- --install
```

Builds `dist/`, optionally builds and installs the debug APK on the two named phones, runs the
phone-path journeys, then on real phones: fresh-install boot and Talk commit
(`native-app/05`, `07`) and the two-phone Place journey (`native-app/33`). About 15–25 minutes.
It **clears IinPublic app data** on the named phones — the phones are shared, so always name them.
`--plan` prints the steps without running them. A failure means: do not upload.

`npm run release` runs this as its step 6 (owner 2026-11-16), after the signed builds and before
anything is pushed or deployed: it installs the debug APK of the release commit on the two phones
named in `RELEASE_ANDROID_SERIALS` (env or `.env.local`) and skips phone-path (test:all ran it).
Preflight stops the release at once if those phones are not on adb; `--no-android` skips the step
with a warning.

Starter tags on 2–6 phones (`native-app/43`, not part of the smoke; three phones 2.4 minutes on 2026-12-26):
`E2E_REAL_ANDROID_STARTER_TAGS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b>,<c>,<d>`.

## Exploratory runs (weekly, or after a large UI change)

Scripts only find what someone thought to check. Once a week, run an agent session (or a person)
against a phone with this brief, and file what it finds as OPEN items:

> You are a new user on <phone>. Starting from a fresh install, try to: get placed in a room,
> find people near you, make a Place for a shop, find a Place someone else made, enter and leave
> rooms, write a Talk, answer one, chat with a match, block someone, change language, and restart
> the app. Tap every button you see at least once. Record each step that fails, takes more than
> 5 seconds, shows an error, or leaves you unsure what happened, with a screenshot and the time.

The phone WebView can be driven over CDP (debug builds; `adb forward tcp:<port>
localabstract:webview_devtools_remote_<pid>`). Keep the session's log in
`docs/testing/exploratory/<date>-<phone>.md`.

## Room-move timings on the phone path (OPEN-58)

Measured on the phone path with a local hub (the `[timing]` lines and test annotations); in
brackets, with 400 ms added to every hub call:

| Step | Before (2026-10-14) | After the OPEN-58 fixes |
|---|---|---|
| Create Place → creator inside | ~31 s (34 s) | ~9 s (12 s) |
| Enter a Place from the list | 7–16 s (10–19 s) | 4–7 s (7–10 s) |
| Return home | 5–6 s (6–7 s) | ~2 s (3 s) |

What was slow, and what fixed it:
- The room catalogue (`GET /api/chatrooms`, used by the one-Place-per-person check before a
  create) read Gun with the default 2 s wait / 3 s timeout, twice: 6 s on the hub, 10 s through a
  phone. Now short waits, and the phone reads its own and the hub's list in parallel.
- An empty room's member read ran three Gun reads one after another (~2.6 s), twice per Place
  entry. Now one parallel read (~0.6 s).
- The phone node also read its own member list during reserve and commit, then ignored it.
- Every join and leave read-modify-wrote `chatrooms/<id>/headcount`, which nothing reads (~2.5 s).
- A room move waited for the leave's server DELETE; it now runs in the background, and a later
  reserve or join of the same room waits for it.

On two real phones (P30 + PH-1, 1.0.150, LAN test hub, `native-app/33`): create → inside 9.1 s,
enter 6.1 s, return home 2.2 s, re-enter the empty Place 8.2 s.

The journeys allow 60 s per move so they test correctness; the timings are recorded on every run
so a regression shows up as a number.

The faster moves also exposed two real bugs, both fixed:
- A phone node never dropped hub members who had left, so an empty Place kept a phantom
  headcount (`ChatroomManager.dropRelayedMembers`).
- The app loaded the Place catalogue only at boot and after its own create, so a Place someone
  else made later dropped out of the list once it emptied (`placesMissingFromCatalogue`). The old
  ~10 s catalogue fetch had hidden this.
