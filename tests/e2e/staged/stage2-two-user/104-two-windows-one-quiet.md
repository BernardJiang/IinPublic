# Two windows, one "Quiet now"

covers: SPEC-5.3, SPEC-6.1

Alice has the app open in two windows of one browser; Bob is nearby and has her on his list (BUG-7).

1. In the first window she turns on "Quiet now – hide me". Both windows take her out of Nearby at once, and she leaves Bob's
   list. Until 1.0.471 the second window went on showing her for up to a minute.
2. She turns it off again: both windows are back in Nearby, and so is she on Bob's list.
