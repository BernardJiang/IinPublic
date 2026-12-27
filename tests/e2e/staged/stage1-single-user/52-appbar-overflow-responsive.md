# 52 — AppBar overflow responsive

covers: SPEC-3.6, SPEC-3.4, SPEC-6.5  <!-- auto-seeded; refine by hand -->

Width-matrix check of the `⋯` overflow (gui-redesign-plan §1/§6, test plan T2):

1. At 1024 and 768, Map, List and New Place appear inline. The icon legend stays in the menu.
2. At 390 and 320, Map and the full headcount stay visible. List and New Place move into the menu as space narrows.
3. New Place keeps its accessible name and opens the creation dialog from the menu.
4. Growing the window back to 1024 moves the contextual actions inline again.
5. At 320, Talks keeps Create talk inline and puts Pass, Like and Pin in the menu in that order.
6. In a short landscape window, the menu scrolls to its last item as focus moves. Resizing keeps focus, Escape returns it to More options, and Enter opens Statistics.
