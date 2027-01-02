# Android core-logic test plan

Status: OPEN-59, implementation started 2026-10-14.

Physical parity milestone (2026-10-14): the first six contracts passed in both the WebView and
embedded Node on four devices spanning Android 7, 10, and 14 (WebView 61, 153, and 154). The C10 is
now the fourth configured matrix device. On 2026-10-15 the parity gate passed again after a broad
physical sweep. The same run passed four-phone online Nearby convergence/background delivery,
website↔phone identity linking, three-phone offline/resync, and three-phone capacity-3 cohort
traversal. Offline BLE/Wi-Fi Direct election remains open as OPEN-60. Multi-user actor-journey
conversion remains open.

## Goal and boundary

The goal is to execute IinPublic's portable core logic in the real Android runtimes, not to copy
the entire Mac test process onto a phone. `npm run test:all` remains authoritative for server APIs,
large-load simulations, browser-engine compatibility, desktop shells, build tooling, and other
host responsibilities. Android adds three complementary layers:

1. deterministic contracts run unchanged in Jest, Node 18, the app WebView, and embedded Node;
2. selected multi-user journeys run through runtime-neutral test actors;
3. Android instrumentation covers lifecycle, permissions, foreground services, notifications,
   keystore, BLE, Wi-Fi Direct, and other native boundaries.

Passing Android cannot replace the host suite, and passing the host suite cannot replace Android.

## Implemented device-free foundation

`npm run test:android:coverage` inventories all `src/test/**/*.test.ts` and
`tests/e2e/**/*.spec.ts` files. It classifies their current execution lane and one of these
conversion dispositions:

- `already-on-android`: existing real-device Playwright specs;
- `portable-contract-candidate`: core Jest cases that may be distilled into deterministic
  cross-runtime contracts;
- `actor-journey-candidate`: browser journeys worth porting behind `TestActor`;
- `keep-host-side`: scale, browser-matrix, server, or non-Android native responsibilities.

The report is derived from the repository every run, so counts do not become a stale handwritten
snapshot. Use `npm run --silent test:android:coverage -- --json` for complete file-level
machine-readable output (silent mode keeps npm's command banner out of the JSON stream).

The initial portable bundle covers six core contracts:

- release-version ordering;
- decentralized room-capacity FIFO ordering;
- Contacts-only and Residents-only Talk audiences;
- reusable question defaults when option ids change;
- Nearby privacy/range projection rules;
- direction-independent private block-pair keys.

These contracts live in `src/shared/portable-core-contracts.ts`. They deliberately avoid
the DOM, filesystem, network, Gun, clocks in expected values, and platform-specific APIs. A
contract failure reports a stable id and error in JSON.

`TestActor` is the minimum Playwright-facing abstraction for portable journeys: actor id, runtime,
page, and optional background/foreground/restart lifecycle hooks. New portable journeys should
accept actors rather than launching Chromium in the journey body. Providers retain control of
browser contexts, adb/WebView attachment, cleanup, and platform lifecycle.

## Commands

Device-free commands:

```text
npm run test:android:coverage
npm run test:android:core:plan
npm run test:android:embedded-core:host
npm run test:android:core:host
```

`test:android:core:host` performs the inventory check, creates both bundles under
`dist/device-tests/`, executes them in host Node and headless Chromium, builds the actual mobile
embedded-Node artifact, and boots that artifact against the fixed parity endpoint. Jest runs the
same contract source through `portable-core-contracts.test.ts`.

With one or more authorized phones connected:

```text
NATIVE_APP_ANDROID_HOST=192.168.x.x npm run test:android:core
NATIVE_APP_ANDROID_HOST=192.168.x.x npm run test:android:core -- --serial SERIAL_A --serial SERIAL_B
NATIVE_APP_ANDROID_HOST=192.168.x.x npm run test:android:core -- --install
```

Without `--install`, the command tests the already-installed APK after rebuilding the host assets
needed by the harness. With `--install`, it builds and installs the current debug APK on every
selected phone first. The WebView spec injects its test bundle through the adb/CDP automation
channel. For embedded Node, the debug Activity forwards an explicit E2E flag through the service
and JNI layer; that enables a fixed-function, loopback-only endpoint which accepts no code or
module input. Release builds do not honor the Activity flag, `NODE_ENV=production` does not
register the endpoint, and an unflagged debug app returns 404.

The broad hardware sweep is:

```text
npm run test:android:full:plan
npm run test:android:full
```

It runs the existing mixed-release and phone-journey sweep first. That sweep restores the current
build. The portable core sweep then runs last against that latest build even when an earlier phone
journey reports a failure, so every completed command still records core parity against—and leaves
the phone matrix on—the latest APK rather than an old compatibility fixture. The command exits
nonzero if either phase fails.

Like `test:all`, it ends with one report for the whole run: a table of every step in both phases
(pass or fail, time) and one HTML report merged from every Playwright step, at
`playwright-report-android/` (`npx playwright show-report playwright-report-android`). Each step
writes a blob under `blob-report/<run id>/`; `scripts/lib/android-sweep-report.mjs` does the rest.
`test:android:core` and the phone sweep alone produce the same report when run by themselves.

## Conversion plan (2026-10-17)

Where things stood on 2026-10-17: the phone sweep ran 30 Android-only tests and 6 hand-written
contracts. The rest of the suite ran only on the Mac:

| Suite | Files | Tests | On a phone before |
|---|---|---|---|
| `tests/e2e/staged/stage0–5` | 228 | ~346 | no |
| `tests/e2e/talks-matching/` | 14 | 15 | no |
| `tests/e2e/phone-path/` | 6 | 11 | phone code path, but in host Chromium |
| `src/test/unit` + `integration` | 350 | thousands | 6 contracts only |

Porting every journey is not the goal: ~346 journeys at 1–3 min each on four shared phones would
take 8–15 hours, and many check host or layout concerns (app bar, Chinese UI walk-throughs, the
stats dashboard) where a phone adds nothing. The order:

1. **Unit files unchanged on phones (done 2026-10-17).** Not hand-copied contracts: the real Jest
   files run as they are, through a small Jest-compatible runtime
   (`src/test/support/portable-jest/runtime.ts`: describe/it/test with .each/.skip/.only/.todo,
   the four hooks, and the matchers these files use). It registers exactly the same 1,155 test
   names as Jest, file by file. `node scripts/build-portable-core-test-bundle.mjs --select` picks
   the files: every unit file with no `jest.*` mocks, Node built-ins, DOM, or server/web imports,
   minus any that does not bundle for Chrome 61 (the Honor's WebView) or does not pass in host Node
   and headless Chromium. It writes `src/test/support/portable-jest/suites.json` with a reason for
   every file left out, so a reduction is visible in review. 92 files run, covering the match engine
   (`talk-engine`, `talk-types`, tag similarity), intake filters, reputation and content filters,
   room routing and tiles, Nearby partitions, cohorts and overflow certificates, the P2P
   trust/handshake/abuse/presence rules, protocol manifests, SEA-signed records, TechSupport, and
   conversation reconcile. Two scale simulations stay host-only by design.
   - The WebView gets the bundle over the adb/CDP channel (like the contracts). Embedded Node runs
     it from `/api/test/portable-core`, which loads `nodejs-project/device-tests/` only if present;
     Gradle stages that file into `src/debug/assets`, so release APKs never carry it.
   - `scripts/run-portable-jest-host.mjs` records the host's test ids; `native-app/34` fails a phone
     whose WebView or embedded Node reports any failure or a different id set.
   - First runs (2026-10-17): every WebView passed 1,155/1,155, including the Honor's WebView 61.
     Embedded Node (v18.20.4) failed the same tests on all four phones, two real gaps the Mac's
     Node cannot show (fixed; `embedded-node-runtime-gaps.test.ts` recreates each on the host):
     it has no global WebCrypto, so `sha256Hex` (Nearby ids, Wi-Fi Direct host choice) threw
     `crypto is not defined`; and it has no ICU, so `normalize('NFKC')` is a no-op and the
     dirty-word filter let fullwidth "ｆｕｃｋ" through.
   - Also found in the host run: `nearby-partition.test.ts` tampered a room id by setting its last
     hex digit to `0`, a no-op 1 time in 16, so the test failed at random in Jest too (2 of 12
     runs). Fixed.
   - Single tests can be host-only (`HOST_ONLY_TESTS` in the builder; reported as skipped): the
     `find-similar` 100k-population 1 s budget took 1,051 ms on the C10.
   - Next, to grow it: give the runtime `jest.fn`/`jest.spyOn` (119 files are excluded only for
     `jest.*`), and inject `Buffer` where the app ships one.
   - **Grown (2026-10-17/18, 1.0.161-164): 148 files, 1,546 tests.** The runtime now has
     `jest.fn`/`jest.spyOn`, the call/return matchers and modern fake timers
     (`portable-jest/mocks.ts`; module mocks still keep a file host-only), and web imports are
     allowed. Because fake timers and spies patch globals, a phone runs the suite in a sandbox: a
     same-origin iframe loaded from `/health` in the WebView (an `about:blank` frame was navigated
     away by gun/sea's https redirect) and a worker thread in embedded Node. Selection now runs the
     Node bundle as the phones do (worker, no Node 19+ globals such as `crypto` and `CustomEvent`,
     no `\p{...}` regex literals since there is no ICU) and drops any file whose test ids differ
     from real Jest. Each of those rules came from a phone run that failed first.
   - Coverage floor: `src/test/support/portable-jest/coverage-floor.json`; the host step fails on
     any drop below it. Every sweep ends with a per-phone coverage table
     (`playwright-report-android/coverage.md`).
   - **Grown (2026-12-03): 194 files, 1,820 tests.** Three runtime gaps kept core files host-only:
     the fake-timer restore left a bound copy of `setTimeout` without Gun's `setTimeout.each`, so
     any later file loading Gun threw (`core-sharing-policy`, `core-sharing-interests`: what may
     leave the device now runs on phones); `jest.fn` had no `mock.invocationCallOrder`
     (`core-nearby-lifecycle-effects`); and `%p` titles were JSON, not Jest's pretty-format, so ids
     differed (`core-mailbox-envelope`). `direct-p2p-conversation-transport` came along. Of the
     other failures under the phone runtimes, all but those import page code (`src/web/`) that only
     the WebView runs, where `crypto`, `CustomEvent` and HKDF exist; their embedded-Node failures do
     not reach phones.
   - **200 files, 1,866 tests (2026-12-03, later).** The phone bundle gives test files `global`
     and `setImmediate` as Jest does (`process-shim.ts`); six files came in, among them the
     core's `peer-mesh-service`. App code may not use either (`portable-jest-shim-scope.test.ts`),
     so the shim cannot hide a WebView gap. `Buffer` stays out: app code falls back to it.
2. **Two-phone journeys behind `TestActor` (done 2026-10-18):** `tests/e2e/journeys/` holds the
   bodies; phone-path/02 and /04 run them with host phone nodes and native-app/37 and /38 with two
   real phones (talk → answer → match → P2P chat; mismatch; block; leave). Planned scope: Talk delivery, answering, matching, the resulting
   conversation, blocks, change of mind, and retraction (`staged/stage2`, `talks-matching`). One
   spec runs with browser actors on the Mac and with phone actors in the sweep.
3. **Three- and four-phone journeys (done 2026-10-20):** `tests/e2e/journeys/nearby-ring-journey.ts`
   holds the bodies (everyone lists everyone; a Talk ring; a backgrounded receiver; concurrent
   Talks; one person offline and catching up). `staged/stage4/07` and `staged/stage3/81` run them
   with browsers, `native-app/30` and `native-app/13` with real phones. The v2 split,
   capacity and cohort journeys were removed with v2 (Nearby v3 has no shared rooms).
4. **Stays on the Mac:** stage-1 UI and layout specs, the browser-engine matrix, desktop-native
   specs, and scale tests.

## Sweep speed (2026-10-17)

The four-phone `test:android:full` took 68 minutes on 1.0.154. Where it went: 20 minutes installing
the same APK one phone at a time, twice (after the mixed-release gate, and again as the final
restore); 13 minutes of one-phone gates on one phone while three sat idle; the rest are the
multi-phone gates and the mixed-release gate. Changes:

- **One-ABI test APKs.** The debug APK carried `libnode.so` for three ABIs (150 of its 204 MB).
  Sweeps set `IINPUBLIC_ANDROID_ABIS` from the phones' ABIs (`scripts/lib/android-test-abis.mjs`);
  the APK is 70 MB. Gradle refuses the variable for any release task.
- **Skip phones that already have the APK.** `install-android-matrix.mjs` compares the installed
  `base.apk` MD5 with the local APK; the final restore and the install after the mixed-release gate
  now cost seconds when nothing changed. The mixed-release runner restores with the current
  `app-debug.apk` so the next install can skip those phones.
- **Phones in parallel** (`scripts/lib/parallel-steps.mjs`, each lane on its own hub port, output
  prefixed by lane): the one-phone gates split across two phones with X3 on a third; 28 + 33 on
  the first pair while 09 runs on the second; spec 34 on all phones at once. Only one lane at a time
  launches the macOS app.
- **Rejected: parallel installs.** The phones' USB links differ (the C10 took 70 MB at 134 MB/s,
  the P30 at 0.9 MB/s); four parallel installs of the 204 MB APK left three timed out at 5 min.
- **Measured (1.0.159, 2026-10-17): 43 min 52 s** on the same four phones (was 68). Two lanes
  failed on port choices, both fixed: lane B's hub at 9178 served its page on 4099, and the web
  app maps only pages on 3001-4000 to their hub, so spec 12's browser peer never met the phone;
  and 09's hub at 9178 collided with the release-capacity hub 33 starts there. Lane ports now count
  down from 9078 (lane B 8978, 09 8878, spec 34 9078/8978/8878/8778), and the native config refuses
  a hub port outside 8080-9079.
- **Added 2026-10-17 (OPEN-67):** the Honor FCP (Android 16, SIM) is the fifth phone in
  `tests/matrix/devices.json`, which now lists phones in the sweep's qualified order (P30, C10,
  PH-1, FRD, FCP; 28 needs an Android 12+ second phone) and marks SIM phones for `--plan`. New
  steps: spec 29 again with both SIM phones on mobile data (~2 min), and spec 36 on all phones at
  once (71 s for five). Each parallel step writes to its own `test-results/android-sweep/<step>`
  folder; Playwright empties its output folder at start, which could delete a neighbor lane's
  failure screenshots and traces.

### Resource-scheduled full sweep (2026-12-17)

`npm run test:android:full` now prepares the release-1 fixture and ordinary current APK once each.
The mixed-release job reserves its two phones through the current APK restoration. The other
phones can run current-version scenarios while that job proceeds. The matrix installer checks
installed APK hashes concurrently and transfers only changed APKs, sequentially on the shared USB
hub. The final restore still checks every selected phone. The destructive sweep permits installation
of an older debug checkout when a newer debug version is already installed; the ordinary installer
retains its version check unless `ANDROID_INSTALL_ALLOW_DOWNGRADE=1` is set.

Before jobs begin, the sweep force-stops existing debug app processes on the reserved phones. The
offline Nearby gate uses a deliberately unreachable hub and starts no host servers; its three phones
stay reserved for the online gate, which puts their ordinary LAN back. Both gates keep their normal
Bluetooth discovery.

**Which jobs run side by side (2026-12-29).** The rules are in `scripts/lib/android-job-scheduler.mjs`:

- A **quiet** job has its own hub and starts the app without LAN or Bluetooth discovery (Android keeps
  these switches when it starts the node again after a crash). No phone of another job can meet its
  phones, so any number of quiet jobs run at once, on one phone or on several. Most jobs are quiet.
- The others look for people by radio, or use the public hub: match and chat, the closed phones, the two
  Nearby groups, the cellular jobs, the automatic exchange and the unattended answer. Of these, one job
  with several phones runs at a time, beside quiet ones.
- `beside: 'quiet singles'` (mixed release, match and chat, cellular with Wi-Fi) also keeps other pairs
  away; `beside: 'quiet'` (closed phones) keeps everybody away who could be heard.
- A job takes the phones that the waiting jobs need least, and nobody takes the last free phone that a
  waiting group needs. The permission test is each phone's last job.

**One set-up of the app for several tests (owner, 2026-12-29).** Wiping the app and starting it as a new
person takes 25 to 50 s on two phones. Specs that take their phones from the `phones` fixture
(`tests/e2e/native-app/helpers/phone-pair.ts`) get the people, and with `openChat` also the chat, that the
test before them left. A test that needs somebody nobody has met asks for `{ fresh: true }`. After a failure
the next test starts from an empty app, so one failure cannot spoil another test. In the sweep, `together(...)`
puts such specs into one job: profile rows with message recovery, the match alert with
the interrupted file, the match while away with the Back key, and the two walks. Named alone in
`ANDROID_SWEEP_ONLY`, each still runs by itself. Starter tags (43) stay alone: they count what two people have
in common, so nobody may have met before.

**Only some jobs.** `ANDROID_SWEEP_ONLY=id,id` runs the named jobs. Jobs that exist once per phone end with a dash:
`finish-` is the permission test on every phone, `core-` the unit tests (they also need `--with-core`). A name that
matches nothing stops the run with the list of names. Until 2027-01-01 it was skipped without a word, and the run said
that everything had passed.

**No waiting for the app's own long timers.** What only happens every 5 minutes or once a minute is asked for:
`__iinpublic_peer_test().aliveCheckNow()` (who on my Nearby list is still there) and the mailbox watcher's own
alarm, which debug builds take from adb (`letWatcherLook` in spec 48). The real periods are still checked: the five minutes in
`nearby-v3-service.test.ts`, the watcher's minute in Android's own list of alarms (spec 48).

**The order** starts from the rules above; `improveAndroidOrder` then tries 600 changes on the plan and keeps
what shortens it. The same phones always get the same order.

A new two-phone test should be quiet unless it is about finding people by radio: pass
`quietJourney, quiet` to `nativeJob`, and give its measured minutes in `JOB_MINUTES`. Its list of phone
sets must leave out phones on which a part would skip itself: the FRD lets nobody switch its Wi-Fi, a
phone with a SIM gets a message over mobile data. The summary names every test that skipped itself.

**Measured 2026-12-29**, the same five phones and steps: 57m49s one after another, 35m46s side by side, 32m38s with
shared set-ups, no waiting for long timers and the searched order (76 steps: four of the jobs now hold two).
`npm run test:release` runs the sweep and `test:all` at the same time, as a release does: 38 minutes for both,
twice. The phones then test a copy of the commit in `$TMPDIR/iinpublic-release-phones`, so commit first.

`npm run test:android:full:plan -- --timeline` looks at the connected phones (it changes nothing) and
prints which job would run when, and the expected time. A phone that is not in `devices.json` gets only
the portable core, because journeys clear the app's data; `ANDROID_SWEEP_EXTRA_PHONES=<serial>` lets it
take part in everything.

The host portable contract/unit tests and mobile embedded smoke run against the current APK's
already staged build while physical jobs are running. Once they have passed, each phone runs its portable
core in a gap between other jobs. The runner
verifies the current APK before that and checks every phone again in the final restoration. On
Android 10 and later, the isolated WebView and embedded-Node portable unit suites execute concurrently.
The standalone core command still builds its own artifacts. In the default full sweep, all ready
connected phones receive the current APK and core parity, including unconfigured core-only phones.
`NATIVE_APP_ANDROID_SERIALS` restricts every phase, including stale ADB test-file cleanup, to the
explicitly reserved phones.

The Place, match/chat, signed-chain, resync, sleeping-receiver, cellular and online Nearby cases prepare
independent phones concurrently. The cellular test waits for the actual broadcast audience in the
private room before sending. Offline Wi-Fi Direct preserves the established sequential group-election startup.
Directional browser engines launch concurrently with a 30-second launch deadline before clearing
the phone. All named engine assertions remain in the test.

Dry-run plans show eligible assignments with `npm run test:android:full:plan`. When another workspace
uses other phones on the same host, set `NATIVE_APP_E2E_GUN_PORT`, `E2E_PORT_OFFSET`,
`ANDROID_SWEEP_RELEASE_HUB_PORT_BASE` and `SMOKE_PORT` to separate the native, website,
release-capacity and embedded-smoke servers. Archived step rows
include individual start times and durations. The timing JSON includes `sweepWallMs` through report
generation. Compare this wall time and the actual Playwright results on the same hardware before
claiming the 10-minute target in OPEN-129. The Dec 15 four-phone baseline contained about 104
aggregate phone-minutes of test work, including failed cases. Even with perfect scheduling, five
phones would need about 21 minutes at those original case durations. The final 2026-12-17
four-phone benchmark completed in **23m10s** including restoration and report generation
(45.8% faster than 42m44s). It ran 41 Playwright cases with four failures. Three intermittent cases passed their isolated
retries, leaving the host Firefox launch failure reproducible. The earlier completed
optimized run took 28m08s with three failures. See OPEN-129 for the individual results and archived
run IDs. Following the 1.0.379 merge, the owner reserved P30 and M10 for this workspace. The two-phone
sweep completed in **28m09s** with 31 of 33 Playwright cases passing. Its cellular failure passed on
focused retry. Both phones also passed a sequential core comparison against the same APK. The
concurrent portable runtime suites reduced P30's elapsed time from 45.6 to 25.2 seconds and M10's
from 74.6 to 50.1 seconds. These measurements exclude the app launch and remain separate from the
full-sweep wall time. The three-/four-phone scenarios require a larger explicitly reserved matrix.

The completed five-phone benchmarks on the merged 1.0.379 checkout took **25m04s**, **21m58s**,
and **19m41s** respectively. The final run passed all 43 scheduled Playwright cases, including
Firefox and both cellular modes, and all five physical portable-core reports matched the host.
Every selected phone finished with the current APK. The final run's 87.7 phone-minutes of observed
device work imply a 17.5-minute lower bound at perfect five-phone utilization before build and
report overhead. OPEN-129 retains the 10-minute target and records the three full measurements,
interrupted attempt, alternate offline trio retry, configuration omissions, and archived evidence.

The next coverage increment was developed on 1.0.379 before release 1.0.381 and was excluded from
that release. It adds shell responsiveness, stopped-receiver DM recovery using the
same real matched conversation, automatic exchange, and three unattended-node journeys to the
default full sweep. The closed-Activity cases reserve an Android 11-or-older author. The portable
unit floor is now 1,952 IDs, matching the previous five-phone evidence. Peer setup runs concurrently,
the first-launch permissions test attaches to its existing second launch instead of starting a
third, and bootstrap uses a single bounded wait for a late location picker. The first expanded
run was interrupted by an overlapping physical sweep in another workspace, so its full duration,
D10 and permission results are pending complete exclusive-hardware verification. A focused retry
passed attachment serving, match/share, shell responsiveness, Place lifecycle, and permissions on
FRD and M10. The owner reserved the phones for release work before all retries completed. See
OPEN-129 for the verified partial results, unresolved failures, prior baseline, and remaining target.

The full and standalone portable-core runners now reserve each selected adb serial using a host
file lock on macOS and Linux before doing physical work. Each reservation is held by the sweep
process until exit, so independent worktrees with the updated runner can use disjoint phone sets,
while a conflicting sweep fails before it clears app data. Per-phone core subprocesses inherit the
parent's reservation. Dry plans and host-only checks acquire no phone locks. Standalone direct
Playwright invocations and older worktrees still require explicit coordination with the owner.

The corrected 1.0.382 development merge passed all 50 scheduled Android cases on five phones
in 34m19s and all 69 runner steps. Host and device parity covered 1,958 unit IDs per runtime
(1,957 passes, one expected skip). Permission tests now wait for the foreground Node service
after the dialog batch, setup avoids redundant navigation and broadcasts, and spare devices
can finish their parity checks while serial multi-phone journeys continue. The runner also
checks server ports and closes stale Wi-Fi Direct groups before starting the selected matrix.
The paired host `test:all` run passed all phases in 16m56s on the same source in an isolated
checkout. OPEN-129 records the failed initial 1.0.382 attempt, the ICU compatibility and
localized X3 fixes, the final reports, and the remaining timing target.

## Completion criteria

OPEN-59 is complete when the supported phone matrix records matching reports from Jest, host Node,
Android WebView, and embedded Android Node; the selected actor journeys pass at their required
device counts; native instrumentation covers the Android boundaries; and a missing expected lane
or contract is a release-blocking failure rather than a silent reduction in coverage.
