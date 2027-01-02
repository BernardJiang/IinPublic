# 100-web-signal-frames-leave-memory

covers: SPEC-5.1, SPEC-28

The browser's core worker forgets expired WebRTC signaling frames (`p2p-signal/<pair>/<nonce>`),
as phone nodes and the hub do (`src/shared/gun-signal-sweep.ts`). Until 2026-12-14 only the Node
side swept them, so an iinpublic.com tab left open beside failing or repeated peer connections kept
every frame (+8-9 records per peer per retry in a local 30-minute idle probe) and crashed after
hours idle.

The spec writes an expired frame and a fresh one into the worker's Gun through the page's bridge,
then reads the worker's Gun memory (`gunMemory`, the browser's `/api/debug/gun-memory`) until only
the fresh one is left — within the sweep's one-minute period.
