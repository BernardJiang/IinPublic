# Embedded-node domain recovery

A synthetic intent is committed and leased in a real embedded node, which is stopped and restarted
on the same data. The test verifies a new consumer reclaims the expired lease exactly once, completes
it, and sees only aggregate diagnostics. This tests host restart and lease semantics; it does not
claim delivery to a remote person or cover Android OS process management.
It also races conflicting v1 command IDs across aggregates and checks that the previous owner
cannot acknowledge a reclaimed lease.
The mailbox adapter also retries against the node after a simulated endpoint accepts an envelope
but its success receipt is lost. The endpoint and its deduplication are simulated, not a peer test.
