# Closed right after

covers: SPEC-5.2, SPEC-31.9

What I just did is still there when I open the app again (BUG-5).

One user writes a Talk and turns on "Quiet now". Then, on the same browser profile:

1. the tab is closed at once;
2. the whole browser is killed (no chance to finish anything) one second later.

After opening the app again the Talk and the setting are both there.

Measured 2026-12-26 while writing it: closing the tab at once loses nothing. Killing the browser loses a setting changed less
than about 0.2 s before; after 0.5 s it is safe. A Talk is shown only once it is saved, so it is safe at once.
