# 98 — A Talk lost on the way, while others keep coming

covers: SPEC-31.9

Alice sends Bob one Talk after another. One of them does not reach Bob's app, and neither does his
question for it reach Alice, as happens when a connection is replaced. Bob must see the lost Talk
within 8 seconds, while Alice is still sending, and every Talk in the end.

Before the fix (BUG-53, 1.0.532) each new Talk put off asking again: Bob saw nothing more until half a
minute after Alice's last one. The Talks go out 300 ms apart: with more than a second between them the
old code asked again in time.
