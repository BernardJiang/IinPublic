# 53 — A phone with no storage space left

covers: SPEC-19.4, SPEC-11.1

Alice and Bob match and chat. Then Alice's phone is full: every write to its disk is refused. Alice writes a
message, which reaches Bob, and Bob answers. The app tells Alice that no storage space is left.

Once there is space again, the app saves what the disk refused, within about ten seconds and without a restart.
Alice's app is then killed and started again: all three messages are there. Before BUG-67 the one written on
the full phone was gone, and nothing had said so.

Two more tests erase the full phone, once keeping the ID and once everything. The app starts again without the old
Talk, as the same person or as a new one. Before BUG-68 the erase stopped with "Erase did not finish" and freed
nothing: it writes two small files before it deletes. In this test the disk gives room back only for a deleted file
of 100 KB or more, which is the megabyte the app holds for it.

What a full phone had already confirmed must also survive any number of starts (BUG-66):
`src/test/unit/radisk-write-journal.test.ts`.
