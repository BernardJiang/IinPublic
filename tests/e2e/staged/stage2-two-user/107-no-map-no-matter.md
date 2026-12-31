# Test: without a map, Talks go on and the list is shown

covers: SPEC-3.3, owner 2026-12-31 ("map feature should not block talk exchange")

**File:** `107-no-map-no-matter.spec.ts`

Two users at the same spot, Ann and Ben:

1. Ben opens the map while the map service takes his requests and never answers. At the same time Ann writes a Talk.
2. Ann's Talk reaches Ben while his map is still waiting.
3. Nobody touches Ben's screen: within seconds the list takes the map's place, with Ann on it and a short note why.
4. Ben taps the map again when the service answers: it opens and stays.
