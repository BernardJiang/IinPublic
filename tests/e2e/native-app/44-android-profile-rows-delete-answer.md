# 44 — Two real phones: signed greeting, rename, delete an answer, row gestures

covers: SPEC-3.1, SPEC-7.7, SPEC-13.7

Closes three real-phone gaps from `docs/testing/journey-coverage.md` (OPEN-121), using the same
journey steps as the phone route:

1. **J-SUPPORT-01:** on each phone there is exactly one TechSupport greeting, stored on the phone,
   naming the user, and its signature verifies against the compiled template.
2. **J-PROFILE-01:** Alice renames in Settings. Her welcome greets the new name and still does
   20 s later; Bob, on the other phone, sees the new name in the room's member list.
3. **J-ANS-01..03:** Alice corrects a Talk's title and broadcasts it, Bob answers it as a match, and both get the
   conversation. Bob deletes his answer from Me: it leaves his Me tab, and Alice's phone forgets
   how it decided the answer and withdraws the conversation.
4. **J-ROW-01:** Alice sends two tag Talks. Bob swipes one left (Pass) and one right (Like) with a
   finger (CDP touch events on the WebView). Alice's phone decides the Like as a match and both get
   the conversation.

Clears both phones' app data. Run with `E2E_REAL_ANDROID_JOURNEYS=1
NATIVE_APP_ANDROID_SERIALS=<a>,<b>`.
