# Test: the map saved on this device

covers: SPEC-3.3, owner 2026-12-31 ("OpenFreeMap should work online and offline")

**File:** `100-saved-map.spec.ts`

One user, with a stand-in for the map service whose every tile is violet:

1. The map opens and the user looks at an area: it is loaded and drawn.
2. The app starts again while the map service is out of reach: the same area is drawn, and the service is not asked at all.
3. The user goes to a town never looked at: the map stays empty there. When the network is back, it is drawn without a touch.
4. The user erases their data and keeps their ID: afterwards the map service is asked for everything again.
