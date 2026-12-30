# Colors, buttons, shapes and icons: review and suggestions (UI-34)

Owner, 2026-12-25, view 16 (Appearance): "I need color consistency cross all views/button/shape/icon.
Need review on this one. Suggestions are needed." And later that day: violet and yellow are the base
colors of the whole app, not only of the icon; incoming and outgoing Talks have opposite colors; classic
black and white text must be an option.

Status: **C1 to C6 done in 1.0.463**. The shared controls now use a 44 px minimum height,
common corners and a shared type scale for main text and headings. Person, chat, graph, and
Talk editor and response headers reuse the app bar's line icons. Compact badges and labels
keep sizes suited to their content. [Completion record](../completed.md#shared-ui-controls-2026-12-30).

## The colors since 1.0.463

| Color | Means |
|---|---|
| Violet | Mine, going out, chosen, "tap here" |
| Yellow | From others, coming in, something new; ✋ I decide |
| Green | A match, liked, online, 🤖 answered for me |
| Red | Delete, block, error |
| Gray | Everything else: numbers, mismatch, away |

- A Talk's direction is a color (strip, border, background, title), its type is a shape and a pattern.
- The five appearances (Golden Hour, Plain White, Tropical Forest, Snow Mountain, Beach Sunset) change
  the background only. The colors above are the same in all of them. Day and night follow the phone.
- Color is never the only sign (checked with simulated color blindness, 2026-12-25: violet and yellow stay far apart,
  green and red do not). A match has its word, 🤖 and ✋ their icon, a Talk its side and arrow; online is a full dot and
  away an empty ring; good news starts with ✓, bad news with ⚠.
- Text: **Color** (new users) or **Classic**, which is black, white at night; links are underlined.
- All of it is at the top of `src/web/styles/main.css`; the map's copy, which cannot read CSS, is
  `src/web/ui/map-colors.ts`. `src/test/unit/color-tokens.test.ts` refuses a color number anywhere else
  and a text with less than 4.5 : 1 contrast, in every appearance, by day and night, Color and Classic.

The rest of this page is the review as it was written, before the change.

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
