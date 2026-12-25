# Test: Numbers lead on

covers: SPEC-13.1, SPEC-26.2, FR-SV-4

**File:** `97b-numbers-lead-on.spec.ts`

One browser at 390px with four own Talks (two Flows, a Survey, a tag) that four made-up people
answered. Every number is a link to what it counts, and `‹` leads back to the number (UI-19).

- Talks: "2 matches" on the row opens the two who matched.
- 👥 3 on the row opens those people, each with their answer to that question (UI-20).
- Results: the count of one answer opens the person who gave it; their page and back.
- Statistics: a person opens their page; "Answers received" opens them all.
- A Survey names nobody: no links in its results, no 👥 on its row, not among "Who answered my
  Talks", one line with its number among the replies.
- A tag's likes open the people who like it; "3 matches" in Contacts opens those Talks; the cards
  on a person's page do the same.

`E2E_PICTURES=<folder>` saves a picture of each page.
