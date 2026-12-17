# Test: Survey Analytics Dashboard

covers: SPEC-3.9  <!-- auto-seeded; refine by hand -->

**Features tested:** Survey response aggregation, analytics dashboard rendering, anonymity toggle, CSV exports, follow-up survey creation

---

## What this test does (in plain English):

1. **Tom, Jerry, and Bob join the shared Nearby room.**
2. **Tom creates a survey talk** (restaurant preferences).
3. **Jerry and Bob submit survey responses** with different answer sets.
4. **One tap on the row's 📊 stats line** opens the survey's results (not the editor); Tom closes it.
5. **Talks ⋯ → 📊 Statistics** shows the cross-Talk statistics: the survey by its title (never its id)
   and "Who answered my Talks"; tapping the survey row closes it and opens that survey's results.
6. **Tom opens survey analytics** from the long-press details popup too.
7. **Dashboard section checks:** Responses, Responses by day, and Responses by region are present.
8. **Anonymity default check:** Anonymous mode is ON and details are hidden.
9. **Anonymity OFF check:** Unchecking anonymity reveals concrete answer labels.
10. **Export checks:** Summary, day, and region CSV export actions each produce a download.
11. **Follow-up workflow:** "Create follow-up" opens talk editor prefilled as a survey titled `Follow-up: <original title>`.

## Verifications:

- ✅ Creator can open a complete analytics dashboard for survey talks, with one tap on the row's stats line.
- ✅ The cross-Talk Statistics (Talks ⋯) names Talks and people and opens a Talk's results.
- ✅ Aggregated sections render for total/day/region slices.
- ✅ Anonymous mode defaults to privacy-preserving view.
- ✅ CSV exports work for all major breakdowns.
- ✅ Follow-up survey creation launches with expected defaults.
