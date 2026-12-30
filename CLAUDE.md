# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development
npm run dev                    # clean DB, browser boots as an ordinary user (headcount 2: dev user + built-in TechSupport); web (webpack, port 3001) + server (tsx watch, port 8080)
npm run dev:run                # web + server WITHOUT reset (internal base for dev/dev:multi)
npm run dev:stage-empty        # alias of dev (clean DB, ordinary user + built-in TechSupport)
npm run dev:stage-user1        # dev with a pre-seeded single user (IINPUBLIC_STAGE_SEED=user1)
npm run dev:stage-user2-match  # two users with a pre-existing match
npm run dev:stage-user3-network # three-user network scenario
npm run dev:web                # webpack dev server only
npm run dev:server             # Express/Gun server only (hot-reload via tsx)
npm run dev:techsupport        # boot the web client AS TechSupport (real DM-key signing) against an already-running dev server — run `npm run dev` in another terminal first

# Build
npm run build:web              # webpack production bundle
npm run build:server           # tsc compile to dist/
npm run health                 # type-check + lint + unit + integration + both builds

# Type checking + lint
npm run test:type              # tsc --noEmit
npm run lint                   # eslint src/**/*.ts
npm run lint:fix

# Unit/integration tests (Jest, src/test/)
npm test                       # all Jest tests
npm run test:unit              # src/test/unit/ only
npm run test:integration       # src/test/integration/ only
npm run test:watch
npm run test:coverage

# E2E tests (Playwright, tests/e2e/)
npm run test:e2e               # build:server + full Playwright suite
npm run test:e2e:talks-matching  # talks-matching/ subset only
# Run a single spec:
npx playwright test tests/e2e/talks-matching/12-two-responders-partial-match.spec.ts
# Parallel workers (faster, isolated Gun servers per worker):
PW_WORKERS=4 npm run test:e2e
# Full suite, 20 workers, 10 min/test timeout (see playwright.config.ts):
npm run test:e2e:parallel
# Slow-motion for human watching:
PW_SLOW_MO=500 npm run test:e2e
# Journeys through phone-like embedded nodes (the Android route: relay, no WebCrypto):
npm run test:e2e:phone-path            # :slow-hub adds 400 ms per hub call
# Pre-upload smoke on two real phones (clears their app data — name them):
NATIVE_APP_ANDROID_SERIALS=<s1>,<s2> npm run test:android:release-smoke
```

Use-case coverage (web / phone path / real phone) and the rules for new tests — assert on the
other user's side; every bug found on a device gets a unit test plus a journey — live in
`docs/testing/journey-coverage.md`.

`npm run test:e2e` always runs `build:server` first — the Playwright config starts `dist/server/server/index.js`, not `src/`. After server changes, the build must happen before running E2E.

## Architecture

### Three-layer structure

```
src/shared/   — domain types, match engine, location, reputation (used by both server and web)
src/core/     — the device core (OPEN-91): the user's data as Gun collections and the app's rules
                (delivery, answering, chatbot, matching, conversations, Nearby, the mesh protocol)
src/server/   — Express + Socket.IO + Gun server; owns talk delivery, user management, stats
src/web/      — Webpack SPA; vanilla TypeScript + Gun client; no framework
```

`src/core/` imports only `src/core/` and `src/shared/` and uses no page globals
(`src/test/unit/core-boundary.test.ts`); stores, transports and SEA are passed in
(`src/core/ports.ts`). The GUI reads core collections through in-memory views
(`src/web/services/core-views.ts`, `exchange-view.ts`); e2e specs read them with
`window.__iinpublic_collection('<name>')` / `__iinpublic_exchanges()` and edit them with
`__iinpublic_collection_edit`. Smaller app data goes through `appStorage` (core collection
`appData`) and settings through `settingsStorage` (`settings`, with a localStorage start-up copy) —
both in `src/web/services/core-storage.ts`; do not add new `localStorage` keys. A spec that turns a
setting off by deleting it must remove it through `__iinpublic_collection_edit('settings', …)` too.
Design: `docs/design/device-core-architecture.md`.

### Data layer: Gun.js (P2P graph DB)

All persistence goes through [Gun.js](https://gun.eco/). The server has a `GunService` (server-side wrapper) and the browser has a `WebGunService`. Both write/read the same shared graph via HTTP relay. Key Gun paths:

- `users/<id>` — public user record
- `user-public-profile/<id>` — headshot + languages + profile JSON
- `user-talk-filters/<id>` — serialized `TalkIntakeFilters`
- `user-blocks/<blockerId>/<targetId>` / `user-blocked-by/<targetId>/<blockerId>` — block graph
- `talks/<id>` — talk definition + responses + stats
- Incoming talk rows (`IncomingTalkClusterWire`, `src/shared/peer-talk-delivery.ts`: one row per
  Talk content with a `senders` map) are built from device-graph arrivals the app accepted
  (`src/core/device-graph/sync/incoming-list.ts`, core request `graph.incoming`); nothing is stored
  but `ix/shown/<talkId>` (OPEN-106 step 2e)
- **Nearby is a personal list, not a room** (`docs/design/nearby-and-place-chatrooms.md` §3.7): each phone keeps the `C` people nearest to it (signed cards, `src/shared/nearby-v3-*.ts`), found through the hub's introductions (`POST /api/nearby/v3/introductions`, `NearbyV3Hub`) and card gossip over the mesh (`nearby-gossip` frames, `src/web/services/nearby-v3-*.ts`). Its scope id is `nearby-v3` (`NEARBY_V3_ROOM_ID`): no hub roster, no membership writes, no chat. `C` = `CONFIG.CHATROOM_MAX_CAPACITY` (498 release / 3 local debug, signed-manifest `chatroomCapacity` wins), also a Place's seat limit. E2E knob: `?e2e_capacity=`; `window.__test_location = 'none'` boots a GPS-less device
- `conversations/<id>` / `users/<id>/conversations/<convId>` — conversation records
- `talkAnswerTemplateByUser/<userId>/<identityKey>` — cached answer templates for chatbot auto-reply

**Gun.js quirks to know:**
- Gun cannot store nested arrays; use `questionsJson` (serialized) alongside `questions` arrays.
- Talks arrive over graph links into the receiver's device graph; there is no server-side map and
  no `GET /api/incoming-talks` endpoint (removed with star-delivery, `src/shared/p2p-runtime.ts:12`).
  The incoming list shows at most `DEFAULT_INCOMING_TALK_CLUSTER_MAX_SLOTS` rows, newest first.
  **Wire audit** (`tests/e2e/talks-matching/09-talk-content-not-on-hub-wire.spec.ts`): owner Talk
  repositories and incoming clusters are owner-private records in the core worker's Gun, and the
  spec asserts no Talk plaintext reaches the hub, and no private soul (`local/`, `pairs/`,
  `deliveryJournal/`, `device-local/`, `users/<pub>/private/…`) is sent to it. Since OPEN-91 P6 the
  worker's Gun is the page's only Gun (the page uses `RemoteGun` over `postMessage`; `?pageGun=1`
  restores a page Gun) and peers with the hub behind the sharing policy
  (`src/core/sharing-policy.ts`: the `out` chain and the mesh's `say`, acks stripped to a status);
  the sender's response copy and delivery journal live in the device core (`src/core/delivery.ts`)
  — `docs/design/data-sharing-privacy-rules.md`.
- Cross-worker disk races in `clearGunDatabases()` are a known flakiness source — servers run `E2E_GUN_MEMORY_ONLY=1` so disk clears are not required.

### Server: `src/server/`

Entry: `src/server/index.ts` — `IinPublicServer` class wires all services and routes.

Services:
- `GunService` — low-level Gun read/write (get/put/getPath/putPath)
- `UserService` — user CRUD, blocks, age-verify, talk filters
- `TalkService` — talk CRUD, broadcast
- `ChatroomManager` — room join/leave, member counts (Socket.IO)
- `ReputationService` — reputation aggregation

Route modules (all in `src/server/routes/`):
- `talk-delivery-routes.ts` — `POST /api/talks/:id/received` (the critical path: filters, match, fanout, stats)
- `talk-routes.ts` — CRUD for talk definitions
- `user-routes.ts` — user profile, blocks, age-verify
- `chatroom-routes.ts` — room membership
- `stats-routes.ts` — survey analytics
- `peer-routes.ts` — peer detail view (exchanged talks, block status)
- `system-routes.ts` — `/api/test/clear-database` (E2E only), `/health`

**Talk delivery flow** (`POST /api/talks/:id/received`):
1. Load talk data from body or Gun graph
2. `getUserDeliveryContext` — check receiver's `talkFilters` + `ageVerified`
3. `filterReasonsForTalk` — returns array of rejection reasons (`age_gate`, `language`, etc.)
4. If not filtered: `upsertIncomingTalkForUser` (server Map + Gun mirror)
5. On answer submit: `fanoutResponseToSenders` → `checkIfMatch` → create conversation if match
6. `recordTalkStatsResponse` — updates in-memory stats indices + Gun mirrors

### Web client: `src/web/`

Entry: `src/web/index.ts` → `WebApp` → `IinPublicApp` (`src/web/app/app.ts`).

`IinPublicApp` is the app controller: it creates all services, initializes Gun, joins a chatroom, sets up event handlers between `UIManager` and services, then shows the UI.

**Event-driven UI pattern:** `UIManager` extends `EventEmitter`. UI actions emit named events (e.g. `'submitPeerReview'`, `'vouchAgeVerified'`, `'createTalk'`). `app.ts` listens and calls the appropriate service. Adding a new feature means:
1. Emit the event from `UIManager` (or a view function it calls)
2. Handle the event in `app.ts`
3. Call the relevant `Web*Service` method

Services (all in `src/web/services/`):
- `WebGunService` — Gun init, keypair/SEA auth, read/write
- `WebUserService` — user create/update, blocks, age-verify, private encrypted profile data
- `WebTalkService` — create/broadcast/list talks (REST + Gun)
- `WebChatroomService` — join/leave rooms, member count subscriptions
- `WebConversationService` — conversation list, message sync

UI modules (all in `src/web/ui/`):
- `ui-manager.ts` — coordinates all views, renders tabs (chatrooms / talks / me), emits events
- `talk-editor-dialog.ts` — talk creation/edit form
- `talk-response-dialog.ts` — answering an incoming talk
- `contacts-view.ts` — contacts list + relationship/detail modal
- `answers-view.ts` — past answers/profile Q&A
- `user-detail-view.ts` — peer detail overlay

### Shared domain: `src/shared/`

- `types.ts` — all core interfaces (`User`, `Talk`, `Reputation`, `KnownPerson`, etc.)
- `talk-engine.ts` — `checkIfMatch` / `checkIfIgnore` (used by both server and browser)
- `reputation.ts` — `ReputationManager.updateReputation(rep, eventType, value?)`
- `talk-content-id.ts` — `buildTalkIdentityKey` / `computeTalkIdFromTalkData` (content-hash dedup)
- `chatroom-hierarchy.ts` — static named place tree; no longer rooms in the UI or routing, only the city-name source for tile/grid titles ("📍 Around San Diego")
- `room-tiles.ts` — the geometric tile grid; Places are listed under their anchor cell's L4 tile
- `talk-intake-filters.ts` — `talkPassesIntakeFilters` (delivery-time filter predicate)
- `location.ts` — `LocationPrivacy.blurLocation` / `getCurrentLocation`

### Talk types

Four talk types share the same `Talk` struct but behave differently:
- **flow** — directed graph of questions; last answer's `isMatch`/`isIgnore` flag determines outcome
- **tag** — checkbox list; checked items are `isMatch`, unchecked are `isIgnore`
- **survey** — no match/ignore; all answers collected for stats
- **route** — DAG with `next` pointers between questions; ends on a terminal node

### Direct P2P conversation transport

Ordinary post-match DMs use `DirectP2PConversationTransport` **only** — no star/relay fallback (P2P-messaging Phase 1, spec §19.4). On send, the message is written to local Gun (`conversations/.../messages`, via the Gun store) and then notified to the peer over the WebRTC DataChannel; on receive, the peer's update is applied to the receiver's local Gun and the UI reads from a Gun subscription. Gun-on-device is the source of truth; WebRTC is notify/sync only. `createConversationTransportDiagnostics` reports `availableModes: ['direct-p2p'], fallback: null`. The chat with TechSupport goes as signed letters through the encrypted mailbox, with no copy on the server (spec §19.7, `support-mail-service.ts`). `ResilientConversationTransport` (direct → server-relay → star-gun) and the relay/star classes remain in-tree but are **not wired by default** — reserved for an optional, off-by-default ephemeral server-relay forward (decision A) and for unit coverage. The web app syncs transport mode from `GET /api/debug/storage` flags at boot.

- Helpers: `tests/e2e/helpers/p2p-transport-e2e.ts` (`P2P_E2E_TIMEOUT_MS=10s`), `tests/e2e/helpers/webrtc-chromium.ts`
- Runtime WebRTC connect timeout: `P2P_WEBRTC_CONNECT_TIMEOUT_MS` (10s) in `p2p-webrtc-session.ts`

### E2E test infrastructure

Tests live in `tests/e2e/`. Each spec has a companion `.md` with a plain-English description.

**Parallel isolation:** each Playwright worker gets its own Gun server on `8080+N` and webpack dev server on `3001+N`. `parallelSlot()` in `helpers/ports.ts` maps a worker to its port pair. Run `PW_WORKERS=N` to enable.

**Key helpers** (`tests/e2e/helpers/`):
- `timing.ts` — `afterSync()` (200 ms), `afterAction()` (100 ms), `afterLoad()` (300 ms) in the default short mode; prefer waiting for the condition itself (`expect.poll`, a locator) over any fixed wait (OPEN-121)
- `talks-matching-flow.ts` — `bootstrapUser`, `openIncomingTalkModal`, `waitForResponseModalClosed`, `resetTalksMatchingSession`, `finalCleanupPages`
- `talks-matching-browsers.ts` — `launchThreeBrowsers` / `shutdownThreeBrowsers`
- `clear-database.ts` — `clearGunDatabases()` (in-memory server clear via `POST /api/test/clear-database` + per-worker radata clear)
- `ports.ts` — `gunBaseURL()`, `webAppURLStableChatroom()`, `parallelSlot()`
- `fixtures.ts` — `e2eWorkerSlot` fixture that sets `parallelSlotOverride` before `beforeAll` runs

**Durable assertion patterns:** Prefer `#status-bar-text` (persists while tab is shown) and `.conversation-list-item` (from localStorage) over ephemeral toast notifications for match/mismatch assertions. `waitForTabActive(page, tabName)` is the reliable signal that navigation + Gun sync completed.

**Age verification threshold:** `AGE_VERIFICATION_THRESHOLD = 3`. On a test hub (`E2E_GUN_MEMORY_ONLY=1`, no other has the route) call `POST /api/users/:id/age-verify` three times to flip `ageVerified` to `true`; the app itself sends signed marks (`src/shared/person-mark.ts`).

### Dev stage seeds

`src/web/dev-stage-seeds.ts` contains seed functions keyed by `IINPUBLIC_STAGE_SEED`:
- `stage-zero` / `empty` — clean DB; browser boots as an ordinary user (headcount 2: dev user +
  built-in TechSupport, provided by the relay boot seed and the client's compiled-constant floor,
  K1). To act *as* TechSupport with a real signing identity, run `npm run dev:techsupport` (K3)
  against the running server instead.
- `multi` — dev:multi only: clean DB, ordinary browser users; TechSupport seeded server-side
- `user1` — one user with profile
- `user2-match` — two users with a pre-existing match conversation
- `user3-network` — three-user social graph

## Key invariants

- **No extra buttons inside views (owner hard rule, 2026-11-09).** Actions go in the AppBar (right
  zone or `⋯`), or on a tap of something already shown (a row, the status line). Never add a card or
  section with its own buttons in the middle of a list or page. Spec §1 "One top bar per screen".
  One exception (owner, 2026-11-21): each Talks row carries a single small ✕ (Pass; undo on my own
  row), nothing more. Row gestures are the same on every row: swipe left / ✕ = Pass, tap / swipe
  right / swipe down = Like (a Flow/Survey/Route opens to answer), long-press = select for ✕ ♡ 📌
  (`src/web/ui/talks-row-gestures.ts`, `actOnTalkRow` in `talks-list-view.ts`).

- **Match logic is in `src/shared/talk-engine.ts`** — never duplicate it in routes or UI.
- **TechSupport is the built-in first user and counts as exactly 1 in every headcount** (status bar, room badges) — see spec `docs/specs/iinpublic-technical-specifications.md` §19.7.1 (merged from the former `docs/design/techsupport-bootstrap-contract.md`, now in `docs/archive/consolidated-2026-07-29/`).
- **Incoming-talk rows are device-side only, no server map** — built from the receiver's device
  graph arrivals (`src/core/device-graph/sync/incoming-list.ts`); Talk bodies are read from the
  graph (`graph.talkBody`), never stored again.
- **Private user data is SEA-encrypted** — `WebUserService.putPrivateUserData` writes `blockedUserIds`, `knownPeople`, `talkFilters` under the Gun user keypair. The server cannot read these; server-side user ops use Gun public paths only.
- **Other people's keys have one memory**, `src/core/peer-key-book.ts` (page: `gunService.peerKeys`; phone node: `peerKeys`). Never keep a peer's `pub`/`epub` in a map of your own, and never let a key that came along with a message replace a known one (spec §19.13.2).
- **What a person says about themselves is signed** (`src/shared/own-word.ts`: the public record, a block):
  `WebUserService` signs, the hub and the nodes check (`own-word-book.ts`, `user-key-guard.ts`). Never write
  another person's `users/<id>` or a new field of mine past it; tests speak for a user through
  `tests/e2e/helpers/own-word.ts`.
- **A look into a mailbox is signed** (`src/shared/mailbox-look.ts`); tests see what waits on the hub through `tests/e2e/helpers/hub-mailbox.ts`, never with a plain `GET /api/mailbox/:id`.
- **`ContactsViewDeps`** must include every function deps object passed to contacts-view rendering; there are three call sites in `ui-manager.ts` (~lines 873, 890, 908).
