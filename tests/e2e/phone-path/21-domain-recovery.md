# Embedded-node domain recovery

covers: SPEC-5.2, SPEC-31.9

A synthetic intent is committed and leased in a real embedded node, which is stopped and restarted
on the same data. The test verifies a new consumer reclaims the expired lease exactly once, completes
it, and sees only aggregate diagnostics. This tests host restart and lease semantics; it does not
claim delivery to a remote person or cover Android OS process management.
It also races conflicting v1 command IDs across aggregates and checks that the previous owner
cannot acknowledge a reclaimed lease.
Mailbox, Talk and Nearby adapters also retry against the node after their success receipts are
lost. Their endpoint, offer and runtime actions are simulated; this is not a remote-peer test.
The adapters also retry transient capability failures and reprobe after node restart. The app's
periodic replay timer is stopped in this test so it cannot claim the test's synthetic intents.
