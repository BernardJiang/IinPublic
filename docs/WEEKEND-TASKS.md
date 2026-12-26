# Tasks for the weekend of 2026-12-26 and 27

For whoever takes one: each task stands alone. The full list of open work is [TODO.md](TODO.md); this file goes away with the release.
The release is planned for Sunday evening 2026-12-27.

## Rules for every task

- Start from `origin/dev.claude`, in your own checkout and on your own branch, one branch per task: `weekend/<letter>-<short-name>`.
- Push that branch. Do not push to `dev.claude`, `dev` or `main`; no tag, no release, no deploy, no contact with iinpublic.com.
- **Ready by Sunday noon.** What is not ready then waits for the next release.
- Leave the version number, `docs/TODO.md` and `docs/completed.md` alone. Say in the commit message what was wrong, what changed and which checks ran.
- Own ports, or two checkouts stop each other's servers: set both `TEST_ALL_PORT_OFFSET` and `E2E_PORT_OFFSET`, Codex to 3000,
  Hermes to 4500 (Claude uses 0 and 1500).
- Before pushing: `npm run test:type`, `npm run lint`, `npm run test:unit`, and the browser specs of what you touched. The whole `test:all` is not needed.
- A test that fails once and then passes is not done: repeat it until the cause is known. BUG-13 was found that way.
- The five phones belong to one task at a time (E, then the release).

## Can be given to another agent

### A — Blocked words that are spelled around (UI-36) — done by Codex, merged in 1.0.471

- **Goal:** the filter also catches "f.u.c.k", "fuuck", "sh1t" and simple word forms, and never hides innocent words ("Scunthorpe", "class", "cocktail").
- **Files:** `src/shared/talk-intake-filters.ts` (`subjectTextMatchesBlockedTerms`, `normalizeDirtyWords`), `ContentFilter` in `src/shared/reputation.ts`.
- **Done when:** `talk-intake-filters.test.ts` has a list of words to catch and a longer one of words to leave alone, in English and Chinese. No new setting, no new text on screen.
- **Touches nothing else.** Browser only.

### B — Two start-up specs that fail (stage0 `baa`, `caa`) — done by Codex, merged in 1.0.471

- **Goal:** both pass. They expect "Contacts only" in the top bar, which no longer stands there. They are not in `test:all`.
- **Files:** `tests/e2e/staged/stage0-bootstrap/` only. If the app is wrong and not the test, write that down instead of changing the test.
- **Done when:** `npm run test:e2e:staged` passes these two, three times in a row.

### C — Contacts computes its list every one to four seconds (UI-6) — done by Codex, merged in 1.0.471

- **Goal:** find out what asks for it, and ask only when something changed. It costs battery and makes scrolling uneven on old phones.
- **Files:** `src/web/ui/conversation-list-updates.ts`, `peer-controller.ts`, `ui-manager.ts` (`displayContactsList`).
- **Done when:** a test counts the computations over an idle minute with Contacts open (before and after), and presence, new match and new message still show at once.
- Do not combine with D of another person: both touch chat updates.

### D — Browser test gaps (TEST-4) — done by Codex, merged in 1.0.471

- **Goal:** new specs for a file between a browser and a phone-like node, a slow or unreachable hub on WebKit, and a browser that is really offline (J-NEARBY-05).
- **Files:** new specs in `tests/e2e/phone-path/` and `tests/e2e/browser-matrix/`, each with its `.md`; the row in `docs/testing/journey-coverage.md`.
- **Done when:** each passes three times. App bugs found are reported with the failing spec, not fixed on the side.

### E — What real phones have not shown yet (UI-18, TEST-2) — done by Claude in 1.0.468

- **Needs the five phones, for one agent only; done by Sunday noon.** The app data of the phones used is cleared. Phones never use the live site (test hub only).
- **Goal:** install the current debug build; try the Back key on every page and the room for the keyboard; then specs for map taps (J-MAP-01), opening a message
  from its notice (J-DM-02), a deal (J-DEAL-01), a file withdrawn (J-FILE-01).
- Run 43, 44 and 45 once each; they are not in the full sweep.
- **Files:** `tests/e2e/native-app/`. App bugs are reported with a picture, not fixed on the side.

## Claude

- **E** Done in 1.0.468.
- **F — Messages out of order (BUG-9).** Done in 1.0.467.
- **G — Merge.** A to D merged from `dev.codex` in 1.0.471 ([record](completed.md#codex-weekend-2026-12-26)). Anything more that is ready by Sunday noon comes on top.
- **Open bugs:** BUG-15, BUG-7 and the coding part of BUG-6 are done in 1.0.472 ([records](completed.md#blocked-without-a-network-2026-12-26)).
- **H — Release test and release** on the owner's go: `test:all`, the phone sweep, the mixed browsers; any failure means a fix and a new run.

## The owner

- ~~Look at the new colors on a phone.~~ Accepted 2026-12-26 ("much better than before").
- **Saturday night, if wanted:** three charged phones unplugged for six hours with the screen off, then one hour of use (TEST-3, [steps](OWNER-TODO.md#open-76--unplugged-battery-measurements)).
- **If you go out:** take one phone along for a walk (BUG-6).
- Sunday evening: the go for the release.

## Not before this release

- **UI-34, the rest** (button heights, corners, text sizes, line icons): it changes every screen, and all of them were looked at for the colors only just now. First thing after the release.
- **BUG-4** (the hub wakes a phone for a connection; needs a new hub on the server first), **BUG-5** (an idle tab overnight on the live site; needs the new version there),
  **BUG-1** (a signed build idle for hours; the release makes that build).
- **BUG-8:** Play's own file on the website comes with the next Play upload.
- FEAT-2 to FEAT-10, TEST-5 to TEST-7, and iPhone, Windows and Mac (PLAT): unchanged, see [TODO.md](TODO.md).
