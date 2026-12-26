# 59 — Moving to a new install with a backup file

covers: SPEC-31.14

`phone-path/39` with the real Android parts: the document picker, the key store and the app's own restart.

1. Alice and Bob match and chat on two phones.
2. Alice saves a backup file into Downloads through Android's picker and says that she is moving. Her app shows the next
   steps only, also after it was closed and opened again. Bob writes to her meanwhile.
3. Her app's data is wiped, as an uninstall does. The new, empty app is someone else.
4. She restores the file from Settings, chosen in Android's picker. The app starts again by itself.
5. She is the same person: the old message and the one sent meanwhile are there, and both write on.

```bash
E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice>,<bob> npx playwright test \
  --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/59-android-backup-file.spec.ts
```

Clears both phones' app data. The file it made is removed; Android's list of recent files may still name it for a while.
Passed 2026-12-25 with each of five phones as Alice (Android 7, 10, 10, 14, 16; one of them in Chinese).
From Android 10 on the test chooses the file by keyboard: the list takes a finger, but not the taps `adb` makes.
