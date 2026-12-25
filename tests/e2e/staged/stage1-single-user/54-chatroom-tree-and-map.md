# Test: Nearby and Places list/map views

covers: SPEC-3.3, OPEN-40 Nearby UI and location privacy

**File:** `54-chatroom-tree-and-map.spec.ts`

One location-enabled user verifies that:

1. The list contains the current flat Nearby audience, not Global, L1-L4 tiles, or `_part_N` rooms.
2. Map view shows no retired Nearby audience-area shading or grid-room navigation. The public
   GPS blur box is a separate presentation overlay, not an audience boundary.
3. The real app's outgoing broadcast-progress and incoming-Talk handlers produce different map
   effects, which expire without replaying on match-data updates.
4. Tapping open map no longer offers retired grid-room travel. Meaningful travel uses Place pins.
5. Return to Nearby is disabled while already home.
6. Recording an exchange updates the map badge through the core-backed exchange view, reaches
   the device core, and removes the badge when the outcome changes to mismatch. Public points
   are deterministic fixtures; this test requires no second device or real peer delivery.
7. Double-clicking the star opens Me; a person opens the relationship page under Contacts; a
   connection opens only that person's exchanged Talks. Back returns to the same map position.
8. At a phone viewport, actual touch taps expose Open Me, Relationship, explicit Travel here,
   and Open Talks actions. The Talks chip can be removed; people with no exchanges have an
   explicit empty view. The panel of a connection covers the legend and the map credits, not the
   other way round. No physical phone is required.
9. List view puts self first, retains peer order, and places custom Places/sorting last. At 390px,
   real broadcast handlers show blue downward and purple upward effects along avatars, without
   targeting Places; refreshes preserve event identity and effects expire. Self opens Me and Back
   returns to the list.
10. Place member lists show self first and animate in both directions toward the visible member.
11. OPEN-127 uses a synthetic daily-track source to check the date control, approximate and
    partial coverage notices and clearing the layer on opt-out. No GPS or physical device is used.

## I am at the centre of the map, and it follows me

Gives the map my point and two people on my list to the north-east: my star must be at the centre
of the map (the view is fitted symmetrically around me so both are in view). Then moves me 20 km:
the view follows once, and my star is at the centre again. On three phones the star and my cell's
box were off-centre, and after a location update off the screen (spec 39, 2026-12-12).
Last, everyone on my list is in my own public cell (three phones on one desk). The ideal view
(owner 2026-12-12): me at the centre and my 1 km cell's box about 2/3 of the map's shorter side
(55–80 %), so my neighbours stand on its edges and people just outside show in the margin. Near
the edge of my cell I stay at the centre and the whole box stays on the screen.
Then the user drags the map: it stays where they put it even when the list changes, and the
"center on me" button brings the default view back (me at the centre, my whole cell).
Finally, on the move: I cross into the next cell only ~400 m on, and the view refits so I am at
the centre again.

While the map starts, a picture stands in: the world for a new user, my last view after a reload; it
goes once the real map is drawn. If I leave before the map has started it is dropped, and coming back
starts it again. A map I cannot see draws no frames, and draws again when I return to it.
