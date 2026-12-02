# 46 — Two real phones: Place refusals, expiry and the map
covers: SPEC-3.3, SPEC-6.1

The real-phone counterpart of phone-path/03 (J-PLACE-08…12). One hub on the Mac's LAN address
with the release capacity (never the public hub), both phones reset once, four parts in order:

1. **J-PLACE-08** — phone 2 with a 3-Friend-mark minimum is told why and the New Room dialog
   does not open. Phone 1 creates a Place; its second one is refused ("You already have a room,
   <first>"), and the hub and phone 1's node list only the first.
2. **J-PLACE-09 + 12** — phone 2 types phone 1's name in other case and spacing, is told it exists
   and is moved into it. The Place id is anchored in the creators' cell, and both phones draw its
   block inside the map. Four Mac browsers on the same hub fill the cell to five Places; phone 2's
   sixth is refused ("already has 5 rooms") and is on neither the hub nor the phone.
3. **J-PLACE-11** — with nobody inside, phone 1's Place is aged 31 days on the hub and both phone
   nodes. The hub and phone 2 stop listing it; phone 2's running app (catalogue refetched every
   30 s here, 10 min in the app) drops it from its list and map, and phone 1 (its
   creator) still finds it under its own key.
4. **J-PLACE-10** — the hub is stopped; phone 2's new Place fails with "Could not create room: …
   reach the network" and its node keeps nothing new.

Opt-in (`E2E_REAL_ANDROID_PLACE_REFUSALS=1`) and destructive (clears app data on the two phones
named in `NATIVE_APP_ANDROID_SERIALS`). Hub port `E2E_PLACE_REFUSALS_HUB_PORT` (default 9179).
Runs in the phone sweep after native-app/33.
