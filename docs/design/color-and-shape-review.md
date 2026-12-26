# Colors, buttons, shapes and icons: review and suggestions (UI-34)

Owner, 2026-12-25, view 16 (Appearance): "I need color consistency cross all views/button/shape/icon.
Need review on this one. Suggestions are needed."

Status: **suggestions, nothing changed yet.** Counted in `src/web/styles/main.css` and the views on
2026-12-25 (branch `feat/view-review`).

## What is good already

The app has named colors (`--accent`, `--success`, `--danger`, …) for its four color schemes in light
and dark. Most views use them. The problems are where one color means two things, and where a view
uses a number of its own.

## Suggestions

| No. | Now | Suggestion | Work |
|---|---|---|---|
| C1 | Green means match, liked, 🤖 Auto **and** the Talk type Survey. | One meaning per color: orange = you can tap it, or it is chosen; green = yes, match, done; yellow = ✋ you decide; red = delete, error, unread. The Talk types keep blue (Flow), purple (Route) and pink (Pair tag); Survey changes from green to teal. | small |
| C2 | My chat bubbles are dark green, in every color scheme. | The soft tone of the chosen color scheme (`--bubble-sent` exists for this). | small |
| C3 | Some check boxes are blue (the browser's own), others orange. | Orange everywhere (`accent-color` once for the whole page). | small |
| C4 | The title of a Talk to answer is orange, the title of my Talk is black. Both can be tapped. | Titles black on both. The colored strip and its side already say which is which. | small |
| C5 | Gray and red text with fixed numbers in about 25 places (`#999`, `#c00`): hard to read in dark mode. | The named grays and red. | small |
| C6 | The map has about 20 colors of its own (blue, teal, green, yellow, slate). They ignore the color scheme and dark mode. | Four meanings: me = orange, matched = green, others = gray, a Place = orange 📍. A group of people takes the accent color, not teal. | medium |
| C7 | Buttons are 30 to 48 px high, in nine different heights. "Send" in a chat is a pill, "Save" is a box. | Three kinds: filled orange (one per screen), white with a border, red. All 44 px high with the same corner. | medium |
| C8 | Four corner sizes have names (6, 10, 14, 18), but about 40 places use other numbers (8, 12, 13, 15, 19, 22, 24, 26). | 6 for small marks, 10 for buttons, fields and cards, 18 for windows, round for tags and filters. The slanted card is for Talks only. | medium |
| C9 | 67 text sizes. | Five: page title, heading, text, small text, smallest text. | medium |
| C10 | The bottom bar has thin line icons, the top bar and ⋯ have emoji. An emoji looks different on every phone, and colored emoji compete with the content. | Line icons of the same family for every button; emoji stay in content (tags, 🤖 ✋, 📍). | large |

## Order

C1 to C5 first: small, and they remove what looks wrong at first sight. Then C6 to C9, one view group
at a time with pictures. C10 last, as a step of its own. A unit test can then refuse new fixed colors,
corner sizes and text sizes in `main.css`, so the views stay alike.
