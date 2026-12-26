# Test: Auto Linear Capture from DM Shorthand

covers: SPEC-3.6, SPEC-7.6

**File:** 31-auto-linear-capture.spec.ts

## What this test does (in plain English):

1. **Setup:** Tom and Jerry establish a direct-p2p DM conversation, same helper every other
   messaging spec uses (`prepareDirectP2PConversation`).
2. **Chinese shorthand triggers a mandatory confirmation.** Tom types `你喜欢咖啡吗？喜欢；不喜欢`
   and hits Send. The dialog shows the question and choices and waits for Tom to confirm.
3. **Answer chips appear on both sides.** Once confirmed, Tom's own copy of the message
   renders as a card with tappable `喜欢。` and `不喜欢。` buttons. Jerry receives the encoded
   message and sees the same choices.
4. **Tapping a chip sends a quick reply.** Jerry taps `喜欢。` and sends it back to Tom as an
   ordinary chat message. The tapped button becomes disabled.
5. **An ordinary sentence ends the capture.** Tom sends `那就明天见。`. The sentence sends
   directly and finalizes the capture session in the background.
6. **The captured line is now a real Talk:** Tom's own Talks/OUT list shows a new `flow`-type
   talk titled from the captured question, provable without needing to know its generated id
   in advance (searched by visible text).

## What this deliberately does NOT test (out of scope for this spec):

- The append-to-an-existing-talk-thread case (typing shorthand while already inside a specific
  talk's DM thread) — same underlying `finalizeCaptureSession` handler, different `scopeTalkId`
  branch; covered by unit tests (`flow-capture.test.ts`) rather than a second full E2E run.
- Everyday messages that must not be asked about (one answer, a link, a wink): `flow-capture.test.ts`, and
  "How are you? I'm fine" in `39-mobile-conversation-messages`.
- Declining the confirmation (sends as plain text, no talk side-effects) — straightforward to
  unit-test the underlying parse/decode logic; not repeated here as a second browser flow.
- Multi-line sessions with more than one captured question before the terminator — the merge/
  chaining logic (`TalkAutofix.fix` re-linking) is covered by unit tests
  (`FlowCapture.buildCapturedQuestions` / `assembleCapturedTalk` describe blocks).

**Helpers used:** `prepareDirectP2PConversation`, `afterLoad`/`afterSync`/`afterNav`/`afterAction`,
`attachE2eBrowserTabLabel`, `clearGunForStage2Spec`.
