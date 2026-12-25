# Phone path 36 — many Talks at once to a busy phone
covers: SPEC-5.2, SPEC-19.4

Ann sends Bob, who knows her, 300 Talks at once. Bob's phone node is stopped for 0.7 s of every second, as a
slow phone's is by its other work. All 300 must be on his Talks list, and each must have crossed the link about once:
less than 7,000 bytes received per Talk.

Found on two tablets on 2026-12-24 (BUG-3): the phone acknowledges Talks only when it has stored them, and the sender sent
everything not acknowledged again after 3, 6, 12 … seconds, so a busy phone spent half of its time on what it already
had. Without the fix this journey receives 19,300 bytes per Talk, with it 4,800. `native-app/51` measures the same with
1,300 Talks on real phones.
