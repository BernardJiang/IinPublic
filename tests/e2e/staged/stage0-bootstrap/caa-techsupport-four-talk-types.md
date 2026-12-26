# Test: TechSupport Creates Four Talk Types

covers: SPEC-3.6, SPEC-3.4, SPEC-12.4  <!-- auto-seeded; refine by hand -->

**File:** caa-techsupport-four-talk-types.spec.ts  
**Features tested:** Creating all four talk types — tag, flow, survey, and route — through the Talk editor. Verifies each appears in the Me/Answers tab with correct answers including context paths for route talks.

---

## What this test does (in plain English):

TechSupport creates one Talk of each type (tag, flow, survey, route) in the Talk editor, then verifies all four show up correctly in the Me/Answers tab.

1. **Setup:** Restores TechSupport from stage 0 storage state.
2. **Create four Talks in the editor:** Each with a timestamp-based run ID to ensure uniqueness:
   - **Tag talk** ("TechSupport food tag"): single yes/no question with appears as a liked tag in Me.
   - **Flow talk** ("TechSupport tennis flow"): single yes/no question with self-answer = "Yes, tennis".
   - **Survey talk** ("TechSupport food survey"): aggregatable question (Chinese/Italian cuisine) with self-answer = Chinese.
   - **Route talk** ("TechSupport job route"): multi-question branching — Q1: job searching? → Yes → Q2: engineering roles? → Yes. Verifies context path displays as human-readable "TechSupport job searching? -> Yes." NOT raw IDs.
3. **Verify Me/Answers tab:** All four source titles have visible answer rows. The saved Talks have the expected types.
4. **Verify answer rows:** 5 answer-outcome items match expected question/answer pairs.
5. **Verify route context path:** Child question row shows context path in display format, not raw questionId/answerId tuples.
6. **Verify the chatbot remembers them:** exactly 5 TechSupport-prefixed questions among the answers the device graph remembers (`__iinpublic_graph_remembered`).

> **Why this matters:** Exercises the complete talk-creation pipeline for every supported type. The route-talk context path check catches regressions where internal IDs leak into the user-visible UI.

---

**Helpers used:** `isStagePipeline`, `bootstrapTechSupport`, `createTagTalkViaEditor`, `createFlowOrSurveyTalkViaEditor`, `createRouteTalkViaEditor`, `afterNav`, `afterSync`, `headless`
