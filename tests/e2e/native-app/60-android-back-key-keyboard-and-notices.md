# Native app 60 — Notices, keyboard, Back key, a late message, a withdrawn file and the map (two real phones)
covers: SPEC-7.6, SPEC-19.4

Alice and Bob match and chat, each on a real phone (the steps shared with the browser and phone-path specs are in `tests/e2e/journeys/`):

1. **J-DM-02:** Bob is elsewhere in the app; Alice's message shows a notice, and a tap on it opens the chat.
2. **UI-18, on each phone:** a finger on the message field opens the keyboard; the field and Send stay in sight, the tabs make room, and
   a finger on Send sends. The keyboard stays open and the message in sight, so an everyday question ("Are you there? Yes …") is typed and
   sent without a touch on the field and without the app asking about a Talk. The phone's Back key closes the keyboard, then the chat, a person, the statistics, a new Talk, the ⋯ menu, the people nearby and a
   settings page, one at a time. On a tab's first page it leaves the app, which comes back with the same page.
3. **BUG-9:** Bob writes with his Wi-Fi off; Alice writes later and leaves the chat. When Bob is back his older message is unread for
   her. Skipped where the phone denies `svc wifi`, or when mobile data carried the message.
4. **J-FILE-01:** a Talk turned off gives its file to nobody, turned on gives it again, deleted removes it.
5. **J-MAP-01:** Alice makes a Place; a finger on it on Bob's map opens it, and Alice sees Bob in it.

Touches go through Android (`input tap`), not through the page: a script's click opens no keyboard and also hits covered things.
Clears both phones' app data.

    E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
      npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/60-android-back-key-keyboard-and-notices.spec.ts
