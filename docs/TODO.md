# IinPublic TODO

Last reviewed 2026-12-25. All open work, in five categories:

1. [Bug fixes on existing features](#1-bug-fixes-on-existing-features)
2. [Test coverage and speed](#2-test-coverage-and-speed)
3. [GUI and layout](#3-gui-and-layout)
4. [New and deferred features](#4-new-and-deferred-features) (details in [FEATURE-TODO.md](FEATURE-TODO.md))
5. [iOS and other platforms](#5-ios-and-other-platforms)

Each item says only what is left. Measurements and earlier attempts are in the
[history](TODO-HISTORY.md), finished work in [completed.md](completed.md), steps only the owner can
do in [OWNER-TODO.md](OWNER-TODO.md), and requirements in
[the specification](specs/iinpublic-technical-specifications.md). The website and Android come first;
deferred items wait until the owner promotes them. Inside a category the most important item is first.

## Current status (2026-12-25)

| Where | Status |
|---|---|
| Google Play, Production | 1.0.388 live since 2026-12-22 in 12 countries; **1.0.395 sent for review 2026-12-23** (full rollout). Managed publishing is off, so it goes live once approved |
| Play store listing | en-US and zh-CN live; zh-TW drafted, not submitted |
| Closed testing (Alpha) / Internal testing | Alpha: 1.0.388 live since 2026-12-22. Internal: paused by the owner 2026-12-22 (can be resumed to try Google's build of a release) |
| iinpublic.com | **1.0.395 since 2026-12-23** (tag `v1.0.395`), with our own-key Android file in the downloads folder |
| Development (`dev.claude`, not pushed) | 1.0.453: Node searches and follows location with the window closed, match alerts, the simpler screens (1.0.413–1.0.424), a faster first Talk on mobile data, links kept through a room change, messages right after a network change, Talks over a line that keeps breaking, 1,300 Talks received faster, a chat connected again about 1 s after a break. The P30, PH-1, C10 and M10 have the debug build 1.0.451, the Honor FRD 1.0.440 |
| Release gate for 1.0.440 | Passed 2026-12-24 with zero failures: `test:all` 16.3 min, the five-phone sweep 34m51s and the mixed browsers ([record](completed.md#release-gate-1-0-440)). A change to the app needs a new run before a release |
| Release gate for 1.0.395 | `test:all` 17m48s and the five-phone sweep (65 of 65), zero failures; [idle night](completed.md#idle-night-2026-12-23) clean |

## 1. Bug fixes on existing features

### Active

- [ ] **BUG-1 — Android background service (D10).** Search, Talks, answers, files, DMs and alerts work with the
  window closed ([evidence](TODO-HISTORY.md#active-maintenance-queue--website-and-android-first)). Left:
  - [ ] A signed release build, and hours of real idle on battery (so far a few minutes of forced Doze).
  - Known limit: a phone that stops its WebView package (the M10 does, WebView Dev) stops the app with it, node included;
    Android starts it again minutes later ([seen 2026-12-24](completed.md#match-alert-lost-2026-12-24)).
- [ ] **BUG-4 — Idle cost (OPEN-124).** Down to about 5 % of a core on the P30 and 9 % on the Honor. Left: phones on one LAN
  pass on each other's signalling reads (42 a minute, each a disk read), and each connect opens a second attempt that
  is then replaced. The battery run is TEST-3.
  The relay no longer sends stored signalling frames again with every poll (1.0.451), one suspect for the ~60 MB in 15 idle
  minutes ([measurements](testing/android-transport-measurements.md)): measure again.
  A phone learns of a new connection by asking the hub (0.6 to 15 s apart). The hub could wake it for each such message over
  the long poll it already has for knocks, which would replace those requests. Needs a new hub, so with a release.
- [ ] **BUG-9 — Messages can show out of order.** They are ordered by the sender's clock, and two phones' clocks were 1.4 s apart
  ([seen 2026-12-25](testing/android-transport-measurements.md#travel-time)).
- [ ] **BUG-5 — Browser tabs.** Confirm overnight on the live site that an idle tab no longer grows (it held for 60
  minutes locally). Closing a tab abruptly still logs interrupted writes; check that nothing is lost.
- [ ] **BUG-6 — Location with the app closed.** Done in 1.0.400 ([record](completed.md#closed-app-location)). Left:
  - [ ] A real walk, and the battery and idle CPU cost over some hours with the daily track on, as it now is by default (so far
    moved with Android's test locations; GPS went off after 5 minutes lying still on the PH-1).
  - [ ] Walking away from a Place with the app closed: you leave it only when the app is opened again.
- [ ] **BUG-7 — Saved commands after a crash (architecture B).** Finish the audit of mailbox, Talk and Nearby commands. Old Talk
  and Nearby commands left in the journal can be deleted: no old data is supported (owner, 2026-12-23). Decide what to
  do with two pages that want different Nearby states. [Plan and evidence](TODO-HISTORY.md#detailed-architecture-reliability-plan)

### Watch — not reproduced lately, act only if seen again

- With 1,300 Talks the M10 once took 39 s to reopen after a cold start (December), and once 26 s to finish syncing while it was
  usable after 2.4 s (2026-12-25) ([BUG-3 is done](completed.md#many-talks-2026-12-25)).
- 1–4 of 20 public Talks missing when a link opens on a busy machine (November; retries were added since).
- The hub's "chain not yet supported" flood of 2026-11-30 (a console guard limits the damage).

### Known limit

- The FancyDay C10's system force-stops the app about 60 s after the screen goes off
  ([measured](completed.md#map-start) 2026-12-21). No fix found.

### Deferred

- [ ] **BUG-8 — Website and Play installs cannot replace each other (OPEN-115).** They have different signers; changing over
  needs an uninstall. The website offers our own signed file (owner, 2026-12-18).
- [ ] **BUG-10 — External security review of the transport (OPEN-25)** before peer forwarding on mobile data or BLE data is on by default.

## 2. Test coverage and speed

### Coverage

- [ ] **TEST-2 — Real-phone gaps** ([journey table](testing/journey-coverage.md)):
  - [ ] J-FILE-01/02 files withdrawn or cut off, J-TALK-07 phone ↔ browser Talk and DM, J-DEAL-01 deals, J-MAP-01 map taps,
    J-DM-02 opening a DM from its toast.
  - [ ] Specs 43, 44 and 45 (starter tags, gestures and profile, killed sender) are not in the full sweep.
  - [ ] Spec 39 should ask the node, not the hidden page, whether a background Talk arrived.
  - [ ] Erase while the hub is paused; keystore failure and retry on a packaged build; low storage; an interrupted index rebuild.
- [ ] **TEST-3 — Runs that need the owner:** walk and transit (OPEN-81), at least six unplugged hours with the screen off plus one
  active hour (OPEN-76). [Steps](OWNER-TODO.md#open-81-g7--walk-and-transit-field-qualification)
- [ ] **TEST-4 — Browser gaps.** File transfer between browsers and phones; J-NEARBY-05 (a real offline browser);
  slow or unreachable hub on WebKit. `test:e2e:mixed-browsers` is not part of `test:all`: run it on each candidate.

### Speed

- [ ] **TEST-5 — Android sweep in 10 minutes (OPEN-129).** 50 cases took 25m01s. Next: shorten the serial tail, overlap the
  sleeping-receiver case, stop repeating the Place setup. Done after three comparable passing runs within 10 minutes.
  [History](TODO-HISTORY.md#open-129)
- [ ] **TEST-6 — `test:all` in 15–17 minutes (OPEN-121).** 17m10s and 17m48s lately. The light phase sets the pace; most of its time is
  creating users. [History](TODO-HISTORY.md#open-121-android-speed)
- [ ] **TEST-7 — Prove which build was tested (architecture F).** Bind source, Android file and test report together, and refuse stale builds.

## 3. GUI and layout

- [ ] **UI-6 — Scrolling during a burst: what is left.** Contacts (1.0.420) and Me (1.0.422) keep the rows that did not
  change. Left: Contacts still computes its list every one to four seconds; find out what asks for it.
- [ ] **UI-8 — Layout review: what is left** ([done so far](completed.md#one-main-thing-2026-12-24)). Look at the wide layout on the
  tablet lying on its side.

### Walk the graph: every number leads on (owner review, 2026-12-25)

The GUI is a way to walk the graph: each page shows one default list and leads to the two or three things wanted next; every
total leads to what it counts; no page needs several steps back to leave. The links between the lists work, the statistics
mostly lead nowhere ([the review, page by page](design/graph-traversal-audit.md#second-review-2026-12-25)).
No new buttons inside views.

Done: UI-18 and BUG-12 ([completed](completed.md#no-dead-ends-2026-12-25)), UI-19 ([completed](completed.md#numbers-lead-on-2026-12-25)),
UI-20 ([completed](completed.md#who-and-what-2026-12-25)), UI-21 ([completed](completed.md#one-page-per-talk-2026-12-25)).

- [ ] Try the Back key and the room for the keyboard on real phones (UI-18 was checked in the browser only).

### The owner's review of the 70 views (2026-12-25)

The sheet with the owner's verdicts and comments: `assets/screenshots/views-1.0.458/IinPublic-70-views-reviewed.numbers`. View and finding
numbers below are the numbers in that sheet.

- [ ] **UI-22 — The map fits the people (view 1).** It opens on the smallest area that holds everyone up to the room limit, with me in the
  middle; the ◎ button does the same. People inside the smallest area that may be shown stand on its border; people farther away stand at their
  coarse point. Several people at one point are one larger icon with their number, drawn again at every zoom. While fewer people are online than
  the room limit, the first 498 people seen stay on the map, online or not; at the limit this stops.
- [ ] **UI-23 — Me is a list of questions and answers (view 4, finding 18).** One row for each question I answered, not one for each Talk. A
  three-question Talk gives three rows. Each row links to its Talk, or to every Talk that asks the same question. Two different answers to the
  same question are two rows, each with its own Talk. A tag is its own question. No Talk types here. The My Answers dialog goes; 🤖/✋ and
  Delete move to the row (43).
- [ ] **UI-24 — One word: Place (views 6, 44).** "Chatroom" and "room" become "Place". By default I search the whole map by location; inside a
  Place the search covers only that Place.
- [ ] **UI-25 — A tidy person page (view 8).** One way to write a message, no large button; sending leads to the chat.
- [ ] **UI-26 — Profile (view 15, finding 23).** Photo buttons in one row, short words, "Profile" once, less empty space; photo and languages are
  set in one place only.
- [ ] **UI-27 — Languages (view 17).** App language stays; profile and Talk languages become one list of several, with one default. English and
  Chinese only for now.
- [ ] **UI-28 — Content filters (view 19).** Blocked words ignore capitals; types in one row: tag, flow, survey, route.
- [ ] **UI-29 — Quiet places and times (view 20).** A setting of its own: where and when not to use the app. The two times in one row.
- [ ] **UI-30 — Sending to chosen people (views 37, 41, finding 21).** Only for Talks with Broadcast off: to one person by a long press on 📤, or to
  a group of relations. No picking of single people for a group.
- [ ] **UI-31 — Nickname and relations (view 38, finding 22).** My nickname for a person shows wherever their stage name would. Block only in ⋯.
  Relations and credit need browser tests, the numbers on the Credit page too (view 21).
- [ ] **UI-32 — Other files open in their own app (view 10)**, after a warning that one leaves IinPublic. Photos stay in the app.
- [ ] **UI-33 — Agreed findings:** no "Back" button in a Place's history (15); the menu opens Linked devices and Erase device directly (16); my
  star opens Me (17); one behaviour for every dot (19); ✉ leads to the chat (20); counts are links (24); the introduction in the app's color (25);
  one place icon in a Talk row (26); one width for dialogs (27); "Build your digital you" (view 29).
- [ ] **UI-34 — The same colors everywhere (view 16).** Review every view, button, shape and icon; suggest rules to the owner first.
- [ ] **UI-35 — Questions to answer:** can the first TechSupport build a team (view 66); is the ✈ on my star when I travel (view 69); Contacts is
  marked "Change" without a comment (view 2): ask the owner.
- [ ] **UI-36 — Better matching of blocked words (later, view 19).** Beyond capitals: spaced, repeated or replaced letters ("f.u.c.k", "fuuck",
  "sh1t"), and word forms, without hiding innocent words.

### Simpler screens — started (owner, 2026-12-23)

The app should be simple to look at and rich underneath. The graph keeps every fact; a page shows the one thing most
useful there, and the rest is one tap away. Done: UI-10 to UI-13 ([completed](completed.md#simpler-talks-rows-2026-12-23)),
UI-16 and UI-17 ([completed](completed.md#answer-and-create-2026-12-23)), UI-15 with UI-5
([completed](completed.md#status-bar-2026-12-24)), UI-9 ([completed](completed.md#one-main-thing-2026-12-24)), UI-14
([completed](completed.md#talk-groups-2026-12-24)). The tag tree (FEAT-11) is dropped: groups are private folders instead.

Tests that touch these controls: 13 files read the status text, 12 use the Broadcast box, 5 the ♡.

## 4. New and deferred features

Details, plans and progress are in [FEATURE-TODO.md](FEATURE-TODO.md).

### In progress

- [ ] **FEAT-2 — [Recent-activity figures](FEATURE-TODO.md#feature-open-123) (OPEN-123, owner priority).** Left: large histories, and the Me view still reads everything.
- [ ] **FEAT-3 — [Daily location tracks](FEATURE-TODO.md#feature-open-127) (OPEN-127).** Left: checks on phones and the location disclosures.
- [ ] **FEAT-4 — [Match-collection outings](FEATURE-TODO.md#feature-open-81) (OPEN-81).** Left: cold start and abuse rules; the walk is TEST-3.
- [ ] **FEAT-5 — [Precise location to one contact](FEATURE-TODO.md#feature-deferred-04) (DEFERRED-04).** Left: device permission and recovery after a restart.
- [ ] **FEAT-6 — [Statistics review](FEATURE-TODO.md#feature-open-128) (OPEN-128).** Left: agree what is counted; test with 300 Talks and 500 people;
  and the owner's question of 2026-12-23, [do we record enough, and combine it well?](FEATURE-TODO.md#open-128-enough)
- [ ] **FEAT-7 — [Starter Talks and first run without typing](FEATURE-TODO.md#feature-deferred-13) (DEFERRED-13, DRAFT-OPEN-82).**
- [ ] **FEAT-8 — [Reviews after a coupon](FEATURE-TODO.md#feature-draft-open-84) (DRAFT-OPEN-84).** Only the survey template exists.
- [ ] **FEAT-9 — [Moving to a new phone and two-device sync](FEATURE-TODO.md#feature-wp5) (WP5).** Left: new keys after unlink, safe erase of the old phone.

### New — not now (waits until the owner starts it)

- [ ] **FEAT-10 — [My trail: replay my day on the map](FEATURE-TODO.md#feature-open-130) (OPEN-130, owner, 2026-12-23).** Optional, like a hiking
  or biking tracker, and only for myself: a whole day of my past track plays as an animation, with figures along the way, such as how
  many Talks were exchanged at a place.

### Promoted, not started, and deferred

See the [feature list](FEATURE-TODO.md#feature-list-by-status).

## 5. iOS and other platforms

All deferred by the owner. The hardware and access they need are in the
[owner list](OWNER-TODO.md#access-hardware-and-external-review--deferred).

- [ ] **PLAT-1 — iPhone app (OPEN-21).** Build an iOS shell with automated tests. It is the first step for the other iPhone items.
  Deferred again by the owner 2026-12-25. When it starts: the website in the simulator's Safari, then the shell in the simulator
  (its Node runtime is missing here, and it has no location permission text). Buy an iPhone (12 or newer, for Wi-Fi Aware) only once
  the shell exchanges a Talk there.
- [ ] **PLAT-2 — iPhone key storage (OPEN-26).** The Keychain code passes its checks on a Mac; run it inside the iOS shell. Windows and
  Linux need a reviewed key store. An external review follows.
- [ ] **PLAT-3 — iPhone ↔ Android without internet (OPEN-22).** Test Apple Wi-Fi Aware on real phones.
- [ ] **PLAT-4 — Official-app proof on iPhone (iOS part of [WP7](FEATURE-TODO.md#feature-wp7)).**
- [ ] **PLAT-5 — Windows app (OPEN-07).** Sign the installer and the installed program.
- [ ] **PLAT-6 — macOS and Windows releases.** Builds and checks are paused; browser and Android come first.
- [ ] **PLAT-7 — Ubuntu WebKit tests (OPEN-10).** Needs system packages installed by the host's administrator.
- [ ] **PLAT-8 — Automatic test machines (OPEN-12)** for Mac, Windows and Ubuntu.
- [ ] **PLAT-9 — Device certification list (OPEN-24).** At least two iPhones, two Android phones and one desktop.
- [ ] **PLAT-10 — React Native / Expo (DEFERRED-10).** Only with its own owner and budget.

[Records](TODO-HISTORY.md#deferred-maintenance-release-and-infrastructure-issues)

## Release plan

Scope: the Android app and the website. iinpublic.com and the five phones always get the latest version;
Google Play follows more slowly. Record commit, version, build type, skips and reports for each result.

1. **Before a release.** Fix or explicitly accept the BUG items that touch the release. Run the whole gate: `test:all`,
   the full Android sweep and `test:e2e:mixed-browsers`, zero failures, otherwise fix and repeat all. Check that an update from the
   version on Play keeps identity and data, and that the privacy page, permissions, Play listing and Data
   safety match the build ([details](FEATURE-TODO.md#feature-open-127)).
2. **Release, with the owner's go.** Follow the [deployment guide](guides/DEPLOY_PRODUCTION.md). `npm run release` runs the tests, bumps the
   version, builds signed files, pushes and updates the live website. Check that the previous website can be restored.
   Upload the matching file to Play by hand.
3. **After it.** Look at service health, crashes, failed deliveries and battery feedback after 1, 24 and 72 hours. On a
   blocker, restore the last good website and send phones a corrected build with a higher version code.

## Verification rules

1. Put E2E specs in the lowest stage with enough users and add a companion `.md` explanation.
2. Assert durable state or stable UI signals, not transient toasts.
3. If a test exposes a product bug, fix the product rather than weakening the assertion.
4. Check platform availability before installation, build, or test work.
5. Move completed work to `docs/completed.md` immediately and retain its validation evidence. Never reuse an id.
6. Check that the phones are free before any physical test, and name the ones whose app data will be cleared.

## Nightly jobs

- `npm run health`
- `npm run test:e2e:parallel`
- `npm run test:e2e:heavy`
- `npm run test:e2e:mesh`
