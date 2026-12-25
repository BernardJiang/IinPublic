# Test: First-Run Introduction

covers: SPEC-12.4, SPEC-13.2

**File:** `87-onboarding-walkthrough.spec.ts`

## What this test does

1. Opts into automatic onboarding on a clean device profile.
2. Confirms slide 1 opens with **Ask once. Answer once. Never repeat yourself.** and explains what the digital you does.
3. Confirms there is no Skip button or disabled Back button on the first slide.
4. Exercises Next and Back, then closes with the window's close control.
5. Closing the introduction opens the Talks tab by itself (OPEN-87). The incoming list starts with
   the starter tags of the UI language, grouped under icon headings, then the "Create my tag" prompt
   (it opens the editor on a tag).
6. The starter Talks (spec §12.4, 2026-12-15) are in My Talks as the user's own Talks, every one
   with Broadcast Off and no starter mark. The test turns one on with the normal Broadcast switch,
   edits another from its page in the normal editor (it stays off; ‹ leads back to the list), deletes a third with the row's ✕, checks that
   Contacts has no demo bots and no ✕ Remove, and after a reload the deleted one stays deleted and
   none is made again.
7. Reloads to verify the versioned seen gate and checks the durable Settings actions.
8. Repeats the introduction at a 320px phone viewport and checks navigation on Welcome, Talks, and
   Settings and horizontal overflow on Settings.

9. Starts a new user in a browser whose language is Chinese (zh-TW): the introduction, the tab
   names, the Talks filter row (收到 · 发出 · 标签 · 流程 · 问卷 · 路线) and the starter tags are all
   Chinese, and Settings shows Chinese as the interface language (owner 2026-12-19).

## Verifications

- The automatic experience is the straightforward introduction slide deck.
- Nearby, Contacts, and Talks show how to share a question, find a match, and build a follow-up.
- Settings explains user control and highlights open source and peer-to-peer design.
- The close icon is the only early exit; Back and Next provide unambiguous navigation.
- After the tour the user lands on Talks: the starter interest tags, and the starter Talks in My
  Talks with Broadcast Off, which behave like any Talk the user wrote.
- The introduction stays dismissed after reload while Help & Tour remains available in Settings.
- The shared web/Android UI remains usable at 320px.
