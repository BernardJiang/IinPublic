# Test: One page per Talk

covers: SPEC-13.1, SPEC-26.2

**File:** `97c-one-page-per-talk.spec.ts`

One browser at 390px with one own Flow. A tap on my own Talk opens its page (UI-21).

- Nobody answered yet: the page shows the title, what the Talk is (type, Broadcast, how long, how
  far), the question and both answers, and no empty figures.
- ✏️ Edit in the page's top bar opens the editor above it; closing the editor leads back to the page,
  and a saved edit shows on the page at once.
- One person answered: the same page counts them, an answer nobody chose stays with 0, and the
  count leads to who gave it; `‹` leads back to the page.
- The browser's Back leaves the page in one step.
