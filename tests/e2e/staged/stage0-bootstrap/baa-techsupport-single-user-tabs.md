# Test: TechSupport Single-User Tab Traversal

covers: SPEC-3.1, SPEC-13.1, SPEC-12.4  <!-- auto-seeded; refine by hand -->

**File:** baa-techsupport-single-user-tabs.spec.ts  
**Features tested:** Full UI tab traversal for a single logged-in user — verifies every navigation panel (Chatrooms, Contacts, Talks, Me, Settings) renders correctly with expected elements.

---

## What this test does (in plain English):

Boots TechSupport from the stage 0 storage state, then systematically clicks through every top-level nav tab to verify key UI elements are present and populated. Acts as a smoke test for all pages of single-user functionality.

1. **Setup:** Restores `TechSupport Stage0` browser context, confirms the header shows "TechSupport" and the top bar shows zero other users.
2. **Places tab:** Clicks nav → verifies TechSupport appears in the Places list, with no other users or Global room.
3. **Contacts tab:** Clicks nav → verifies contacts list + filter name input + relation filter dropdown (with "Partners" option) + sort order dropdown (with "Relevance score").
4. **Talks tab:** Clicks nav → verifies talks list, In/Out and four Talk-type filters, plus the outgoing sort options.
5. **Me tab:** Clicks nav → verifies answers content and three tag-state checkboxes.
6. **Settings tab:** Clicks nav → verifies stage name input = "TechSupport", edit profile button, credit visibility toggle, profile languages, filter languages (en checked), storage inspector.

> **Why this matters:** Catches broken UI rendering after code changes. If any tab fails to render expected elements, the whole app is suspect. This runs before any multi-user tests as a first-line smoke gate.

---

**Helpers used:** `isStagePipeline`, `bootstrapTechSupport`, `assertStatusChecks`, `afterNav`, `afterSync`, `headless`
