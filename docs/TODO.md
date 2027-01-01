# IinPublic TODO

Last reviewed 2027-01-01. All open work, in five categories:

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

## Current status (2026-12-29)

| Where | Status |
|---|---|
| Google Play, Production | **1.0.506 live since 2026-12-29** in 12 countries (submitted 13:52, published the same afternoon). Before it: 1.0.395, and 1.0.490 refused 2026-12-28 because the Data safety form did not name the precise location |
| Play store listing | en-US and zh-CN live; zh-TW drafted, not submitted. Since 1.0.506: a line about the closed app, the violet and yellow icon and banner. The screenshots still show the old colors |
| Closed testing (Alpha) / Internal testing | Alpha: 1.0.388 live since 2026-12-22. Internal: paused by the owner 2026-12-22 (can be resumed to try Google's build of a release) |
| iinpublic.com and the five test phones | **1.0.525 since 2026-12-30** (23:30) (tag `v1.0.525`; [record](completed.md#release-1-0-525)). Android download: our own-key file of 1.0.525 (OPEN-115). People who still have 1.0.395 from Google Play and people here do not meet until they update ([version rule](completed.md#old-versions-2026-12-29)) |
| New in 1.0.525 since 1.0.506, not on Google Play yet | [The app on its side, with its keyboard and in split screen; a notice no longer takes a tap meant for a row](completed.md#turned-phone-2026-12-30); [no outdated screen-edge calls](completed.md#play-2). [A user ID belongs to its keys](completed.md#user-id-keys-2026-12-30); [only its owner looks into a mailbox](completed.md#mailbox-look-2026-12-30); [my public record and my blocks carry my signature](completed.md#own-word-2026-12-30); [row presses, shared controls and the Nearby link](completed.md#shared-ui-controls-2026-12-30). [A waiting message is taken out of the mailbox only by its two people](completed.md#mailbox-lock-2026-12-29). A chat is linked directly again after a restart ([BUG-46](completed.md#bug-46)); the chat with TechSupport is encrypted like every other, with no copy on the server ([UI-45](completed.md#support-chat-2026-12-29)); until they update, people with 1.0.506 from Google Play do not see its answers; "Erase my data, keep my ID" in Settings ([FEAT-14](completed.md#feat-14-2026-12-29)), and the others' apps do not send the old chats back ([BUG-45](completed.md#bug-45-2026-12-29)); a tap next to an open Pinyin keyboard counts ([BUG-44](completed.md#bug-44-2026-12-29)) |
| New in 1.0.506 since 1.0.490 | 1.0.491: a closed app follows the phone only after "Agree". 1.0.492: start picture in the current colors. 1.0.493 and 1.0.494: [the logic for earlier versions is out](completed.md#clean-1-2026-12-28), the two chatbot orders on Me sort again (BUG-34). 1.0.495: [who leaves stays gone](completed.md#bug-35-2026-12-28) (BUG-35). 1.0.496: the desktop app has the violet and yellow icon. 1.0.497: [the area others see is 3 km wide by default](completed.md#area-3km-2026-12-28), the hub never keeps a finer one (BUG-36), location with the app closed is offered to everyone. 1.0.500: [whoever the phone reaches over Wi-Fi or Bluetooth is on its Nearby list](completed.md#near-1-2026-12-28). 1.0.501: [✈ for everyone without real GPS, and ✈ and 🤖 on the avatar](completed.md#avatar-marks-2026-12-28) (1.0.503: the robot only in a Talk's lists); [two gaps when the app is killed](completed.md#bug-40-41-2026-12-28) (BUG-40, BUG-41). 1.0.504: [a new Talk no longer waits for somebody who just left](completed.md#bug-42-2026-12-29) (BUG-42). 1.0.505: [a new name stays](completed.md#bug-43-2026-12-29) (BUG-43), and [apps older than 1.0.500 are not talked to](completed.md#old-versions-2026-12-29) |
| `dev.claude`, not released | 1.0.526 to 1.0.536 ([completed.md](completed.md), from the top): a resting phone keeps one quiet line, free Wi-Fi before mobile data, the map stays on the device |
| Release gate for 1.0.525 | Passed 2026-12-30 on the third run with zero failures: `test:all` and the five-phone sweep at the same time in 34 minutes, and the check on two phones. The first run found [BUG-50](completed.md#bug-50), the second a fault in a test helper. A change to the app needs a new run before a release |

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
  minutes ([measurements](testing/android-transport-measurements.md#idle-1-0-472)). Measured again on 1.0.472 (2026-12-26): the traffic is
  gone (P30 1.7 MB in 12 minutes), but the P30's app took 10 % of a core, against 5.4 % on 1.0.396. **Find out why**; part of it
  is drawing on a screen where nothing should change.
  The page is not it, at least not in a browser (2026-12-27): on all five tabs it uses 0.1 to 0.3 % and draws two to six times in 30 seconds
  ([numbers](testing/android-transport-measurements.md#idle-page-2026-12-27)). Next: the same look on a phone, with a profile of Node beside it.
  A phone learns of a new connection by asking the hub (0.6 to 15 s apart). The hub could wake it for each such message over
  the long poll it already has for knocks, which would replace those requests. Needs a new hub, so with a release.
- [ ] **BUG-5 — Browser tabs.** Confirm overnight on the live site that an idle tab no longer grows (it held for 60
  minutes locally); needs the new version there. Closing a tab abruptly loses nothing ([checked](completed.md#closed-right-after-2026-12-26)).
- [ ] **BUG-20 — Huawei's power manager stopped the app about 9 minutes after it was left.** Not with 1.0.478 (hike, below). On battery the P30's system force-stopped it three times
  out of three (2026-12-26); nothing runs until the app is opened again: no track, no messages. Known since that evening:
  - Huawei bills the app 70 mA in the background, nearly all of it GPS, against a budget of 45 mAh a day. Its battery page tells the owner "Frequently
    checks your location. Force stop to save power." On the walk GPS was on for the 9 minutes before the second and the third stop.
  - On the cable with the battery state only faked (`dumpsys battery unplug`) nothing is stopped: 16 minutes lying still, 14 minutes with GPS on all the time.
  - An app may open Huawei's Battery page (`POWER_USAGE_SUMMARY`), not "App launch" itself: Battery → IinPublic → Launch settings.
  - 2026-12-26, P30 on real battery, screen off, lying still, a test build with GPS always on: force-stopped 4 minutes after the cable was pulled
    (`stopped=true`; battery history). It is quick to repeat, then, but only with the cable out: pulling it also ends every script started over adb. The
    hub's log shows it from outside: the phone calls in once a minute until it is stopped.
  - The same evening, same phone and settings, 1.0.476 (no steady GPS): still running after 25 minutes, lying still.
  - The same test showed that the minute alarm came at minutes 0, 1 and 21: on battery Android allows an app that was not opened for a while ten alarms
    an hour. Nothing is limited on a cable, so only an unplugged phone shows it.
  - **Decision (owner, 2026-12-26):** the app does not work around Android's limits. 1.0.478 asks for no location with the app closed, unless that is
    switched on, and then a few times an hour ([record](completed.md#closed-location-optional-2026-12-26)).
  - **Hike, 2026-12-27, 1.0.478: not stopped in just under two hours on battery** ([record](testing/field-runs.md)), although GPS still looked once a minute
    ([BUG-24](completed.md#gps-screen-off-2026-12-27), fixed in 1.0.480). Huawei did note the app over its daily budget 1½ minutes before the cable came.
  - 2026-12-31, 1.0.525: not stopped in 8.7 hours on battery, lying still ([record](testing/field-runs.md#resting-2026-12-31)).
  - Left: a day in the pocket on battery. Only if it is stopped again: tell Huawei users about "Manage manually".
  - Left: on the P30 no mail check finished for 45 minutes of the hike. No network, or held back? Belongs with FEAT-12.
- [ ] **BUG-6 — Location with the app closed.** Done in 1.0.400 ([record](completed.md#closed-app-location)). Left:
  - [ ] Owner: offer it to everyone later? The coming release goes out without the switch (owner, 2026-12-27). Since 1.0.478 it is off until switched on, and only test builds have the switch: Google asks for its form and video as
    soon as an uploaded bundle names the permission. To offer it: move the permission to the main manifest, fill in the
    [form](guides/PLAY_PRODUCTION_LISTING.md). After an app update, or when Android restarts the node, it pauses until the app is opened once.
  - [ ] A real walk again: the [first](testing/field-runs.md) (2026-12-26, P30) has a track only while the app was alive, 55 points in 33 minutes out of 7 hours, because of
    BUG-20. Battery in those minutes, by Android's estimate: 39 mAh, 28 of it GPS, so about 1.7 % an hour while recording.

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
  needs an uninstall. The data now goes along in a [backup file](completed.md#backup-file-2026-12-25) (1.0.462). Left: from the
  Play release after it on, the website offers Play's own file, and both are one app ([owner steps](OWNER-TODO.md)).
- [ ] **BUG-10 — External security review of the transport (OPEN-25)** before peer forwarding on mobile data or BLE data is on by default.

## 2. Test coverage and speed

### Coverage

- [ ] **TEST-2 — Real-phone gaps** ([journey table](testing/journey-coverage.md)):
  - [ ] Spec 39 now asks the node whether a background Talk arrived (Codex): run it once on the phones.
  - [ ] Erase while the hub is paused; keystore failure and retry on a packaged build; low storage.
- [ ] **TEST-3 — Runs that need the owner:** walk and transit (OPEN-81), at least six unplugged hours with the screen off plus one
  active hour (OPEN-76). [Steps](OWNER-TODO.md#open-81-g7--walk-and-transit-field-qualification)
- [ ] **TEST-4 — The mixed browsers are not part of `test:all`** (`test:e2e:mixed-browsers`): run them on each candidate. The three gaps are
  [filled](completed.md#codex-weekend-2026-12-26).

### Speed

- [ ] **TEST-5 — Android sweep in 10 minutes (OPEN-129).** 32m38s on five phones since 2026-12-29
  ([how](completed.md#shared-setup-2026-12-29)). 10 minutes would need more phones or shorter tests: the work adds up to far more than five phones
  can do in that time. [History](TODO-HISTORY.md#open-129)
- [ ] **TEST-6 — `test:all` in 15–17 minutes (OPEN-121).** 17 minutes lately, also with the phones beside it, which take longer.
  The light phase sets the pace; most of its time is creating users. [History](TODO-HISTORY.md#open-121-android-speed)
- [ ] **TEST-7 — Prove which build was tested (architecture F).** Local evidence binds a named APK or
  AAB file to its source manifest and test report and rejects substitutions. Left: wire the selected
  file to Android installation and the release gate.
- [ ] **TEST-14 — 46 test files do not say which part of the specification they cover (2026-12-31).** `npm run coverage:check` lists them; it needs a `covers:`
  line in each companion page. The check is in no test run, so nobody saw it since November.

## 3. GUI and layout


### Walk the graph: every number leads on (owner review, 2026-12-25)

Each page shows one default list and leads to the two or three things wanted next. Totals lead to their details where the data is available. The global online total leads to Nearby, which shows the people this device can discover.
No new buttons inside views. [Review](design/graph-traversal-audit.md#second-review-2026-12-25).

Done: UI-18 and BUG-12 ([completed](completed.md#no-dead-ends-2026-12-25)), UI-19 ([completed](completed.md#numbers-lead-on-2026-12-25)),
UI-20 ([completed](completed.md#who-and-what-2026-12-25)), UI-21 ([completed](completed.md#one-page-per-talk-2026-12-25)).

### The owner's review of the 70 views (2026-12-25)

The sheet with the owner's verdicts and comments: `assets/screenshots/views-1.0.458/IinPublic-70-views-reviewed.numbers`. View and finding
numbers below are the numbers in that sheet.

Done in 1.0.460: UI-22 to UI-33 ([completed](completed.md#view-review-2026-12-25)); in 1.0.461: UI-35 ([completed](completed.md#view-review-answers-2026-12-25));
in 1.0.471: UI-36 ([completed](completed.md#codex-weekend-2026-12-26)).

UI-41 and UI-42 are done in 1.0.492 ([completed](completed.md#start-look-2026-12-28)).
UI-43 is done in 1.0.496 ([completed](completed.md#desktop-icon-2026-12-28)).
UI-45 is done in 1.0.510 ([completed](completed.md#support-chat-2026-12-29)).
UI-8, UI-44, UI-46 and UI-47, and TEST-12 with BUG-49, are done in 1.0.522 ([completed](completed.md#turned-phone-2026-12-30)).

- [ ] **UI-48 — When Android turns dark with the app open, the page loads anew** and what is being typed is lost (seen on Android 14 and 16, 2026-12-30). Letting `MainActivity` take the change itself (`uiMode`, as for [UI-47](completed.md#turned-phone-2026-12-30)) keeps the page and the text, but the page stays bright: the WebView does not report the new `prefers-color-scheme`, not even when told again after the window's theme has changed. Next idea: the app tells the page, as it does for the keyboard, and the dark colours in `main.css` listen to that too. Test: in `native-app/62`, with `cmd uimode night yes` (Android 10 ignores the command).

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

- [ ] **FEAT-2 — [Recent-activity figures](FEATURE-TODO.md#feature-open-123) (OPEN-123, owner priority).** Me
  reuses its answer-history snapshot between writes. Left: full reconstruction still runs on refresh and large histories need qualification.
- [ ] **FEAT-3 — [Daily location tracks](FEATURE-TODO.md#feature-open-127) (OPEN-127).** Left: checks on phones and the location disclosures.
- [ ] **FEAT-4 — [Match-collection outings](FEATURE-TODO.md#feature-open-81) (OPEN-81).** Left: cold start and abuse rules; the walk is TEST-3.
- [ ] **FEAT-5 — [Precise location to one contact](FEATURE-TODO.md#feature-deferred-04) (DEFERRED-04).** Left: device permission and recovery after a restart.
- [ ] **FEAT-6 — [List orders and statistics](FEATURE-TODO.md#feature-open-128) (OPEN-128).** The four
  tabs have the proposed orders. Results and the dashboard use the same current reply identities,
  and a 300-Talk, 500-peer desktop fixture covers the main paths. Remaining work includes confirmed
  delivery denominators and broader block, retention, retraction and device qualification.
- [ ] **FEAT-7 — [Starter Talks and first run without typing](FEATURE-TODO.md#feature-deferred-13) (DEFERRED-13, DRAFT-OPEN-82).**
- [ ] **FEAT-8 — [Reviews after a coupon](FEATURE-TODO.md#feature-draft-open-84) (DRAFT-OPEN-84).** Only the survey template exists.
- [ ] **FEAT-9 — [Moving to a new phone and two-device sync](FEATURE-TODO.md#feature-wp5) (WP5).** Left: new keys after unlink, safe erase of the old phone.

### Next — after the coming release

- [ ] **FEAT-15 — Talks take the free and fast network by themselves (owner, 2026-12-31).** "If two phones can connect through cellular and wifi, it should automatically use wifi for talk exchange. … search high bandwidth
  network and cheap network cost automatically." The rule is in the specification (§29.6, REQ-CONN-01 to 07); until now only the search for people followed it, not the links that carry Talks, messages and files.
  Order: the same Wi-Fi or a Wi-Fi Direct group, then the internet over Wi-Fi or cable, then mobile data, then the relay server.
  - [x] Mobile data ranks after every free network, and two phones on a Wi-Fi network without internet use it ([1.0.528](completed.md#free-network-2026-12-31)).
  - [x] A running link moves when a free network appears, and an exchange goes on without losing a Talk ([1.0.530](completed.md#link-moves-2026-12-31)). After leaving the Wi-Fi the link over mobile data is there in
    2 to 6 seconds instead of up to 53 ([BUG-52](completed.md#bug-52)).
    Leaving is noticed at once since [1.0.531](completed.md#left-wifi-2026-12-31).
  - [ ] Once, in 1.0.530, that link took 15 seconds: the phones knew each other's addresses after 0.9 seconds and got through after 13.6. Not seen again in 57 leaves (2026-12-31).
  - [ ] **Both on mobile data and close by, much to send** (a first exchange of hundreds of Talks, files): is a Wi-Fi Direct group worth its battery, and from which amount on? The search over Bluetooth and Wi-Fi Direct already
    runs on mobile data; the separate move of a running link (OPEN-36) is built but switched off.
  - [ ] On such a Wi-Fi, a phone without internet at all (a tablet without a SIM) is found over Bluetooth and Wi-Fi Direct; the search in the Wi-Fi itself still goes out over mobile data.
  - [ ] Show in the diagnostics which network a link uses and why.
  - [ ] **Much is sent for little:** 20 Talks of 2 KB took about 390 KB (native-app/64). Counted 2027-01-01: the device graph itself sends 5.8 KB for each (the text encrypted 3.9, its entry in the log 1.3, asking for it and confirming it 0.5), in four messages; the link then encrypts and wraps each of them once more. Packing the text before it is encrypted would help most. Still to count: that second wrapping, and the calls that go with it; it counts on mobile data. Belongs together with "what the phones say to each other at rest" (FEAT-12).
- [ ] **FEAT-12 — Every radio adapts to the moment while the app is off screen (owner, 2026-12-27).** Wi-Fi, Wi-Fi Direct, Bluetooth, mobile data and
  GPS search more or less often by what the phone knows (charging, battery, what was found lately, a new place, people around, someone waiting), with no
  fixed interval and always within Android's limits, so that approval stays easy. Today only GPS slows down off screen.
  [Plan](design/nearby-and-place-chatrooms.md#how-often-the-radios-work-adaptive-within-androids-rules-owner-decision-2026-12-27-planned). Belongs with BUG-1, BUG-4 and BUG-20.
  - Known from the hike (2026-12-27): on mobile data the mail check every minute kept the PH-1's radio on for 50 of 116 minutes, 167 of the app's 171 mAh.
  - [x] Measure first, at rest in the Wi-Fi: the night of 2026-12-31 ([result](testing/field-runs.md#resting-2026-12-31)). Two causes stood out: the Bluetooth filter
    ([BUG-51, fixed](completed.md#bug-51)), and two kinds of request that make about 170 extra moments of network traffic an hour.
  - [ ] The same on mobile data, and one night without the app to know what the phones use by themselves. Switch Bluetooth off and on before each: a phone goes on
    counting the scan of an app that was killed ([why](completed.md#bluetooth-stops-2026-12-27)).
  - [x] One quiet line to the hub for mail and contact requests, no check for the hub while it is open, the mail alarm every 10 minutes instead of every minute, a phone with nobody near
    asks for people only with its card ([1.0.526](completed.md#quiet-line-2026-12-31)). Rules for an app without a server in the middle: [design](design/nearby-and-place-chatrooms.md#how-often-the-radios-work-adaptive-within-androids-rules-owner-decision-2026-12-27-planned).
  - [ ] **The same night again** on the same two phones, to compare. The night of 2026-12-31 (1.0.527) ran into [BUG-54](completed.md#bug-54); to be repeated with 1.0.533 or later. What the good hours showed: the P30 woke half as often;
    on the PH-1 no saving could be seen in the battery ([result](testing/field-runs.md#resting-2027-01-01)). Find out what else empties the PH-1: Android's own list explains less than a quarter of it.
  - [ ] **On the live site the web server in front of the hub sends a small packet every 15 seconds on every open connection** (Caddy's default, seen 2026-12-31), which wakes a resting phone about 240 times an
    hour whatever the app does. `keepalive_interval` in its settings changes that. Owner: yes (2026-12-31), together with the next release.
  - [ ] **What the phones say to each other at rest.** That night two thirds of the app's bytes went from phone to phone (PH-1: 24 MB in all, 6 MB of it with the hub), though only about 8 links an hour were opened.
    Find out what an opened link carries when there is no news. Not all of it need be between phones: the map behind the Nearby list alone is up to 0.9 MB, once.
  - [ ] **Two sleeping phones without internet and without a common Wi-Fi:** do they wake each other over Bluetooth, and how soon? On battery, screens off.
  - [ ] The Bluetooth scan restarted every 8 minutes at medium power; the card every 3 minutes and the question who is still there every 5 could ride on the open line.
  - [ ] Count for each radio how often it looked, why, what it found and what it cost.
  - [ ] A first rule for each radio, one at a time, not one formula for all. Unit tests play through whole days.
  - [ ] Rules for how the radios affect each other: a Wi-Fi Direct search disturbs Wi-Fi, Bluetooth finds people for Wi-Fi Direct, a new Wi-Fi saves a GPS look.
  - [ ] The hub and other phones keep a resting phone listed until it said it will report again (today 6 minutes).
  - [ ] **Ongoing, not one-time (owner, 2026-12-27):** measure on the same phones, change one rule, compare, keep what is better. The first version need not be
    the best one.

- [ ] **REL-1 — No update and no release erases data by itself (owner, 2026-12-29; replaces the rule of 2026-12-28).** Old data on the server and the test phones is erased by hand, when the
  owner says so; done once more on 2026-12-29, everything starts from zero. Data and versions before the coming release do not count. From that release on, each later one is tested as an
  update of it: Talks, answers, people, messages and the user ID must still be there (`phone-path/22`, `native-app/52`).
- [ ] **CLEAN-2 — What is left of the old logic, each for a reason** ([CLEAN-1 is done](completed.md#clean-1-2026-12-28)).
  - The start still takes in lists that lie in the browser's old storage (`importLegacy` in `exchange-view.ts` and `core-collection-view.ts`, `core-storage.ts`).
    The app writes nothing there any more, but about 50 tests put their data in that way. First give the tests another way in, then remove it.
  - `--own-key` of the website's Android file: used for 1.0.506 (2026-12-29). It can go once the website offers Google Play's own file (OPEN-115).
  - `GET` and `POST /api/support/messages/:id` answer apps before 1.0.510 with an empty list and keep nothing. They go when those apps are refused (`MIN_PEER_APP_VERSION`).
  - Emptying the old rows with exact positions when somebody enters or leaves a Place (`web-chatroom-service.ts`): stays as long as such rows can still be on the live
    hub. Clearing the hub needs the owner's word.
  - Account records from before 1.0.497 at the live hub still have a square of about 1 km. Each is replaced when that person starts the new version; those who never do keep it (owner's word needed).
  - The hub still listens to `update_location` over the socket; no app sends it any more.

- [ ] **CLEAN-3 — Stop sending the old Bluetooth signal.** Since 1.0.526 each phone sends two: the new one with our mark, and the old one so that apps up to 1.0.525 still find it. Take the old one out
  (`BlePresenceSignal.SERVICE_DATA` and its advertiser) once those versions are refused or gone.

### Store page: "Build your digital you" (owner, 2026-12-30)

- [ ] **STORE-1 — New texts and captioned screenshots for Google Play.** More people should find the page.
  [Texts and captions](guides/STORE_LISTING_2026-12-30.md) and six new pictures per language are saved as a draft in Play Console. Category
  Communication and four tags are saved too. All of it goes to review **with the next release on Google Play** (owner, 2026-12-30); [the steps](guides/STORE_LISTING_2026-12-30.md#sending-it-with-the-next-release-on-google-play).
  Also open: the Data safety answer "Data can't be deleted".

### Google Play's three recommended actions (owner, 2026-12-29)

Play Console → Production → "3 actions recommended", for 1.0.506. None of them holds up a release.
PLAY-1 (edge-to-edge) is done in 1.0.522 ([completed](completed.md#turned-phone-2026-12-30)) and PLAY-2 (outdated calls) in 1.0.523 ([completed](completed.md#play-2)); Google sees both with the next release there.

- [ ] **PLAY-3 — "Improve your app's memory and performance with R8 optimization".** Google asks for the Android Gradle plugin 9.0 or higher; we have 8.7.3, with Gradle 8.9 and Kotlin
  1.9.22, which have to go up with it. R8 is already on for releases. After the change: the five-phone sweep on a build shrunk with the release rules (`IINPUBLIC_MINIFY_DEBUG=1`),
  the 16 KB check, and the size and memory of the app before and after.

### New — not now (waits until the owner starts it)

- [ ] **FEAT-13 — A new Place is looked up on the map (owner, 2026-12-28; not needed now).** Found there: the Place gets the exact spot and name from the map. Not found: a 3 km square around the creator
  instead of 1 km. The map data has names and spots of places but no postal address; no lookup at another company (that would share the user's location).
  Idea: "New Place" lists the named places around me; tap one, or type an own name. Leaving a Place by itself (`place-leave-rules.ts`) then needs a rule for 3 km.

- [ ] **FEAT-10 — [My trail: replay my day on the map](FEATURE-TODO.md#feature-open-130) (OPEN-130, owner, 2026-12-23).** Optional, like a hiking
  or biking tracker, and only for myself: a whole day of my past track plays as an animation, with figures along the way, such as how
  many Talks were exchanged at a place.

### Promoted, not started, and deferred

See the [feature list](FEATURE-TODO.md#feature-list-by-status).

## 5. iOS and other platforms

PLAT-1 has started in the simulator. The hardware and access for later work are in the
[owner list](OWNER-TODO.md#access-hardware-and-external-review--deferred).

- [ ] **PLAT-1 — iPhone app (OPEN-21).** Simulator implementation started 2026-12-28.
  The shell builds with Android's shared Node bundle and WebView UI. The
  [simulator smoke command](../platforms/mobile/README.md#ios-simulator) passed from a fresh
  iPhone 18 Pro profile on iOS 27.3. It verified the served UI and Gun assets and authenticated
  WebView access to the native Node core. Node 18.20.4 passed 5 core contracts and 2,109 portable
  unit tests with 1 skipped. All 4 Playwright iPhone-profile smoke checks passed.
  The [two-peer simulator run](../platforms/mobile/README.md#ios-simulator) passed both directions
  over the direct graph on two iPhone 18 Pro simulators. Each relaunched with the same Keychain
  identity and both Talk bodies in its local Gun store after the relay and other peer were stopped.
  [Simulator Safari journeys](../platforms/mobile/README.md#mobile-safari-journeys) passed on
  iOS 26.5, including both directions of Talk exchange, matching answers, and chat with the
  native app on iOS 27.3. Startup and local filters passed with the Places request held, and two
  Safari simulators passed the same Talk and chat journey through a local TURN relay.
  Some repeat runs on one Safari simulator hit Gun read timeouts during Talk authoring.
  The production-bundle journey passed on a second Safari simulator. A Gun regression test
  reproduced a transient storage error leaving a partial record in memory and blocking subsequent
  disk reads. The reader now retries storage with backoff while the record is incomplete. The
  simulator journey checks the stored collection and fails on a storage timeout. The fixed Safari
  worker passed three consecutive runs on the previously affected iOS 26.5 simulator against the
  existing iOS 27.3 Debug app. All 24 direct messages arrived within 1.164 s and no storage timeout
  surfaced in the journey or captured logs. The mixed run also passed with the iOS Debug app
  rebuilt with the fix. With the relay stopped, the native app recovered its Keychain identity and
  both Talks after relaunch. Regular Safari recovered the same identity and both Talk bodies in a
  fresh Gun worker after Safari was terminated and its simulator fully rebooted. The native peer
  and relay were stopped, and only static files were served at the original Safari origin.
  A regular Safari trace showed that IndexedDB answered reads that Gun still held behind a global
  write batch. Retries now let those callbacks run once storage answers and reopen a cached read
  when an earlier miss preceded a write. The reader still waits for the complete record. Four
  sequential production-bundle exchanges and full Safari restarts passed after the change with no
  storage timeouts. The final run also passed the native app's offline relaunch check. Three
  regular Safari runs exceeded the separate two-second chat delivery target, with a worst arrival
  of 3.078 seconds. Physical qualification is open.
  The minimum is iOS 18 (owner, 2027-01-01): develop and test on the latest iOS, run the interface
  tests once on iOS 18 before a release, and fix only serious problems there. They passed on iOS
  26.5 and 27.3. The first iOS 18 run is open: `xcodebuild -downloadPlatform` offers no iOS 18
  simulator, so it has to come from Apple's downloads page (sign-in needed).
- [ ] **PLAT-2 — iPhone key storage (OPEN-26).** The app restored the same Keychain identity on
  both iOS simulators after relaunch. Physical iOS qualification and external review are open.
  Windows and Linux need a reviewed key store.
- [ ] **PLAT-3 — iPhone ↔ Android without internet (OPEN-22).** Test Apple Wi-Fi Aware on real phones.
- [ ] **PLAT-4 — Official-app proof on iPhone (iOS part of [WP7](FEATURE-TODO.md#feature-wp7)).**
- [ ] **PLAT-5 — Windows app (OPEN-07).** Sign the installer and the installed program.
- [ ] **PLAT-6 — macOS and Windows releases.** Builds and checks are paused; browser and Android come first.
- [ ] **PLAT-7 — Ubuntu WebKit tests (OPEN-10).** Needs system packages installed by the host's administrator.
- [ ] **PLAT-8 — Automatic test machines (OPEN-12)** for Mac, Windows and Ubuntu.
- [ ] **PLAT-9 — Device certification list (OPEN-24).** At least two iPhones, two Android phones and one desktop.
- [ ] **PLAT-10 — React Native / Expo (DEFERRED-10).** Only with its own owner and budget.

[Records](TODO-HISTORY.md#deferred-maintenance-release-and-infrastructure-issues)

## Android and web adoption before native iOS

[Pilot and iOS validation plan](guides/ios-adoption-plan.md)

- [ ] Run a two-week pilot with 15–25 adults in one group. Invite everyone to try one existing Talk
  around the same time, using Android or the website in Safari.
- [ ] Review Play discovery and install numbers. Try a second group if at least five participants
  complete a real peer exchange and at least three return on their own within seven days.
- [ ] Revisit the native launch scope when engaged Safari users repeatedly hit a specific limitation or a
  committed group needs the native app. Carry the pilot's audience, message, and onboarding into
  the launch for both stores.
- [ ] Buy the first test iPhone after the native simulator app exchanges a Talk with another peer
  and retains it after relaunch.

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
