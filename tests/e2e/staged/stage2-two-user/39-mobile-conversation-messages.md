# Mobile Conversation Messages

covers: SPEC-3.2, SPEC-7.6, SPEC-19.4  <!-- auto-seeded; refine by hand -->

Bootstrap two users (MobA on desktop, MobB on a 390x844 mobile viewport) already matched via
the fast pair-direct setup, with both conversation overlays open. Verify B's conversation
overlay, message input, and send button fit inside the 390px viewport with no horizontal
page overflow. A sends two messages and B replies with one; all three become visible on both
sides. Confirm message bubbles on B's screen stay within the viewport width, the message list
is scrollable, and the send button is tappable (a real tap-driven send round-trips to A). The cursor stays in the
field after Send, so B types "How are you? I'm fine" without another tap, and it goes out without a question first.
Last the window shrinks to 360x201, what a small phone keeps above its keyboard: a message just sent is in sight there too.
