# 96 — One device core across browser tabs

covers: SPEC-31.3, SPEC-31.9

OPEN-91 P6. The tests use actual worker bundles, Gun and IndexedDB in one browser context/origin.

- Three tabs write different records concurrently, then each reads the complete set.
- Eighteen concurrent quota requests from three tabs admit exactly ten distinct Talks; the limit
  survives closing all tabs and reopening the host.
- Identical subscription IDs belong to separate tabs; unsubscribing one preserves the others.
- Tabs sharing the owner's identity can decrypt the same private record. Logging out one does not
  log out another, and a different identity cannot replace the active signer.
- Closing the first tab preserves the remaining tabs' data and restores their sessions when the
  storage owner or worker session changes. Deletions and acknowledged writes survive reopening.
- Both named SharedWorker and the Web Locks/BroadcastChannel dedicated-worker fallback are tested.
- Each worker also journals retries for mailbox, Talk and Nearby when success receipts are lost.
  The endpoint, Talk offer and Nearby runtime action are simulated.
- The adapters retry transient capability-probe failures without executing an unjournaled effect,
  then reprobe and journal again after switching to a surviving tab or replacement owner.
- A test-only worker-script interception injects a partial journal write. After its first intent
  reaches IndexedDB and the worker stops, each worker mode hides the incomplete command and repairs
  it on retry in a new host.
- Normal app startup in two tabs preserves identity, both tabs' confirmed edits, and private access
  after the first tab closes. Simultaneous first startup must create only one device identity.
- An author ledger command in one app tab appears in the other tab's synchronous view without
  reloading or manually requesting a snapshot. The remaining tab keeps updating after the first
  tab closes.
- Core collection edits in one tab update another tab's synchronous `appData` view as well.

Run the spec with `chromium`, or enable `E2E_WEBKIT_SUITE=1 E2E_FIREFOX_SUITE=1` and select the
`webkit-suite` and `firefox-suite` projects. Unconfirmed requests interrupted by owner replacement
may fail; writes are never replayed automatically merely because their acknowledgement was lost.
