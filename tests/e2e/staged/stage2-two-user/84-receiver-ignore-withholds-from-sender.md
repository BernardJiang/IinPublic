# 84-receiver-ignore-withholds-from-sender

covers: SPEC-3.4, SPEC-3.9

Verifies that passing a Talk (the ✕ on its row; distinct from any answer the talk's author
provided) withholds the response from the sender entirely, for both a single-question flow talk and
a multi-question survey. The answer window has no "Ignore" button since UI-16: its own ✕ only closes it.

Part 1 (flow): Tom opens the Talk, closes the window with ✕ and the Talk stays; then he passes it on
its row. It appears only in his own Ignored filter view, and the sender receives nothing — no
exchange record at all, held for several seconds to rule out a slow mesh delivery.

Part 2 (survey): the same after a look at the first of three questions. Tom's Ignored entry holds
exactly one sentinel answer, and the sender again receives nothing. Contrast with 83, where an author-provided ignore-flagged answer
advances normally.
