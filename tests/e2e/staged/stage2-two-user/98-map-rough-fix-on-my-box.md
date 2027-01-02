# Map: a rough fix next to me is on my box

covers: SPEC-6.3

OPEN-81 walk, 2026-12-13: the author's top bar said "3 nearby", but its map's 1 km box showed only
one browser user. The two GPS-less phones on the same desk (fix ±2 km) published 10 km squares
centred about 5 km away; the map dropped them (their centre was outside the view) or drew them
there.

Tom has a precise fix in Golden Gate Park; Jerry's tablet has no GPS and sits 100 m away with a
±2 km fix, so Jerry's card carries a 10 km square. The test checks that Tom's map shows exactly one green dot on screen (Tom's
"1 nearby"), standing on Tom's box. Owner rule: everyone counted in "N nearby" stands on my box;
other people in view keep their own point and colour.

Then the C10 case from the same walk: Jerry's rough fix drifts 600 m past the east edge of his
10 km square. The app keeps that square (hysteresis, so it does not flip), and Jerry's own map must
still draw his marker inside his box, not just outside it.

Heat: the hub's heat layer spreads Jerry's 10 km square evenly over its cells, so Tom's close view
shows only a thin slice of it and no hot spot at its far centre; the only whole-person heat cell
is in Tom's own 1 km square.
