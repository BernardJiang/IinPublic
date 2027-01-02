# Places: leaving happens on its own

covers: SPEC-3.3, SPEC-31.7

Owner decision 2026-12-13: entering a Place stays a tap; leaving returns me to Nearby by itself, so
nobody stays "in the coffee shop" all day and missing from Nearby.

One user creates a Place where they stand (so they are a Resident there), then:

1. walks 26 km away: after the away time they are back in Nearby, with a notice saying they walked
   away; looking at the Talks tab and coming back leaves them in Nearby (until 1.0.471 the Nearby tab
   opened the Place again, which entered it);
2. enters the Place again from afar, on purpose: as a visitor they are not removed, even after twice
   the away time;
3. puts the app in the background briefly: nothing changes; then for longer than the idle time:
   when the app comes back they are in Nearby, with a notice saying the app was idle.

The real times (5 minutes away, 30 minutes idle) are shortened with `?e2e_place_leave=3000,4000,500`.
