# Phone path 39 — moving to another install with a backup file
covers: SPEC-31.14

The app from the website and the one from Google Play cannot replace each other, so a person moves by a backup file. Two tests,
each looked at from Bob's side, whom nobody told about the move:

1. **The move.** Alice and Bob have a match and a chat. She saves the file, says that she is moving, and her old copy shows only the
   next steps, also when it is opened again. Bob writes meanwhile. In a new install she chooses "I have a backup file", first with a wrong
   password. She is the same person, sees the old message and the one sent meanwhile, and Bob gets her next message and a new Talk.
2. **An older file.** She saves a file and goes on using the app. Three more Talks go to Bob and one comes back. Then the phone is
   lost and only the file is left. After the restore Bob gets her new Talk, she gets his again, and both write on. Without
   the rule for restored devices (spec §31.14) Bob's app refuses everything from her from here on.

The phone's shell (file picker, key store, restart) is a stand-in; on Android it is `DeviceBackup.kt`.
What it found while being written: the node's own mesh kept asking a stopped core, so saving never finished; and a device revived
inside the same process sent nothing to anyone, so the app now starts again.
