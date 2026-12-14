# Test: Location Auto Assignment

covers: SPEC-6.3  <!-- auto-seeded; refine by hand -->

**File:** `27-location-auto-assignment.spec.ts`

**Features tested:** GPS mock support, explicit location refresh, automatic Nearby group assignment

## What this test does

1. Starts the app with the default test location, which places the new user in the automatic
   Nearby group (a `nearby_…` room).
2. Mocks browser geolocation to New York City and triggers the app's location refresh.
3. Verifies the user stays in the same Nearby group. Nearby is an adaptive partition
   (`src/shared/nearby-partition.ts`): one world-wide root group that splits by location only once
   it overflows capacity, so a lone user is not moved. The room is never Global or a `tile_…` room
   (both retired with the tile tree).

## A location update moves my point on the map

1. Waits until the map has my starting fix (San Francisco).
2. Moves the user to New York through the same location update.
3. Verifies the map's point (the star and my public cell's box) moved to New York too, not only my
   Nearby card. On three phones the card moved and the map kept the first fix, so every neighbour
   was drawn 20 km away and none showed (spec 39, 2026-12-12).
