# Test: First-Run Introduction

covers: SPEC-12.4, SPEC-13.2

**File:** `87-onboarding-walkthrough.spec.ts`

## What this test does

1. Opts into automatic onboarding on a clean device profile.
2. Confirms slide 1 opens with **Build your digital you** and the repeat promise.
3. Confirms there is no Skip button or disabled Back button on the first slide.
4. Exercises Next and Back, then closes with the window's close control.
5. Closing the introduction opens the Talks tab by itself (OPEN-87). The incoming list starts with
   the starter tags of the UI language, grouped under icon headings, then the "Create my tag" prompt
   (it opens the editor on a tag).
6. The starter Talks (spec §12.4, 2026-12-15) are in My Talks as the user's own Talks, every one
   with Broadcast Off and no starter mark. The test turns one on with the normal Broadcast switch,
   edits another in the normal editor (it stays off), deletes a third with the row's ✕, checks that
   Contacts has no demo bots and no ✕ Remove, and after a reload the deleted one stays deleted and
   none is made again.
7. Reloads to verify the versioned seen gate and checks the durable Settings actions.
8. Repeats the introduction at a 320px phone viewport and checks for horizontal overflow and an
   accessible, in-viewport Next action.

## Verifications

- The automatic experience is the straightforward introduction slide deck.
- “Say it once. Let your digital you repeat it.” is the first slide's main promise.
- The Chatrooms slide says public Talks are shared automatically and does not refer to the removed
  Broadcast button.
- The close icon is the only early exit; Back and Next provide unambiguous navigation.
- After the tour the user lands on Talks: the starter interest tags, and the starter Talks in My
  Talks with Broadcast Off, which behave like any Talk the user wrote.
- The introduction stays dismissed after reload while Help & Tour remains available in Settings.
- The shared web/Android UI remains usable at 320px.
