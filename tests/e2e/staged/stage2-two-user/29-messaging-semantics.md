# 29-messaging-semantics

covers: SPEC-7.6, SPEC-19.4  <!-- auto-seeded; refine by hand -->

The four cases in `29-messaging-semantics.spec.ts` share a browser launch. Each starts with a fresh matched pair.

---

## from 29-messaging-concurrent-order.md

# Test: Messaging — Concurrent Interleaved Sends Converge to the Same Order

**Features tested:** Message ordering determinism under concurrent (non-sequential) sends from both participants, Gun-as-source-of-truth convergence, direct-p2p message store sort tie-breaking

---

## What this test does (in plain English):

1. **Setup:** Two users (A and B) are fast-matched into a direct-p2p conversation via `setupFastMatchedDm` (bypasses the talk editor/broadcast/response-modal UI — creates the same match/conversation outcome through the lower-level pair-direct mesh response path used by `talks-matching/03-mesh-response-match.spec.ts`).

2. **Concurrent interleaved sends:** A fires 3 messages ("A-msg-1/2/3") and B fires 3 messages ("B-msg-1/2/3") all via `Promise.all` — none of the 6 sends is awaited before the next one starts, on either side. This means messages can (and often do) land within the same millisecond, and the two participants' local Gun graphs can receive/process them in different orders.

3. **Convergence assertion:** All 6 messages must become visible on both A's and B's conversation view. Both sides' final rendered message order must be **identical** — not just "contains the same set," but the same sequence.

> **Why this matters:** Gun is the authoritative store for direct-p2p conversations (WebRTC is notify-only). Two peers racing to send at nearly the same instant is a realistic scenario (not just a test artifact), and message rendering must be deterministic — every participant must see the same conversation history in the same order, or "which message came first" becomes ambiguous and confusing in the UI.

---

## Product bug found and fixed

`GunMessageStore.collectAndDecryptMessages` (src/web/services/gun-message-store.ts) sorted messages by timestamp only: `messagesArray.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())`. When two messages share the same millisecond timestamp, `Array.prototype.sort`'s stability preserves the *pre-sort* array order — which comes from `Array.from(processedMessages)`, a `Set` populated in the order each peer's local Gun `.on()`/`.once()` callbacks fired. That firing order is peer-local and not guaranteed to match between participants, so A and B could genuinely converge on different final orderings for same-millisecond messages.

Fix: added a deterministic tie-breaker — when timestamps are equal, sort by message `id` (a durable string identical on both sides, embedding `Date.now()` plus a random suffix), making the final order reproducible regardless of local arrival order.

---

**Helpers used:** `setupFastMatchedDm`, `sendConversationMessage`, `waitForMessageVisible`, `teardownFastDmPair` (all from `tests/e2e/helpers/fast-dm-setup.ts`)

---

## Clocks that differ (BUG-9)

A's clock is put 30 s ahead. A asks, B answers twice, A replies. Both screens show the four messages in that order. Before the
fix each message carried only its sender's own time, so B's answers stood above A's question (seen on two phones whose clocks
were 1.4 s apart). A new message is now timed after the last one in its chat (`src/shared/message-time.ts`).

---

## from 30-messaging-read-state.md

# Test: Messaging — Unread Badge Lifecycle Persists Across Reload

**Features tested:** Unread conversation badge on Me nav, badge clear on open, durable read-cursor persistence in `localStorage` surviving a full page reload

---

## What this test does (in plain English):

1. **Setup:** Two users (A and B) are fast-matched into a direct-p2p conversation via `setupFastMatchedDm`. Both conversation overlays start open (part of setup warm-up); the test closes B's overlay so subsequently-arriving messages register as unread.

2. **A sends 2 messages** while B's conversation overlay is closed. B is on the Me tab: the Me nav button shows a notification badge once B's conversation-preview subscription (wired automatically when the conversation record is ingested) picks up both messages.

3. **B opens the conversation:** the badge clears, and the read cursor for this conversation is recorded in `localStorage['iinpublic:conversation-read-cursors']` (see `ui-manager.ts` `syncConversationMessageSummary`, ~line 7393-7422).

4. **B reloads the page.** The settings and conversation recovery journals must clear after
   reconnecting to storage. When the preview subscription returns both messages, the saved
   read cursor must keep the unread badge clear.

> **Why this matters:** Without a durable, per-conversation read cursor, a page reload would make every already-read conversation look unread again (the preview subscription necessarily replays history on re-subscribe). The cursor is what lets `syncConversationMessageSummary` tell "read before reload" apart from "arrived after."

---

**Helpers used:** `setupFastMatchedDm`, `sendConversationMessage`, `reloadAppReady`, `teardownFastDmPair` (`tests/e2e/helpers/fast-dm-setup.ts`, `tests/e2e/helpers/timing.ts`)

---

## from 31-messaging-history-order.md

# Test: Messaging — Long Alternating History Renders in Full, Identical Order on Both Sides

**Features tested:** Gun-backed ordered delivery for a direct-p2p conversation, support-channel vs pair-thread classification, reload recovery of the canonical pair history, >50-row conversation rendering, scroll reachability, and explicit unsupported-state coverage for message edit/delete controls.

---

## What this test does (in plain English):

1. **Setup:** Two users (A and B) are fast-matched into a direct-p2p conversation via `setupFastMatchedDm`.

2. **Classification check:** Both users have exactly one bootstrap TechSupport support channel, and the canonical matched pair conversation is present as a non-support thread with the other user's id.

3. **Warm-up:** Both sides send one throwaway message concurrently. This pays each side's one-off ~8s WebRTC connect-timeout cost up front (in parallel, not serially) so the timed, alternating loop below doesn't re-pay it once per sender.

4. **12 alternating messages**, strictly sequential (A, then B, then A, ...) — since sends are awaited one at a time there is exactly one unambiguous expected order.

5. **Real-delivery assertions:**
   - All 12 messages (the 2 warmups excluded) are visible on both A's and B's conversation view.
   - Both sides' rendered order exactly matches the expected alternating sequence.
   - The newest message is visible at the default (bottom) scroll position.
   - Scrolling `#conversation-messages` to `scrollTop = 0` reveals the oldest message.

6. **Large-history renderer:** The UI is then given a 54-message snapshot (2 warmups + 12 real-history rows + 40 bulk rows) on both pages. The test asserts all 54 message rows render and that both top and bottom scroll positions remain reachable.

7. The overlay has navigation, media tabs, attachment, one-time location, deal confirmation
   and send controls. Deal confirmation stays hidden for ordinary conversations. Individual
   message rows have no edit or delete buttons.

8. **Reload recovery:** B reloads, reopens the same canonical `conv_pair_...` conversation, and the 12-message ordered Gun-backed core history reappears in the same order.

> **Why this matters:** A conversation with real history (not just one or two messages) must render completely and in the correct order for both participants. The UI also has to keep bootstrap support separate from ordinary pairwise/manual messaging, remain usable once a thread grows past a compact smoke-test size, and keep unsupported destructive actions visibly absent until real product behavior exists.

---

## Verification

```sh
E2E_PORT_OFFSET=791 E2E_GUN_MEMORY_ONLY=1 DISABLE_HMR=true PW_WORKERS=1 \
  npx playwright test tests/e2e/staged/stage2-two-user/29-messaging-semantics.spec.ts --project=chromium
```

---

**Helpers used:** `setupFastMatchedDm`, `sendConversationMessage`, `teardownFastDmPair` (`tests/e2e/helpers/fast-dm-setup.ts`), `reloadAppReady`, `openConversationViaServer`.
