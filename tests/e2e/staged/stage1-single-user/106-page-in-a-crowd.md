# 106 — My page in a crowd

covers: SPEC-5.1, SPEC-6.1

J-NEARBY-17. Ann has ten public Talks and 300 people around her; 25 more arrive, five a second. Her page runs four times slower
than this computer, about the pace of a phone. Everybody is on her list, her Talks are offered to all of them, and the page
never stops drawing for longer than 6 seconds (it takes about one).

The people are signed cards handed to her page; nobody answers, so what is measured is her own page. Before 1.0.544 it stood
still for half a minute (BUG-63): the whole outing was read and written once per person and Talk.
