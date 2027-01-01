# Native app 62 — One real phone, turned (one phone)
covers: SPEC-26.2

1. **UI-8, PLAY-1:** upright and on its side, the page fills what Android's own bars and a notch leave free. The five tabs, the map, the
   statistics, the Talk editor, a settings page, a person and a chat have nothing past their edges, and the map shows its legend and
   credits. The turn does not load the page anew.
2. **UI-44:** a finger on the message field opens the keyboard. The field and Send stay in sight and the typed text stays through every
   turn; a finger on Send sends, and a line of the newest message stands above the field. Closing the keyboard brings the tabs back. The
   Talk editor's field stays in sight the same way.
3. **UI-47:** a window of another size (`wm size`, as split screen does) keeps the page and what is being typed.
4. **UI-48:** day turns to night and back (`cmd uimode night`): the page and what is being typed stay, and the colours follow, also on a page
   loaded anew at night. Skipped where Android does not do it on command (7 and 10).

Clears the phone's app data and turns its screen. Its own rotation setting and size come back at the end; a phone whose owner chose another
resolution skips 3. `E2E_TURNED_PICTURES=<folder>` keeps a picture of every page: numbers do not show an ugly one.

    E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<phone> \
      npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/62-android-turned-phone.spec.ts
