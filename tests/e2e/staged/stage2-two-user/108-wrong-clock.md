# 108 — Devices whose clock is off

covers: SPEC-19.13.6

One browser is eight seconds ahead, the other ten minutes behind. Both find each other in Nearby, a Talk is answered
as a match, and messages arrive both ways. Eight seconds were enough to be in nobody's list before BUG-57: a card for
Nearby signed more than five seconds "in the future" was refused, and nothing told the user.

`phone-path/52` runs the same with a phone three minutes ahead.
