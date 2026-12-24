# 34 — A Talk sent before the link is up
covers: SPEC-3.4, SPEC-31.9

Alice and Bob, each on a simulated phone, are in a private room but not linked yet. Alice sends a Talk. Three seconds
later their link can open.

Until then the signals that open a link are held back on their way to the hub, longer than the phones wait for an
answer, so the offer is lost and must be sent again.

Checked: at least one signal was lost, and Bob has the Talk within 7 s of that moment.

Why: the node looked for a link once, found none and tried again only 15 s later, even if the link had opened in between.
On mobile data the first Talk took 17 s, three runs of three (BUG-2, 2026-12-24). Unit test:
`node-broadcast-catch-up.test.ts`. Real phones: `native-app/29`.
