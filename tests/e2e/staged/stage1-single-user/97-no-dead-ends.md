# Test: No dead ends

covers: SPEC-13.1, SPEC-26.2

**File:** `97-no-dead-ends.spec.ts`

One browser at 390px with an own Talk that two made-up people answered. Every page is left in one
step, and `‹` leads to where the page was opened from (UI-18, BUG-12).

- Statistics → a Talk's results → `‹` → Statistics → `‹` → Talks; the bottom tabs stay in reach.
- "View Responses" takes the place of the Talks list; it is gone after visiting another tab.
- Replies → a person → `‹` → the same replies.
- The chat says "Away" or "Online" as the other person comes and goes; its name leads to the person,
  its Talk title to the Talk, and `‹` leads back to the chat. A tap on a tab leaves chat and person.
- The phone's Back key (`__iinpublic_goBack`, asked by `MainActivity`) leaves one thing at a time and
  answers "nothing to leave" only on a tab's first page. A browser's own Back does the same.
