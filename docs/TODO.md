# IinPublic TODO

Last reviewed 2026-12-23. All open work, in five categories:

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

## Current status (2026-12-23)

| Where | Status |
|---|---|
| Google Play, Production | 1.0.388 live since 2026-12-22 in 12 countries; **1.0.395 sent for review 2026-12-23** (full rollout). Managed publishing is off, so it goes live once approved |
| Play store listing | en-US and zh-CN live; zh-TW drafted, not submitted |
| Closed testing (Alpha) / Internal testing | Alpha: 1.0.388 live since 2026-12-22. Internal: paused by the owner 2026-12-22 (can be resumed to try Google's build of a release) |
| iinpublic.com and the five phones | **1.0.395 since 2026-12-23** (tag `v1.0.395`), with our own-key Android file in the downloads folder |
| Development (`dev.claude`, not pushed) | 1.0.412: Node searches and follows location with the window closed, match alerts, the new Talk look. P30, PH-1, FRD and M10 have it as a debug build; the full release gate has not run on it |
| Release gate for 1.0.395 | `test:all` 17m48s and the five-phone sweep (65 of 65), zero failures; [idle night](completed.md#idle-night-2026-12-23) clean |

## 1. Bug fixes on existing features

### Active

- [ ] **BUG-1 — Android background service (D10).** Search, Talks, answers, files, DMs and alerts work with the
  window closed ([evidence](TODO-HISTORY.md#active-maintenance-queue--website-and-android-first)). Left:
  - [ ] A signed release build, and hours of real idle on battery (so far a few minutes of forced Doze).
  - [ ] Android 11 and newer with the app swiped away.
  - [ ] A shared file cut off on real phones (passes on simulated phones, `phone-path/32`).
  - [ ] A power cut can lose the last writes: the journal is not forced to disk.
  - [ ] An answer sent, saved again unsent, then sent anew and deleted stays in the author's question index.
- [ ] **BUG-2 — First Talk on mobile data is slow (OPEN-126).** 12 of 12 runs passed on 1.0.396, but the first Talk
  takes 9 s (median; up to 20 s) and the next ones about 1 s. Find what it waits for. Then repeat with a Wi-Fi
  handoff, a locked screen and a restart. Also recheck the
  older relay-to-relay links that stayed `checking`.
- [ ] **BUG-3 — Storage with many Talks.** With 1,300 received Talks: the M10 once took 39 s to reopen after a
  cold start, and the PH-1 took 619 s to receive them, not 350 s. Gun also never frees records it has read from
  memory, so a very large store needs eviction.
- [ ] **BUG-4 — Idle cost (OPEN-124).** Down to about 5 % of a core on the P30 and 9 % on the Honor. Left: phones on one LAN
  pass on each other's signalling reads (42 a minute, each a disk read), and each connect opens a second attempt that
  is then replaced. The battery run is TEST-3.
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

- [ ] **TEST-1 — Release gate for 1.0.403.** `test:all` and the five-phone sweep have not run since 1.0.395.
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

- [ ] **UI-2 — Android notifications look generic.** They use Android's stock chat and Bluetooth icons, not ours, and follow the phone's
  language even if another language is chosen in the app.
- [ ] **UI-3 — Toasts cover what is under them.** On Talks the top row cannot be swiped until the toast fades. When several tags
  match at once, a stack of them also hides the top of an open window (Statistics, the Talk editor; seen on the P30, 1.0.412).
- [ ] **UI-5 — Narrow phones (390 px).** The headcount is cut on Me ("0 nearby · 1 on…") and has no room in Settings. Left as is on
  2026-11-24; solve it with UI-15.
- [ ] **UI-6 — Scrolling during a burst.** Contacts and Me redraw as exchanges arrive. Check on a phone that this does not disturb
  someone scrolling.
- [ ] **UI-7 — Talk templates are hard to find again** once the Talks list is no longer empty (part of DEFERRED-13).
- [ ] **UI-8 — Layout review, what is left.** The review and most of its fixes are done
  ([completed](completed.md#gui-review-2026-12-23)). Left: the Place page ("1 visit" next to "Lifetime visits 0"); the quiet-place map opens on
  Africa; the storage inspector and linked devices are too technical. Then
  large phones, the tablet in landscape (pages stretch over the whole width) and the browser. No buttons may be added inside views.

### Simpler screens — written down, not started (owner, 2026-12-23)

The app should be simple to look at and rich underneath. The graph keeps every fact; a page shows the one thing most
useful there, and the rest is one tap away. Suggested order: UI-10 and UI-11 (they only take things away), UI-12 with
UI-13 (same spot on the card), UI-16 with UI-17 (answering and creating), UI-14, UI-15, UI-9, then the tag tree (FEAT-11).
Show the owner pictures of UI-12, UI-13, UI-15, UI-16 and UI-17 before building them.

- [ ] **UI-9 — One main thing on each page.** Today seven filter controls stand above the first Talk (In, Out, four types,
  Filters), under a header with two lines of numbers and up to four icons. Agree on the main thing first, then move or remove the rest:

  | Page | Main thing (proposal) | Move behind a tap |
  |---|---|---|
  | Chatrooms | Who is near me, the most alike first | Counts per person (matches, Talks, ↑↓) |
  | Contacts | Who has something new for me, or whom to write to | Filters, sort order, rank |
  | Talks | What waits for my answer; then what my own Talks brought | The six In / Out / type boxes go into Filters |
  | Me | What my chatbot says for me | Counts, place and full time of each answer |
  | A person | What we share, and writing to them | The list of single matched Talks, relationship and credit |

  - [ ] List every control on each page with how often it is needed; each one stays, moves into Filters or `⋯`, or goes.
  - [ ] An active filter stays visible, so nobody wonders where their Talks went.
- [ ] **UI-10 — Simpler tags.** My own tag carries six extras today: ♡, 👥 count, #rank, the 📣 box, 📍 place and ✕. Wanted: the tag, 👥 count
  when someone shares it, and ✕.
  - [ ] No Broadcast box: a tag I like is always broadcast.
  - [ ] No ♡: liking an incoming tag moves it to my side at once. ♡ is also the link to my answer on Me; that link goes too. On Me,
    only a passed tag needs a mark.
  - [ ] ✕ on an incoming tag removes it from the list (already so); it stays findable under Filters → Ignored.
  - [ ] #rank and place move to the long-press details.
  - [ ] **Decided (owner, 2026-12-23): no private tags.** Every tag I like is public. The Settings switch "Keep a copy of tags I accept", the
    editor's "I like this tag" and "Public" boxes for a tag, and the private-tag rules in the specification (OPEN-113) go.
  - [ ] Tags that are switched off when the update arrives: proposal, they become open again (not liked), so that nothing is published without a tap.
- [ ] **UI-11 — Broadcast is one icon.** On a Flow, Survey or Route the box and 📣 become one icon; a tap turns broadcast on or off.
  Off must be clear without color (crossed out, and the card pale as now), with a finger-sized target and a short message after the
  tap, because a wrong tap sends the Talk to people. It replaces an existing control, so the rule about buttons holds.
- [ ] **UI-12 — Type without the word.** "Flow", "Survey" and "Route" on every card cost space once known.
  - [ ] Fault: an incoming Flow, Survey and Route all show the same 📥 (`talks-list-view.ts`, the incoming row). Put an icon
    of the type there; the arrow of UI-13 says that it is incoming.
  - [ ] The word goes, and time and counts move up, so a card can be one line shorter. Shape, color and strip still tell the type.
  - [ ] **Decided (owner, 2026-12-23):** a new user sees the word until they have opened three Talks of that type. It stays in
    Filters, the editor, the icon legend and for screen readers. This changes the earlier rule "an icon alone never carries the type" (spec, AppBar section).
- [ ] **UI-13 — Arrow and slanted edge for direction,** added to left / right and outline / filled.
  - [ ] An arrow on every row and tag: pointing in for incoming, out for mine.
  - [ ] A trapezoid border: one side slanted, mirrored for the other direction. Only that side changes, since the
    outline already tells the type (pill, card, ruled paper, large card).
  - [ ] Draw the slant so that the border, the dashed Survey line and dark mode survive it: a plain CSS cut also cuts the border off.
    Check on Android 7 (Chrome 101).
- [ ] **UI-14 — One row stays one row, on every page.** Rows that break today: tags with 📍 Nearby, "4 in common · 100% alike · #1 most
  alike" in Chatrooms and Contacts, Me answers (links, then title again and a full date), Statistics titles, toasts. In this order:
  - [ ] Say less: no 📍 for Nearby (nearly every row has it), only for a named Place; no title twice; "5:54 PM" or "Tue" instead
    of a full date.
  - [ ] Drop the least important part of the row, as the header's links already do.
  - [ ] Shrink the text a little, to a fixed smallest size (proposal: 85 %, never under 12 px), and respect the phone's text size.
  - [ ] Last, cut a title with "…". Questions and messages may still use several lines.
  - [ ] CSS cannot fit text to a width on Android 7, so this needs one small shared helper that measures many rows at once and does not slow a
    long list. Check 320, 360 and 390 px, English and Chinese, and large text.
- [ ] **UI-15 — A status bar that says something.** Line 1 today: people near me, everyone online, all my matches. Line 2: on Talks,
  "1 person" is how many people I exchanged the listed Talks with, "1 answered" how many of those Talks I answered; a tap opens
  Contacts or Me with only those. With nothing narrowed this is almost the bottom bar again.
  - [ ] Line 1 is "Near 3": three people near me. A tap opens them.
  - [ ] Line 2 shows one fact at a time that the bottom bar cannot give, and a tap opens exactly that: "2 new answers since yesterday",
    "Leo likes 4 of your tags", "Coffee: most liked near you", "3 Talks wait for you". New things first; no line when there is nothing to say.
  - [ ] It changes slowly (about 8 s), stops while touched or with reduced motion, never moves the layout, and is not read
    out again and again by a screen reader.
  - [ ] When a page is narrowed (one tag, person, Talk or Place), line 2 stands still and says it in words: "Coffee · 3 people · 2 near you".
    Here the graph links are really useful; keep them.
  - [ ] Node prepares the facts; the window only shows them.

- [ ] **UI-16 — One button to answer: Auto | Manual (owner, 2026-12-23).** Today a table with the header "Answer · Auto · Manual" and two
  round boxes per answer. New: one combined button per answer, the left half green for Auto, the right half yellow for Manual. One tap answers.
  - [ ] No header row. The halves carry a small 🤖 and ✋ or the word, because color alone fails color-blind people; dark text on yellow; both
    halves finger-sized, also with a long answer and in dark mode.
  - [ ] Auto: the chatbot gives this answer again next time. Manual: only this once. The chosen half stays marked when the Talk is opened again.
  - [ ] The same button wherever Auto or Manual is chosen: answering, the review of answers, and preferences on Me. Questions with several
    answers keep their check boxes; they have no Auto today.
  - [ ] No "Ignore" button. Today they differ: the window's ✕ only closes it, the Talk stays and half-given answers are kept; "Ignore" passes
    the whole Talk and the sender hears nothing. Proposal: the window's ✕ keeps closing, and passing is the ✕ on the Talks row, which is
    there already. So a window closed by mistake loses nothing. Check that the row's ✕ does all that "Ignore" does, including
    what the chatbot remembers for that question.
  - [ ] A tag opened in this window shows a check box, "Submit" and "Ignore": use like and ✕ as on Talks.
- [ ] **UI-17 — A compact window to create a Talk (owner, 2026-12-23).** A Flow with one empty question and "More options" open is about two and a half
  screens high. Wanted: one question with two answers fits on one screen.
  - [ ] An answer and where it leads on one line, not two.
  - [ ] No "Ignore" line under the answers: no answer marked means the same; a second tap on my own answer unmarks it. My own
    answer is marked with the button of UI-16.
  - [ ] "Cancel" and ✕ do the same: keep ✕. "Start from a template" becomes an icon at the top, the four types one row.
  - [ ] "More options": label and choice on one line (Expiration, Priority, Location); Public becomes the 📣 icon of UI-11, 18+ and media small icons with a
    word. Explanations only for the first Talks, or behind a tap.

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

- [ ] **FEAT-11 — [Tag tree](FEATURE-TODO.md#feature-open-131) (OPEN-131, owner, 2026-12-23).** A branch is itself a tag: liking Food & drink likes
  everything under it, disliking it hides all of it. Tags are grouped by dragging, like app icons on Android. After the simpler screens in section 3.

### Promoted, not started, and deferred

See the [feature list](FEATURE-TODO.md#feature-list-by-status).

## 5. iOS and other platforms

All deferred by the owner. The hardware and access they need are in the
[owner list](OWNER-TODO.md#access-hardware-and-external-review--deferred).

- [ ] **PLAT-1 — iPhone app (OPEN-21).** Build an iOS shell with automated tests. It is the first step for the other iPhone items.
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
