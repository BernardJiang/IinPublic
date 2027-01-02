# 98-match-collection-reached-and-late

covers: SPEC-3.6, SPEC-31.7 (OPEN-81 G7, walk 2026-12-13)

Tom and Jerry are in Nearby. Tom's match collection ("Collect nearby matches") is on.

1. Tom writes a Tag Talk and saves it without pressing 📣: a Tag Talk sends itself on save.
2. Jerry receives it. Before Jerry answers, Tom's running collection holds the Talk and lists
   Jerry among the people it reached.
3. Tom turns **Collect nearby matches** off, ending the collection.
4. Jerry likes the Talk. Tom's ended collection keeps Jerry's reply (a late reply), once.

On the walk, steps 2 and 4 failed: the self-sending Talk never told the collection, so receivers
appeared only after a catch-up resend, and the late reply had nothing to attach to.
