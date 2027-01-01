# 100-phone-width-layout

covers: SPEC-13.2, SPEC-26.2

Windows on a 360 px wide phone (GUI review 2026-12-23). A survey that cannot be saved shows the
reason on screen and saves once it is followed; "Your location" in Settings does not run past the
right edge; a Settings page opens at its top and ‹ returns to the same place in the menu; the question and answer boxes in Edit Profile are wide enough to type in; the Filters
button can be read in dark mode.
A Flow, a Survey and a Route each have their own look and say their type in words, a pair tag looks
different from a tag, and the Talk editor's answer boxes are wide enough and show no internal ids.
Settings → Appearance: Classic text and another background are shown at once and are still there after a restart; a new
user starts with colored text.
Told by the Android app that it is night, the page has the same colours as when the browser says so, and back (UI-48).
A tap counts while the keyboard still has a word open, as a Pinyin keyboard always has: the page does not jump back to the
text field under the finger (BUG-44, Chromium only). Who scrolled on from the text field stays there when the keyboard
changes its height; a field still in sight stays in sight (BUG-50).
When the keyboard shrinks only the visual viewport, the Talk editor fits above it in portrait and
landscape. Its bars give the form more space on short screens and return when the keyboard closes.
