# Owner action items

This is the owner's part of [the open work](TODO.md); feature details are in
[FEATURE-TODO.md](FEATURE-TODO.md). Items below need your physical action,
decision, credentials, access or an independent reviewer. A deferred item is not a request to start
its engineering work. Record results in the relevant issue and mark an item complete only after the
required evidence is recorded. You can ask the agent to prepare builds, gather logs and update the
records; never share private keys, passwords or passphrases in chat.

## By category

| Category in [TODO.md](TODO.md) | Yours |
|---|---|
| 1. Bug fixes | whether to offer location with the app closed to everyone (BUG-6); security reviewer (OPEN-25) |
| 2. Tests | Walk and transit (OPEN-81), unplugged battery run (OPEN-76), free phones for the sweep |
| 3. GUI and layout | Nothing now |
| 4. Features | Choose which deferred features to promote |
| 5. iOS and other platforms | iPhones, Windows signing identity, access to the test machines |
| Release | Google's review, Play installs, last app swap, key custody (OPEN-77), Hacker News post |

## Current actions

### Now, by priority (updated 2026-12-23)

1.0.395 is live on iinpublic.com and in Google's review for Play Production (sent 2026-12-23); Play still serves 1.0.388 until it is approved. See the [current status](TODO.md#current-status-2026-12-25).

- [ ] **Watch Google's review of 1.0.395.** It publishes by itself once approved. Versions before 1.0.386
  cannot verify TechSupport until they update. Keep the vault passphrase separate from the vault backup.
- [ ] **Install 1.0.395 from Play on the five phones**, once approved, with the tester account. Uninstall the test build first.
  The app swaps are over (the last one, Nebevî, finished on 2026-12-24), so the C10 can go too.
- [ ] **Post on Hacker News in January 2027** (owner, 2026-12-23), for example Tuesday 2027-01-05, 6-9 am Pacific,
  from the old account. HN does not accept generated or AI-edited text or automated posting: write the text
  yourself and press submit yourself. The [draft](guides/LAUNCH_DRAFTS_2026-12.md#show-hn-post) is only a list of facts.

### Before later releases

- [ ] **Precise location on Google Play: a new form, due 2027-01-27.** Google wants every app that names `ACCESS_FINE_LOCATION` (ours does) to say why an
  approximate position is not enough: [Google's page](https://support.google.com/googleplay/android-developer/answer/17033915). Separate from the
  background form and without a video as far as that page says. On 2026-12-28 it was not yet shown under App content; Google announced it for December 2026
  and offers 60 more days on request. [The text is ready](guides/PLAY_PRECISE_LOCATION.md); look under App content → Need attention.
- [ ] **Background location on Google Play: deferred (2026-12-26).** Release builds do not name the permission since 1.0.478, so no form and no video are
  needed. Only if "Follow my location while the app is closed" is to be offered to everyone:
  [form text and video script](guides/PLAY_BACKGROUND_LOCATION.md) (decided and built in 1.0.491). The video is on YouTube (uploaded by the
  owner, 2026-12-28; "Unlisted", confirmed by the owner). The form only appears after an upload that names the permission.
- [ ] **Review location disclosures before shipping.** Check the privacy page, app settings,
  Play listing, Data safety and permission explanations together. Separate coarse matching,
  a one-time exact message and optional local history. Review the [disk test](completed.md#track-privacy)
  and check the [Play draft](guides/PLAY_STORE_SUBMISSION.md#data-safety-form) for the 400 m
  and 1 km area settings. Confirm the live policy matches the candidate before submission.
- [ ] **Schedule phones once free.** Keep devices in use by others untouched. Arrange the
  availability preflight, then OPEN-76 and OPEN-81 below. For OPEN-127, repeat the same
  short route with tracking off and on, include stops and screen lock, then check for gaps,
  battery impact and erasure after restart. Report measurements without sharing coordinates.
- [ ] **Authorize each publication step.** Confirm key custody (OPEN-77), rollback readiness
  and the test report first. Name two test phones whose app data may be cleared for release
  smoke. Keep a separate populated device for upgrade checks. The release command deploys the
  website.

### OPEN-81 G7 — Walk and transit field qualification

- [ ] **Prepare the phones and route.** Ask the agent to complete the Android availability preflight,
  install an appropriate current bench build, and identify at least two phones from different vendors.
  Do not reset or uninstall the app. On each phone, record model, Android version, installed IinPublic
  version, test identity, battery and Nearby room; confirm Nearby, Bluetooth and location permissions.
  On the background receiver select Nearby **Always** and confirm the persistent notification.
  Arrange a walking route and a real subway/transit route with genuine GPS loss. If GPS is lost in a
  tunnel rather than on transit, record that honestly; it does not replace a subway run.
- [ ] **Run the walk.** At the start, prepare distinct test Talks and an exact saved answer; start a
  collection on the author phone. Send one Talk while the phones are close, with the receiver screen
  off for at least one send. Walk away and return, send a second Talk, and review the collection.
  Record who received and replied, times, approximate distance, location availability, screen state,
  connection changes, delays and duplicate or missing entries.
- [ ] **Check delayed and repeated encounters.** Send a third Talk, stop the collection before the
  reply arrives, and check that the later answer appears once in the ended collection. Revisit the
  same peer, then restart the author app and verify the collection and results remain. Do not edit
  the data over USB to make a failed run appear successful.
- [ ] **Run transit.** Carry two phones through a real subway/transit trip with one receiver's screen
  off. Record entry/exit and genuine GPS loss, and, where safe, Wi-Fi, cellular and offline transitions.
  After reconnection, check the Talk and reply arrive once and the location is honestly reported.
- [ ] **Return evidence.** Share the device/version list, route conditions, event times, expected
  and actual outcomes, delays and any missing or duplicated results with the agent. Mark unperformed
  steps **not run**. Use the detailed [phone field guide](guides/PHONE_FIELD_RUN_1.0.203.md), but its
  requirement to install version 1.0.203 is historical: record the actual current build instead.
  This gate remains open; prior four-phone bench tests do not replace it. Engineering and adoption
  work remains paused as described under OPEN-81 in [feature work](FEATURE-TODO.md).

### OPEN-76 — Unplugged battery measurements

- [ ] **Prepare.** Ask the agent to confirm the build and automated harness are ready; select at
  least three charged phones (the field guide suggests P30, C10 and FCP). Disable scheduled power-off
  if it would invalidate a run and record that change. Record each phone's model, Android/app
  versions, battery percentage, time, brightness, timeout, radios, signal, battery-saver and Nearby
  settings. Charge to at least 80%; disconnect USB and external power for measurements.
- [ ] **Screen-off run.** Set Nearby to **Always**, leave the phones unplugged with screens off for at
  least six hours, and do not open the apps during the interval. Record start and end times and
  percentages. Before reconnecting, check the persistent notification, peer discovery, Android
  Settings → Battery → IinPublic if available, and any OS restriction or process-kill notice.
- [ ] **Active run.** Recharge if needed, record a fresh start time and charge, then use the app
  visibly for one unplugged hour with a few distinct Talk sends and replies. Record end charge,
  elapsed time, radio settings, approximate Talk count and any heat or interruption. Stop early if
  necessary and record the actual duration.
- [ ] **Control and evidence.** For the high-drain FRD observation, if that phone is included, run a
  comparable control interval with the app stopped and document its conditions. Reconnect phones
  only after recording final unplugged values. Give the agent the notes so it can collect retained
  logs and battery statistics. Prior overnight/daytime runs missed the active interval and did not
  pass; USB-based estimates are not a substitute. See the [field guide](guides/PHONE_FIELD_RUN_1.0.203.md)
  and the historical OPEN-76 evidence at the end of this file.

### OPEN-77 — Release-key custody

- [ ] Identify the K3 and K4 vault/passphrase halves with the release operator without exposing their
  contents. Place each half in its designated durable offline backup, keeping the corresponding
  halves separate. Record locations and custodians in the approved private custody record.
- [ ] Test that each backup can be restored in the approved isolated procedure; record the test date,
  custodian and result without recording secret material. K3 is spent; K4 signs M4, which must commit
  a newly generated K5. Ask the agent/operator to verify the current ceremony before proceeding.
- [ ] Once the ceremony no longer requires development-machine working copies and the independent
  backups are verified, remove those copies through the approved custody process. Report only that
  the ceremony and restoration checks succeeded or which step is blocked.

### OPEN-115 — Website APK

**1.0.490 (owner, 2026-12-27, late evening):** sent to Google Play with protection on. Once Google has it live, the website offers our own-key file of the
same version: `npm run release:website-apk -- --own-key` (checked, not sent yet). Until then it says "Coming soon": it only offers files of its own version.
Website and Play installs of 1.0.490 cannot update each other; to change over, save a backup file, uninstall, install, restore.

- [ ] **For a later version, if the website is to offer Google's file:** Play Console no longer has a switch for one release. Before the upload: Protected with Play →
  Automatic protection settings → **Installer check** off (this counts for the whole app), then upload the bundle, then switch it on again. A bundle that was
  uploaded with protection keeps it, and its universal APK refuses to run when installed from a website. Google advises against unprotected public versions.
- [ ] When that release is live: App bundle explorer → the version → Downloads → "Signed, universal APK", then
  `npm run release:website-apk`. Install the file once on a test phone from the website before announcing it.

- [x] 1.0.395 is offered on iinpublic.com (owner checked 2026-12-23).
  A website install and a Play install have different signers and cannot update each other.

## Decisions — deferred until you choose to revisit them

- [ ] **Advanced Place defenses:** Decide whether public Places also need reputable backers/visitors,
  official-build credentials or reputation-weighted ranking. The current starter rule is already
  settled: one room per creator, 12 incoming Friend marks and fewer than three received blocks.
  If promoting a change, specify the desired rule and ask for a scoped design and privacy review.
- [ ] **OPEN-28:** Decide whether the additional TechSupport authority protocol is worth its
  operational and key-rotation complexity. If so, ask for a scoped proposal before implementation.
- [ ] **Other proposals:** Review the [feature list](FEATURE-TODO.md), select the specific item,
  and state its intended users, scope and priority if you want it promoted. Existing drafts and
  research are not approval to build them.

## Access, hardware and external review — deferred

- [ ] **OPEN-03 / OPEN-04:** If those tests are promoted, have the Mac administrator grant only
  the existing `pmset` sleep and `pfctl` loopback/port test helpers the required noninteractive
  permissions. Ask the agent for the exact helper paths and commands first; avoid blanket sudo.
- [ ] **OPEN-07:** Choose a trusted Windows signing identity and arrange secure signing access for
  the release operator; do not send the private key in chat. Ask the agent to verify signatures on
  both the installer and installed executable after signing.
- [ ] **OPEN-10:** Ask the Ubuntu host administrator to install the missing Playwright WebKit system
  dependencies for the installed Playwright version with sudo. Then ask the agent to run
  `npm run test:e2e:ubuntu:webkit` and retain the report.
- [ ] **OPEN-12:** When CI is promoted, designate and authorize the Mac, Windows and Ubuntu runners;
  arrange repository access with the administrator, and have the agent verify isolation, availability
  preflight, cleanup and failure-artifact retention.
- [ ] **OPEN-21 / OPEN-22 / OPEN-24:** When the platform work is promoted, provide at least two
  suitable iPhones and any missing Android/desktop certification hardware. Agree the supported OS
  range and safe test profiles with the agent before any installation or reset.
- [ ] **OPEN-25 / OPEN-26:** When reviews are promoted, commission independent transport and custody
  security reviewers. Provide a scoped design, threat model and authorized test artifacts; arrange
  secure handling of sensitive material and track findings and remediation before release.

## Historical evidence for OPEN-76 and OPEN-77

The following issue records preserve the previous evidence; use the actionable checklists above.

- **OPEN-76 — Physical transport, radio and battery measurements (carried over from OPEN-40
  G2.5 and its P1 discovery item on 2026-10-20).** The 2026-10-18/20 rounds
  (`docs/testing/android-transport-measurements.md`) cover hub, LAN, offline Wi-Fi Direct, mobile
  data, isolated BLE, duplicate accounting, provider duty counters, and online↔offline Talk exchange
  with concurrent Wi-Fi STA + Wi-Fi Direct on three supported phones. The only remaining gate is the
  owner's long unplugged battery run; Android's USB-attached battery model cannot substitute for it.
  Also carried from OPEN-72: on a phone, writing the incoming cluster (~0.8 s) and
  `cacheReceivedTalk` (~0.6 s) dominate accepting a Talk, and the mesh ACK wait
  (`DEFAULT_MESH_ACK_TIMEOUT_MS`, 3 s) is shorter than a phone's ~3.7 s round trip, so a slow
  receiver gets one redundant re-flood (deduplicated). Tune with the measurements, not before.
  Automatable parts A–D are done (`docs/completed.md`, 2026-11-24).
  - **Owner overnight run, 2026-10-31 23:17 to 2026-11-01 10:11 (11 h 54 min, 1.0.217): not a
    pass.** No active hour was run (screen on 3 to 4 min per phone). P30 gave no result: Huawei
    scheduled power off (about 00:30, back about 08:00), so the app was gone by morning. PH-1: 89%
    to 83%, same process alive, awake 12.5%, app CPU about 3 min, Bluetooth scanning for the whole
    run, gauge unreliable (bad battery). FRD: 91% to 50% (3.4% an hour, about 1,200 mAh), same
    process alive, awake 63%, app CPU 2 h 27 min, wake locks only about 12 min, about 23,000
    wakeups, led by GPIO23 (12,857) and Wi-Fi receive; deep Doze only about 58 min. Node on the FRD
    kept polling all night while PH-1 stayed asleep. How much of the FRD drain is the app is
    unproven: it needs a control night with the app stopped. Rerun on P30 with the schedule off,
    and on the FCP. Also seen: bursts of Gun `chain not yet supported` dumps in the Node log (about 5 to
    7 MB on FRD and PH-1 at the 10:12 wake-up). Likely cause, not reproduced:
    `sweepTransientSignalGraph` deletes `p2p-signal` parent nodes that open chains still hold, so
    gun.js line 642 replays their links with no state. A delegate-invite lookup that finds nothing
    now answers 204 instead of a logged 404.
  - **Owner daytime run, 2026-11-01 about 10:52 to 17:22 (6.5 h, 1.0.217): not a pass.** No
    active hour again (screen on 3 to 9 min), and the FRD app was not stopped, so no control. C10:
    63% to 55% (1.2% an hour), app alive until 17:23:06. P30: 89% to 82% (1.1% an hour), but the app
    only ran about 15 min, so that is close to a no-app figure; last log 11:04:46, cause unknown, no
    crash record. PH-1: 92% to 80% (1.8% an hour), alive. FRD: 47% to 20% (4.2% an hour), alive,
    awake about 63% again. FRD also lost charge on the USB hub, so it needs a wall charger.
    **Crash found and fixed (source only, not on a phone yet):** C10 Node exited with status 7 on
    `send ENETUNREACH 224.0.0.251:5353`: bonjour-service throws mDNS send errors unless given an
    error callback. `LanGunDiscovery` now passes one. The error reaches logcat (tag `nodejs`) but
    not `node-stdio.log`, and Android then delayed the service restart by over an hour.
  - **Owner action:** perform the long unplugged battery run after the automated harness is
    ready; procedure and acceptance evidence are tracked in `docs/OWNER-TODO.md`.
- **OPEN-77 — Protocol release key custody (operator action, carried over from OPEN-40 on
  2026-10-20).** Place the K3 and K4 vault/passphrase pairs in separate durable offline backups,
  verify restoration, and remove the working copies from the development machine when the release
  ceremony no longer needs them. K3 signed M3 and is spent; K4 signs M4, which must commit a newly
  generated K5. Do not call custody production-ready merely because the local encrypted files exist.
