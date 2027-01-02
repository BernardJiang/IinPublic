# Nearby and place chatrooms

Status: **accepted product design, revised 2026-10-24**
Tracking: `OPEN-40`
Supersedes: `room-tree-routing.md`, the Global-first cascade, visible L1-L4 rooms, and numbered
`_part_N` rooms  
Related: Technical Specification §3.3, §6.1, §19.7, §19.14, and §29

## 1. Product model

IinPublic has three independent ways to reach people:

1. **Nearby** is a personal candidate population derived from the viewer's blurred location area.
   Its visible page and automatic Talk audience contain at most `C` other online identities; a
   crowded area's larger candidate headcount can be traversed page by page.
2. **Places** are user-created map destinations such as a restaurant, event, club, or community.
   A user taps a pin to enter one deliberately. A busy Place remains one visible Place and may be
   browsed in personal member pages containing at most `C` other online identities.
3. **Contacts** are direct relationships independent of room membership. TechSupport exists only
   here; it has no room presence, map pin, headcount, or capacity exemption.

There is no user-facing Global room, geographic tree, country/state hierarchy, L1-L4 navigation,
or numbered overflow room. Internal spatial-index buckets must not appear as rooms or pins.

Exactly one stranger audience drives discovery and Talk exchange at a time: the automatic Nearby
page at the current blurred area, a Traveler's Nearby page at a selected map point, or one named
Place. Contacts may reconnect on demand without joining that audience.

## 2. Nearby placement and privacy

Each user has a **declared encounter location**. It is a routing choice, not proof of physical
presence:

- A phone may start from its current GPS location, blurred to the chosen precision. Exact GPS stays
  in local process/device storage.
- A web user must choose and confirm a self-defined location on the map before joining stranger
  discovery. Browser geolocation may center the picker, but it is neither required nor silently
  published.
- A traveler deliberately moves the encounter location to another point and starts the personal
  Nearby population for that blurred cell. Returning home recomputes or restores the home cell.

GPS can be spoofed and a map location can be fictional. IinPublic describes this as the area where
the user chooses to meet people, never as verified physical presence. BLE/LAN observations may add
useful proximity evidence but do not turn the location into an identity or truth claim.

Initial publication precisions are approximately 400 metres for **Close nearby**, 1 km for
**Neighborhood**, 3 km for **Part of town** (the default), 10 km for **Citywide**, and 50 km for **Regional**. These control how precisely a
device may place the user, not a promise about physical radio range. The selected precision defines
the user's blurred cell; the sparse-population fallback may search beyond it for the first `C`
people, but it must never publish a location more precise than the user's choice.

Every user has exactly one public location (product decision 2026-10-11). There are two kinds
(owner rule 2026-12-28, to be tuned later):

- **Normal user (Resident):** the device has real GPS, switched on, and the user stays at it. The point
  is that fix, blurred to the selected area size. This is the default on phones.
- **Traveler ✈:** everybody else. A point chosen on the map, a Place whose pin is not in the same
  blurred area as the real GPS fix, a phone with GPS switched off, a tablet without GPS (its place is
  an estimate from Wi-Fi), and every user of the website or the desktop app. Physical distance from
  home does not matter: someone with a real fix who stays at it is at home wherever they are.

The marker says how sure the place is, not where somebody is: a device without GPS still publishes the
square it stands in. How people were found does not matter either: a phone with GPS reached over
Wi-Fi or Bluetooth is a normal user, a tablet without it is a Traveler.

The marker is part of the person's own signed card, so it is self-declared. It is shown as a tiny ✈ on
the top-right corner of the avatar, partly over it, never as a separate icon or a "✈ Traveler" label.
The bottom-right corner belongs to the 🤖, only in the lists a Talk's numbers open: that person's
chatbot answered that Talk (`src/web/ui/avatar-marks.ts`).

The **area size** applies to either kind and defines the actual published blurred cell used for
Nearby counting:
- **Close nearby:** about 400 m.
- **Neighborhood:** about 1 km.
- **Part of town:** about 3 km, the default since 1.0.497 (owner 2026-12-28): the smallest size that Android and Google Play
  call an approximate location (3 km² or more; a 3 km square has 9 km²).
- **Citywide:** about 10 km.
- **Regional:** about 50 km.

One selected area size applies to both Resident and Traveler locations. A Traveler who selects a
new point keeps the same area size: only the cell moves. A user may choose a larger area at any
time; that both publishes a less precise point and deliberately broadens the population considered
local for Nearby. Changing the size changes the Nearby region, resets its first page, and is
presented with both consequences. It is not a hidden discovery-radius control.

Settings show the area in the user's distance unit (km or miles, one choice for the whole app).

**Retired choices:**
- **"Location off"** became Traveler.
- **"Contacts only"** is not a location decision. It is a Talk audience (§3.5).

A saved retired value migrates once:
- **Location off** → Traveler; nothing is published until a point is chosen.
- **Contacts only** → Resident at Neighborhood, with the Contacts-only Talk audience on.

A larger area reduces the precision of the disclosure but cannot guarantee anonymity. Repeated
activity, a sparse room, map requests and network metadata can still reveal patterns. Citywide and
Regional are privacy floors: capacity handling must use opaque identity lanes rather than subdivide
them into a more precise public geographic assignment.

Settings show whether a local location fix is available and the approximate disclosed area, never
the latitude or longitude. The exact fix may remain in device-local location services or cache. It
is never echoed in the UI, in logs meant for sharing, in room names, or in public records.

**Radio nearby is not a separate audience or location mode.** Bluetooth is one discovery-provider
switch, alongside Internet, LAN, and Wi-Fi Direct. Turning a provider on or off changes how the
device can find and reach eligible peers; it never changes the active Nearby page or Place.

Hashing a predictable cell is obfuscation, not location secrecy. The UI must state the approximate
area revealed by each mode. Exact coordinates, accuracy, and GPS timestamps are never public.

Wi-Fi Direct range cannot define the audience: radio reach changes with walls and hardware,
and physical nearness is not transitive. The active Nearby page or Place defines eligibility; BLE
can confirm and prioritize a currently reachable peer; LAN, Wi-Fi
Direct, direct Internet, and TURN are replaceable routes between the same endpoints.

### Discovery-provider defaults

On a phone, every supported discovery provider is enabled by default: Internet encounter discovery,
LAN discovery, BLE presence, and Wi-Fi Direct discovery. Settings expose one independent switch for
each provider. A missing platform capability, denied OS permission, or browser sandbox disables only
that provider and explains why; it does not disable the others. An ordinary web browser therefore
normally has Internet discovery and WebRTC routes, but no native BLE, Wi-Fi Direct, or LAN-NSD
scanner.

Enabling discovery does not mean eagerly forming every possible connection. All provider sightings
are deduplicated to the same verified peer identity and active-audience capability. The route selector
chooses LAN, direct Internet, Wi-Fi Direct, or relay without changing eligibility. Wi-Fi Direct must
never form an empty group and should form a group only when an eligible peer needs that route.
Scanning and advertising never pause (product owner, 2026-12-23); off screen they will adapt ([planned](#how-often-the-radios-work-adaptive-within-androids-rules-owner-decision-2026-12-27-planned)).

**Implemented policy (2026-10-10, `src/shared/nearby-discovery-policy.ts`).**
- **Network-free principle (product owner, 2026-10-11).** Every provider works with whatever
  network is up, and any working network is used to reach as many eligible peers as possible.
- **Cellular** is the only uplink switch. Off, discovery never uses mobile data; the hub is still
  reached over Wi-Fi/Ethernet.
- **Active seeker (product owner, 2026-12-23).** The app keeps looking for anyone it can talk to, over
  whichever connection there is; being online or offline must not matter to the person. With few users
  the internet connects them; once many people are nearby, local comes first.
  - The hub counts as reachable when it answers, whatever Android says about the network.
  - Wi-Fi and Bluetooth search is always on. The saving comes from not contacting the same person
    again, never from looking less: a gossip swap goes to whoever was asked longest ago, those never
    asked first.
  - All search runs in the phone's node (`src/node-app/nearby-local-search.ts`), so it goes on with
    the window closed. The Android service carries out the node's radio commands and reports what the
    radios hear (`NodeRadioLink.kt`, `POST /api/native/radio`, loopback with the app's token). The
    window only shows the state and passes the settings on.
  - Matches made while the window is closed are kept by the node and announced as one Android
    notification, however many there are; the first one makes a sound, more only raise the number.
  - Search is on by default. It stops only at the times and places the person set (Quiet places with
    Hide me, §3.5), or when Nearby is turned off.
- **LAN NSD** runs whenever the LAN switch and Wi-Fi are on.
- **BLE** keeps a beacon advertising and scans all the time, alone, in a group, online and offline.
  The Android side starts the scan over every 8 minutes, because Android silently turns a longer one
  into a scan that finds nobody.
  - Online, the beacon needs an already-granted permission.
  - Online beacons (and DNS-SD TXT) set an "online" flag (BLE bit 4, TXT `o`).
- **Wi-Fi Direct** does not depend on the hub.
  - Offline, discovery runs all the time and a group forms for any eligible peer the LAN does
    not reach, including an online one.
  - Online, it stays idle until an eligible OFFLINE peer is seen (its scan takes the radio off the
    Wi-Fi channel that carries the internet). The online phone then
    links with it so the two can exchange Talks, leaving one minute after no offline phone remains.
    Relaying the offline phone onward to the hub (bridging) is deferred (product owner,
    2026-10-11).
  - Two online phones never group; the hub and its matchmade link upgrade are their route.
  - Every eligible phone, online or not, takes part in the host election, so all sides agree on
    one host.
- **Eligibility** is a signed Place-scope proof for two members of the same Place, or a signed
  Nearby card admissible to the receiver's personal candidate page/local board. Nearby eligibility
  may be asymmetric. Compact BLE/DNS-SD values are only prefilters bound to rotating identifiers;
  a bare token prefix never qualifies. Talk exchange still requires full signed verification.
  Whoever a phone reaches directly over its radios is eligible for that phone's Nearby list from any
  published point (§3.7 "Close by").

### How often the radios work: adaptive, within Android's rules (owner decision 2026-12-27, planned)

Tracked as [FEAT-12](../TODO.md). Built so far: the open line to the hub (below, 1.0.526). Until the rest is, the policy above applies, on and off screen.

**Decision.** With the app on screen the search goes on as today. Off screen, every radio (Wi-Fi, Wi-Fi Direct,
Bluetooth, mobile data, GPS) works **as often as the moment is worth it**: no fixed interval, and never against an Android
limit. This replaces "never from looking less" (2026-12-23) for the time the app is off screen. The rest of that
rule stays: search never ends by itself, all of it runs in the node, and nobody is contacted twice for nothing.

**Rules.**

1. **Android's allowance is the ceiling, not something to get around.** If Android slows, delays or ends something, the app
   accepts it. No restart of a scan to escape its time limit, no wake-up by a sensor to replace a refused alarm, no request to be
   exempt from battery saving, no new permission for this.
2. **No single formula (owner, 2026-12-27).** Each radio has its own rule, because each costs, reaches and fails differently. A second set of rules says
   how they affect each other (below). Both sit in one place beside `decideDiscovery`, as pure functions fed by the signals
   below, so that one rule can be changed and tested without touching the rest. No radio and no service keeps a timer of its own.
3. **Ride along first.** When the phone is awake anyway (a message came in, the owner unlocked it, a network changed),
   everything due soon is done then, together. Only what cannot wait asks Android for a wake-up.
4. **The cheap wakes the costly.** The open request to the hub and Bluetooth at its lowest power are the ears. Wi-Fi Direct,
   local Wi-Fi search and GPS start when those hear something, or when they are the only way to find anyone.
5. **Being reachable does not slow down.** Messages and contact requests come through one open request to the hub, as soon as
   Android lets them. Only looking for people on our own initiative adapts.

**No server in the middle (owner, 2026-12-31).** A server-centred app has one line to care for: its server keeps everything until the phone asks, so a line that dies
unnoticed only makes things late. Here people reach each other, and the hub only introduces them and holds what cannot be handed over at once. That gives other rules:

1. **Being called costs nothing, asking does.** My card at the hub, on the local Wi-Fi and over Bluetooth lets others find *me*. A resting phone does not go on asking who is there:
   whoever comes near knocks. With nobody near it asks the hub only when its card goes out anyway, every 3 minutes, not every 30 seconds (1.0.526).
2. **A missed knock is a missed person.** Nobody brings two people together again later. So a knock that nobody took waits for 11 minutes, longer than a dead line can go unnoticed, and the phone then
   calls back itself (1.0.526). Until then it was gone after one minute.
3. **Direct links are silent or closed.** They open when there is something to exchange and close 30 seconds after the last use, as in [WireGuard](https://www.wireguard.com/quickstart/), which sends nothing while idle. An open
   WebRTC link asks for the other side's consent [every 5 seconds](https://www.rfc-editor.org/rfc/rfc7675.txt), so keeping one open "to be ready" is the most expensive way to wait.
4. **News spreads fast, silence slowly.** Swaps between neighbours follow [Trickle (RFC 6206)](https://www.rfc-editor.org/rfc/rfc6206.txt): the pause doubles while nothing is new and falls back at any change. Without the hub up to 5 minutes;
   with it, a slow repair every 10.
5. **The hub is one way among several.** Without it, Wi-Fi, Bluetooth and Wi-Fi Direct do the same work, and nothing above may depend on it alone.

**How one phone wakes another whose sleep it does not know (owner's question, 2026-12-31).** Phones cannot agree on a time to be awake, and need not: when a phone sleeps, its main
processor sleeps, not its radio chips. So one side always calls, the other always listens at low power, and the call itself is the alarm clock.

| Way | The sleeping phone's ear | The caller | Wakes it? |
|---|---|---|---|
| Internet | The Wi-Fi or mobile chip holds the open line to the hub | A knock at the hub, a message | Yes, at once, as long as Android lets the app use the network in deep sleep (seen on Android 10 and 14) |
| Bluetooth | The chip listens in short windows and passes on only our mark | Every phone announces itself four times a second, asleep too: the chip does it alone | Yes, when a window and a signal meet. No agreement needed, since signals come far more often than windows |
| Same Wi-Fi, no internet | The Wi-Fi chip takes what is addressed to the phone; what is sent to everybody often does not get through while it sleeps | A direct request to an address known from Bluetooth or an earlier search | Yes, once the address is known |
| Wi-Fi Direct | None: both have to search at the same moment | | No. It opens only after Bluetooth has woken both |

- This is why the Bluetooth filter matters (BUG-51): it decides who may wake the phone. With the old one every headset and watch around did.
- It is the pattern of the [contact-tracing apps of 2020](https://arxiv.org/pdf/2005.10187): announce about four times a second, listen for a few seconds every few minutes. Ours listens more often than that.
- **When the call is not heard, the note waits and the sleeper calls back**: a knock 11 minutes at the hub, a Talk or message in the sender's outbox and the mailbox, a card with the neighbours. Whoever wakes last finds the other's
  note, so one of the two is always awake at the decisive moment.
- **Not proven yet:** two phones asleep on battery, no internet, no common Wi-Fi: do they wake each other over Bluetooth, and how soon? To be measured (FEAT-12).

**The open line to the hub (1.0.526; owner, 2026-12-31: "follow the other popular or standard method to balance between power consumption and missing
opportunity to connect").** An idle phone keeps one request open at the hub (`src/node-app/hub-line.ts`). Mail and knocks come over it at once. How often it is renewed only decides how
long a dead line goes unnoticed: routers and mobile networks forget a quiet connection without telling anybody, whatever app it belongs to.

- **How long it stays open** is learned for each network (`src/shared/quiet-line-pace.ts`), in the way and with the numbers of the network library WeChat published
  ([Mars](https://github.com/Tencent/mars/blob/master/mars/stn/config.h)): 3½ minutes at first, one minute more after five good rounds, up to 9 min 40 s. After two lost rounds it goes back by
  80 s and stays there for a week. What differs from WeChat is what a lost round costs, which rule 2 takes care of. For comparison: [RFC 6202](https://www.rfc-editor.org/rfc/rfc6202.txt) calls
  30 s safe and 120 s tried for a browser's waiting request, which is what the page uses.
- **It counts as "the hub is there"** as long as the hub holds it, off screen. On screen the hub is asked every 30 s as before. Any other request without an answer ends that trust; the hub is
  then asked, and the line opened anew. Opening the app opens it anew too.
- **The mail alarm** asks for every 10 minutes while the line is up, for every minute while it is not. It also finds a line whose answer is overdue: a sleeping phone's own clocks stand still.
- **No pings.** Node's `fetch` pings an idle connection every 60 s, so the line does not use it (`quiet-get.ts`). The web server in front of the hub must not ping either
  (Caddy does so every 15 s unless `keepalive_interval` says otherwise).

**How the radios affect each other.** What is known so far; the list will grow with the measurements.

| Between | Effect |
|---|---|
| Wi-Fi Direct search and Wi-Fi | The search takes the radio off the channel that carries the internet: not while something is being sent |
| Bluetooth and Wi-Fi | They often share one antenna and the 2.4 GHz band; a strong scan can slow a transfer |
| Bluetooth and Wi-Fi Direct | Bluetooth finds the phone for little, Wi-Fi Direct then carries the data. Without Bluetooth, Wi-Fi Direct has to search by itself |
| Local Wi-Fi and Wi-Fi Direct | Someone reachable on the same Wi-Fi needs no group |
| Internet and all local radios | With the hub, it introduces people, and local search adds only those who are offline; without it, the radios are the only way |
| Mobile data | Each short exchange keeps the radio powered for some seconds afterwards: gather, do not trickle |
| GPS and the networks | A new Wi-Fi or cell says "moved" for free; GPS is asked only when that is not enough |

**It gets better step by step.** The first rules are a starting point, not the answer. The phone counts, for each radio, how often it
looked, why, what it found and what that cost (on the phone only; in the diagnostics a tester can save). Each change of a rule is tried
against the same recorded days and the same unplugged phones as the version before, and kept only if it finds as many people for less, or
more for the same. The measurements stay in `docs/testing/`, so that later changes can be compared.

**What it decides with.** All of it stays on the phone.

| Signal | Known to the node today | Effect |
|---|---|---|
| App on screen | yes | full pace |
| Charging | read for hosting a group, not for the pace | close to full pace; Android lifts its limits on a charger |
| Battery level, battery saver | level only | lower: slower, first Wi-Fi Direct and GPS |
| Android's own state: standby group of the app, deep sleep (`getAppStandbyBucket`, `isDeviceIdleMode`) | no | how many wake-ups there are to spend |
| What the last looks found | partly | someone new: look again soon; nothing, again and again: longer each time |
| A new place or network | network yes; place only while it is followed | look now; the same Wi-Fi for hours: rarely |
| How many people are around, and how fast that changes | yes | a crowd that changes: more often; a stable list: less |
| Someone is waiting (a Talk, message or file not delivered) | yes | sooner, on the route that reaches them |
| Which connection there is | yes | none: the phone's radios matter more; mobile data: fewer, larger exchanges |
| Quiet hours and places | yes | hidden: no search at all, as today |
| When and where I met people before (my own graph) | not used | later step: look more at such times and places |

**Android's limits it has to fit** (read 2026-12-26):

- Alarms on battery: [10 an hour in the "working set" group, 2 in "frequent", 1 in "rare"](https://developer.android.com/topic/performance/power/power-details); no limit on a charger.
- [Deep sleep](https://developer.android.com/training/monitoring-device-state/doze-standby) stops network access and Wi-Fi scans between short windows; alarms allowed in it
  come at most every nine minutes.
- Bluetooth: [lowest power is the default and enforced for an app that is not in front](https://developer.android.com/reference/android/bluetooth/le/ScanSettings); own [periodic scans are discouraged](https://developer.android.com/develop/connectivity/bluetooth/ble/background). Android's own way is a filtered
  scan that it reports through a `PendingIntent`; to be tried on the test phones.

**Where the app works against this today** (found 2026-12-26, version 1.0.478):

- The mail check asks for an alarm every minute (`MailboxWatcher`), 60 an hour. On the P30 it came every
  minute on the cable; unplugged, at minutes 0, 1 and 21. The allowance was used up, with nothing left for anything else.
- The Bluetooth scan runs at medium power and is started over every 8 minutes, to escape Android's time limit (`BLE_SCAN_RENEW_MS`).
- A visible phone keeps two requests open, one for mail (4 minutes) and one for contact requests (20 seconds), and has separate timers for
  its card (3 minutes), the check who is still there (5 minutes) and each link's signals (15 seconds).
- Without the internet, Wi-Fi Direct searches every 9 to 15 seconds for as long as the phone is awake.

**What has to change with it.** The hub drops a phone it has not heard from for 6 minutes (two card periods), and a card is valid for at
most 15. A resting phone must be able to say when it will report next, in coarse steps, and the hub and the other phones keep it that
long. The price: someone who left stays listed longer. People who are on screen keep today's short times.

**Order of work.** (1) Measure first: two unplugged phones that see each other, screens off, on our own hub: wake-ups, requests, who is found,
who is still listed. (2) End the four points above. (3) The counts, then the first
rule for each radio, one radio at a time, with its signals. (4) Longer listing on the hub. (5) The rules between radios. (6) Go on: measure, change one rule,
compare.

**The first version is done when:**

- an unplugged phone never uses up Android's allowance, and a message reaches it no later than before;
- the same code looks often in a changing crowd and hardly ever on a night table, shown by unit tests that play through whole
  days (at home, commute, crowd, hike without a network) and by a journey with one phone off screen;
- the phones' battery records before and after are in the test notes.

### One active-audience definition across every provider

The client derives one signed presence before starting any provider. It binds the active Nearby or
Place scope, privacy precision, current travel generation, rotating discovery identifier, expiry,
count-key revision, and signed global policy version. Every provider represents that same audience
capability in the form its payload allows:

| Provider | Room representation | Possible route after discovery |
| --- | --- | --- |
| Internet | Full signed presence under the active Nearby or Place scope | Direct WebRTC or TURN |
| LAN | Compact active-audience token in local service discovery | WebRTC over the existing LAN |
| BLE | Compact rotating active-audience token | Discovery and proximity evidence only |
| Wi-Fi Direct | Compact active-audience token; credentials negotiated after eligibility proof | WebRTC over the Wi-Fi Direct IP link |

Range changes which provider can observe a peer; all providers require the same room and global `C`
policy. Several observations of the same eligible count key become one logical peer: a
rotating discovery identifier may merge early observations, and authenticated SEA identity becomes
canonical after the handshake. Internet, LAN, and Wi-Fi Direct are route candidates attached to
that peer; BLE is evidence, not a Talk-body transport. Talk delivery and receipts are deduplicated
above the route layer.

A compact radio token is only a prefilter. Before exchanging Talks or forming/joining a Wi-Fi
Direct group, both sides verify the full signed presence, policy version,
same-audience eligibility, and identity. This prevents a truncated-token collision from becoming
access.

### The first user and the second arrival

For one user alone, location produces no match. The client still publishes one expiring presence so
the next user can find it. A phone also advertises that presence through enabled local providers on
all the time. It creates no connection and no lasting empty Wi-Fi Direct group. A
completely offline first phone must continue local advertising; otherwise an offline second
phone cannot find it.

If the second person is the only other online user, each user's `A` is one, so both personal Nearby
lists contain the other regardless of the distance between their declared locations. Internet
discovery therefore connects them. If their
devices are also physically within LAN, BLE, or Wi-Fi Direct reach, those providers report the same
pair and contribute routes/evidence to the one logical session. “Find each other in all possible
ways” does not imply that a radio can cross physical range or that a web browser gains native radio
APIs.

| First + second user | Available discovery | Result |
| --- | --- | --- |
| Web + web, online | Personal Nearby lists | They find each other; WebRTC may select a LAN host path, direct Internet, or TURN. |
| Web + phone, online | Personal Nearby lists | They find each other. The browser cannot scan native LAN/BLE/Wi-Fi Direct, but WebRTC may still select a same-LAN path. |
| Phone + phone, online and on one LAN | Internet, LAN, and possibly BLE/Wi-Fi Direct | Merge all observations into one peer; prefer the existing LAN and do not create an unnecessary Wi-Fi Direct group. |
| Phone + phone, online, physically close but not on one LAN | Internet plus BLE/Wi-Fi Direct | Merge observations; Wi-Fi Direct may become the local/free IP route without creating a second session. |
| Phone + phone, online but physically far apart | Internet only | They still find each other when the online population has no closer candidates. |
| Phone + phone, hub unavailable but on one LAN | LAN, and possibly BLE | Verify cached signed cards or one Place scope, cap each personal page at `C`, and exchange over LAN. Reconcile later. |
| Phone + phone, hub unavailable, no shared LAN, physically close | BLE/Wi-Fi Direct | Verify cached signed cards or one Place scope, elect one transport group, and exchange over its IP link. |
| Web + phone or web + web, Internet index unavailable | No common cold-discovery provider in the current architecture | No new session until Internet discovery returns or a future browser-compatible rendezvous path exists. |
| More than `C` Nearby identities in one blurred area | Personal paging | Nearby shows the full area headcount; each visible page contains at most `C` others and never leaves the area. |
| Any pair deliberately in the same Place | Same Place scope through every supported provider | Apply Place membership; home or traveler location does not alter that explicit audience. |
| Contacts-only user + stranger | Stranger discovery is disabled | No stranger exchange. Existing Contacts use their independent authenticated path. |

### Required web encounter location

A web user must choose **Set encounter location on map** before participating in stranger discovery.
The selection is intentionally self-defined and may be fictional. The client previews and snaps it
to the selected publication precision, stores it locally, and publishes
only the signed blurred encounter presence. **Use my current location** may center the choice when
browser geolocation is available, but requires confirmation. **Clear encounter location** leaves
Nearby stranger discovery. Choosing an encounter location is distinct from entering a named Place.
The confirmation states the approximate public area and that the map/tile provider may observe the
requested viewport and network address.

## 3. Historical adaptive shared-room model (superseded by §3.7)

This section records the v2 split/coalesce design and its experiment history. Nearby v3 in §3.7 is
the current product model and supersedes the shared-room membership, partition, capacity and travel
rules below. Sections explicitly revised after §3.7, including map privacy and Place lifecycle,
remain applicable where §3.7 references them.

One signed, versioned global capacity `C` limits every shared Nearby and Place chatroom. The current
value `498` is an arbitrary experimental default, not a proven optimum and not a room attribute. It
may change in a later signed protocol manifest after simulation and real-device evidence.

The automatic Nearby rule is:

1. While the total ordinary online population is at most `C`, all users share one broad Nearby
   group, so two users can find one another through Internet discovery regardless of distance.
2. When signed live occupancy proves a group has more than `C` members, a deterministic partition
   manifest replaces it with disjoint, geographically compact groups. Every member follows exactly
   one replacement derived from their blurred declared location before publishing new presence or
   radio advertisements.
3. Repartitioning continues only where capacity requires it until every active group has at most
   `C` members. Political borders, country databases, FIFO age, and visible `_part_N` rooms are
   never inputs.
4. Adjacent sparse groups that fit together may be replaced by one broader group after a sustained
   merge dwell. Split/merge hysteresis prevents churn. If the worldwide population eventually falls
   to two, they converge into one broad group.
5. A traveler selects a point on the map. The client resolves the active group covering that point
   and joins its shared roster with a traveler marker. If that branch later splits or merges, the
   saved travel point deterministically follows the correct replacement group. Return home resolves
   the current home point through the current partition manifest.
6. A client subscribes only to its active group plus bounded signed partition-control summaries. It
   never downloads a million-user broad-group roster after repartitioning.

The partition manifest is protocol control data, not a tree of chatrooms. Groups have no
user-visible parent, child, level, expandable node, or inherited room attributes. Repartitioning
replaces flat groups atomically; it does not create a navigation hierarchy.

**Simulation results (2026-10-17, `docs/testing/nearby-capacity-experiment.md`).** The production
split rule, driven at 2, 498, 499, 10,000 and 1,000,000 people for C = 32, 64, 128, 256, 498 and
1000:

- C ≥ 128 keeps every room at or below C in every population; direct links stay at most K = 12 and
  reciprocal. A member reads at most 24 lineage transitions.
- C = 32 and 64 fail at a million people: two 50,000-seat stadiums sit below everyone's privacy
  floor, the binary identity lanes exhaust the 24-level depth, and 1,449 (C = 32) and 436 (C = 64)
  groups reach C + 1 with no split left, where the server refuses further joins. C = 32 also needs
  32,378 splits, over the server's 16,384 transitions per checkpoint. C = 128 already reaches
  depth 24 in those stadiums, so it is the smallest value with no margin left.
- A crowd in one place splits down from the world root through empty quadrants: 499 people in one
  city at C = 498 move 10 times each before settling (OPEN-68), and coalescing climbs back one
  level per 3-minute dwell (39 min for one city at C = 128; 15-21 min at a million).

So the simulation supports keeping `C` between 256 and 1000; 498 is inside that range. Real-device
cost per room (OPEN-40-G2.5) still decides the value.

### 3.1 Implemented flat transition lineage

The v2 runtime represents the manifest as bounded, independently verifiable lineage fragments
rather than making every phone download every active group:

- Every signed protocol checkpoint derives one opaque worldwide root group. With no replacement
  transition, every declared location resolves to that same group.
- A room instance is immutable. A C+1 set of fresh, distinct, signed presences creates a
  content-addressed `replace-group-with-groups` transition to four compact geographic replacements.
  Only the overflowing group is replaced.
- Four active sibling groups may create a `coalesce-adjacent-groups` transition after their complete
  combined signed roster remains unchanged and no larger than `C` for the global merge dwell. The
  replacement is a new room instance, so an old cached split cannot create a split/merge loop.
- A client fetches and caches only transitions that replace its current group. It verifies the
  checkpoint, transition hash, replacement IDs, signed evidence, capacity, and dwell before moving.
  The ordinary active-room controller stops the old exchange before starting the new one.
- Offline startup replays only that cached verified lineage. Wider connectivity may reveal a later
  transition; reconciliation is eventual and never presented as global instantaneous consensus.

Locations are snapped locally to the selected privacy precision before choosing a geographic
replacement. Once a partition becomes finer than that disclosure floor, further capacity splits
use a deterministic SEA-identity lane inside the already disclosed coarse area. The group still has
one common roster; the lane does not claim more precise GPS. Twenty-four bounded decisions provide
enough final lanes for the million-person dense-venue test. If the final depth or bounded group index
is exhausted, admission fails closed instead of allowing a room to exceed `C`.

The rendezvous index aggregates and serves this signed evidence but is not trusted to invent a
transition: clients re-verify the member signatures and content-derived replacement IDs. As with
the rest of Nearby control, this proves signed declarations and observed rosters, not honest GPS,
one-human-one-key identity, or instantaneous knowledge across a network partition.

This restores the defining chatroom property: every member sees the same room identifier, roster,
capacity, and Talk audience. It also exposes a mathematical trade-off. An exact personalized
“nearest 498” set cannot be a shared chatroom because neighboring users can have different 498th
neighbors. IinPublic therefore promises a **locality-optimized shared room** of at most `C`, not an
exact per-user k-nearest set. Here, “closest shared group” means that the partitioning algorithm
keeps each room geographically compact while satisfying the stronger common-roster and capacity
constraints; it does not mean that every member's individual closest `C - 1` people are inside.
At a partition boundary, the map may offer the adjacent room as a deliberate travel destination;
the app does not silently join two rooms and double traffic.

For example, let room capacity be two and place four users on a line at `A=0`, `B=4`, `C=5`, and
`D=9`. Exact one-nearest choices are `A→B`, `B→C`, `C→B`, and `D→C`; these cannot become disjoint
two-person rooms because A claims B while B claims C, and D also claims C. A shared-room partition
must instead make a group decision, such as `{A,B}` and `{C,D}`. B and C are closer than their room
partners but every membership is symmetric, every member sees the same roster, and capacity is
actually bounded. The geographic split/merge policy chooses that shared consistency deliberately.

During an Internet partition, phones may reconstruct only a cached active room from signed
LAN/BLE/Wi-Fi Direct evidence and reconcile split/merge state when wider control data returns. This
is eventual bounded convergence, not an instantaneous global consensus claim.

`C` bounds eligible room population but does not require a full mesh. A separate global
neighbor/concurrency limit `K` bounds simultaneous direct peer connections and schedules Talk
exchange across the room. Both `C` and `K` are global protocol-manifest parameters.

### 3.2 Mixed location precision and visitable crowd cohorts

Users may choose different location-disclosure floors. A replacement decision uses a member's
blurred declared point only while the replacement remains no more precise than that member's
selected Regional, Citywide, Neighborhood, or Close-nearby floor. A member who has reached their
floor must be assigned by a deterministic cryptographic cohort decision, not by finer coordinates.
Consequently, coarse privacy can reduce geographic matching quality in a dense area; the product
must state that trade-off rather than imply exact-nearest membership.

Capacity-only decisions below a privacy floor are **crowd cohorts**, not smaller geographic rooms.
They share the same displayed encounter area, and the map must remain clamped to the member's
chosen disclosure area. It must not draw an identity-derived cohort path as a smaller location.
Geographic replacement may keep its four-way spatial split; the first implementation should
evaluate two-way cohort splitting so a `C+1` crowd is not unnecessarily scattered into four mostly
empty groups.

A stable identity hash selects a member's default cohort, but it must not permanently trap the
member there. A user may explicitly choose **Meet another group** within the same encounter area,
visit one cohort at a time, and later **Return to my default group**. This is cohort travel, not map
travel: it changes neither the declared point, privacy floor, home location, nor map traveler state.
A deterministic per-identity permutation plus local visited-cohort history should avoid repeatedly
selecting the same cohort or moving everyone in lockstep.

Switching cohorts uses a bounded two-phase handoff: reserve capacity in a different cohort, stop
the old room's discovery and Talk exchange, commit the target membership, and release the old
presence. A failed or full target leaves the old room active. The hard limit remains `C`; a separate
signed experimental target occupancy or headroom policy may keep seats available for movement.
Join time must not choose cohorts because decentralized clocks and partitions do not provide a
trustworthy global arrival order, and first-`C` batching would leave later users isolated.

The UI shows one geographic area or population bubble even when it contains several cohorts. It may
report that the crowd is divided for performance and offer another-group/default-group actions, but
must not restore a room tree, overlapping pins, coordinate IDs, or `_part_N` navigation. `C` bounds
the candidate roster and eventual pair set; `K` remains the direct bound on simultaneous P2P links.

This refinement initially applies only to automatic Nearby. The current Place protocol continues
to reject a new admission when its single audience is full and offer Nearby around its pin. Section
4.1 accepts visitable Place cohorts as a separately versioned extension; it must not be inferred by
reusing Nearby transitions or silently changing the meaning of an existing Place seat claim.

### 3.3 Implemented visitable-cohort control plane

The v2 control plane is implemented but activates only when a verified protocol manifest, the
client, and the index all advertise `nearby-visitable-cohorts-v2`. A legacy assignment never enables
it by itself. The implementation consists of:

- signed, expiring seat claims chained by stable public key, generation, and previous-claim hash;
- a separately signed, trusted experimental occupancy policy for target occupancy, cohort-count
  bound, and reservation lifetime, while the manifest's `C` remains the hard ceiling;
- bounded index state and summaries, serialized reserve/commit/cancel/release, deterministic
  winner selection, and claim-based reconciliation after index partitions;
- a client-side deterministic visit order with bounded recent history, full-target retry, one
  queued handoff at a time, safe default return, and committed-visit restoration before room startup;
- a write-ahead mixed-release migration that keeps v1 lineage rollback-readable and treats a v1
  identity-lane suffix as non-geographic forever.

The relay exposes signed policy, summaries, reservations, commits, releases, reconciliation, and
active-claim lookup. It deliberately does **not** expose a route for publishing bare transition
records: a transition contains an evidence digest rather than the signed claims themselves, so
accepting one from an arbitrary client would let it reshape the index without proving occupancy.
Indexes instead recreate transitions from verified reconciled claims. Transition creation is
deferred while any reservation at that level remains live, preventing a valid token from losing its
target between reserve and commit.

Native clients do not bypass their loopback embedded node for this control plane. When an upstream
hub is reachable, the embedded node forwards `/api/nearby-cohorts/*` metadata to the shared hub
index and preserves its exact HTTP status (`409` full/conflict and `503` unavailable are protocol
outcomes). When the hub is unavailable, the local index may continue only from verified cached
state and later reconcile signed claims; it must not pretend that an isolated local reservation is
globally authoritative.

When the hub is unreachable but same-room phones retain a direct authenticated mesh link, no phone
becomes the allocator. Each phone emits its own short-lived signed seat claim in bounded control
chunks. Receivers verify and re-originate only newly learned inner claims, so this reconciliation
does not depend on optional third-person Talk forwarding or on the Wi-Fi Direct group owner. Once a
phone has the same earliest `C+1` claims, it independently creates the same content-addressed
two-way cohort transition and selects its own replacement from the transition seed plus its stable
public identity. A portable capacity artifact carries those exact `C+1` signatures; a receiver
must reproduce the transition before applying it. Claim refresh keeps long-lived offline rooms
observable, and newly connected peers receive bounded snapshots.

On hub recovery, `/api/nearby-cohorts/peer-reconcile` accepts the portable artifact and descendant
claim chains, never a bare transition. The index verifies the historical claims at the decision
time, reconstructs the transition, applies its normal deterministic conflict ordering, and then
imports current descendants. Completely disconnected network components can still make temporary
different decisions; no implementation can promise instantaneous global capacity without shared
communication. Later signed-artifact reconciliation is the convergence boundary.

Automatic parent→child replacement is not a manual cohort visit. It follows the index's verified
capacity transition and carries no manual-selection proof; manual proofs remain restricted to
same-area, same-depth user choices. A three-phone Android 7/10/14 gate confirmed this distinction,
one shared index, a two-way `C=3` split, stable default placement, explicit visits, and Talk delivery
after receiver backgrounding.

The current offline Wi-Fi Direct credential join remains an Android 10+ transport. On the same
build, Android 10 and 14 formed an owner/client group with the hub unreachable and completed
bidirectional plus post-background Talk delivery; the available Android 7 phone could not join.
This is not evidence for a three-phone Wi-Fi Direct cohort, isolated BLE, or long-term battery cost.

**One owner per room group.** Before any group exists, phones elect a host (higher host score, then
lowest rotating id) and the others wait and join. Two phones can still both end up hosting: each
starts its group before it hears the other's hosting flag, or both run the 45 s singleton probe. That
happened in the field on 2026-11-09 (P30 + PH-1). Both stayed owners for 45 minutes, because owners
stopped scanning BLE and skipped planning, so nobody joined.

The rule now (`planOwnerConflict`):
- An owner whose group nobody has joined yet keeps scanning BLE.
- An owner that sees another same-room owner with a lower rotating id leaves its group, and then
  joins with the shared room credentials. Members of the group it leaves follow.
- Only the id decides, because both phones see the same two ids, while host scores change with
  charging and arrive stale. So exactly one phone yields.

Android's own group-owner negotiation (`connect` with `groupOwnerIntent`) is not used, because
credential groups bypass it and it can prompt the user.

The deterministic four-controller no-server flow, tamper rejection, bounded peer payloads, and
post-outage index import are automated; physical multi-phone validation remains required.

The flat UI is wired to the real traversal view-model. Runtime activation still requires migration
to supply a verified v2 default group; until then the existing v1 Nearby path remains authoritative
and the cohort controls truthfully show that no alternative group is available.

Automated gates cover 2, 498, 499, 10,000, and one million members, all four privacy modes,
geographic-to-cohort display invariants, concurrent admission/switches, restart, tamper/replay,
partition/reconnect convergence, geographic split/coalesce, and `K`-bounded direct scheduling. The
physical policy experiment remains separate: `498` is still an arbitrary experimental default and
must not be presented as an empirically optimal capacity.

### 3.4 People and density on the map (product decision 2026-10-11)

The map shows people so users can see where the crowd is:

- **★ me**, larger, drawn at my own public point, so I see exactly what others see of me.
- **Green dots** (current; to become "my N nearby only", see §3.7 "Planned: Nearby uncapped, two
  colours"): the complete candidate population represented by my Nearby headcount, including
  people on later pages. When my blurred area is sparse this is the nearest `C`; when it is crowded
  it is everyone in that area.
- **Yellow dots:** other Nearby-eligible identities in the visible area, outside that candidate
  population. They are shown from city zoom (10) upward. Someone currently inside a Place is not a
  yellow dot; the Place pin represents that active audience.
- **Place markers:** the Place type icon with its current room headcount in the marker.
- **Heat layer:** anonymous per-square headcounts, so density shows at every zoom.

**Public point.** The public point (`src/shared/public-location.ts`) is the only form in which a
location leaves the device. It is the centre of a grid square sized by the user's setting: about
400 m for Close nearby, 1 km for Neighborhood, 3 km for Part of town, 10 km for Citywide, and 50 km for Regional. A poor
GPS fix moves to a coarser square. Only a quiet place set to Hide me (§3.5) publishes nothing.

Everyone in a square publishes the identical point, so the exact fix cannot be recovered from a
snapshot. A dot keeps its old square until the device is 15% of a square past the edge, which
limits the edge-crossing leak. Sparse squares can still single someone out; coarser settings are
the remedy.

`users/<id>/location` and a Talk's `authorLocation` use the same public point.

**Map presence.** The hub's one active presence lease per countable identity is the source for the
people layer. It carries the active scope plus the signed public point when that scope is Nearby;
there is no second map-only presence that could keep a moved identity in two places. The viewer's
candidate-set result classifies a Nearby dot as green or yellow. Place-scoped presences contribute
only to their Place marker and the global online count.

The hub index:
- verifies the signature;
- rejects any point that is not a grid centre;
- binds an unlinked installation identity, or one linked multi-device identity, to one live scope;
- returns at most 500 individual or public-point-grouped dots per view, plus complete density
  squares (1/48 of the view per side). A grouped green dot carries a count so a dense candidate
  population remains represented without creating one DOM marker per identity.

### 3.5 Quiet places and Talk audience (product decision 2026-10-11)

**Quiet places** let a Resident go quiet automatically where they do not want to be seen precisely,
such as home or work.

- **Triggers:** a place with a radius (200 m – 2 km) where the device's own GPS fix falls, a daily
  schedule (for example 22:00 – 07:00), or **Quiet now**. Places apply only to Residents; a
  Traveler's chosen point is never "at home". The schedule and Quiet now apply to everyone.
- **Blur me more** (default) keeps the user visible but at the Regional area (about 50 km).
- **Hide me** leaves Nearby, removes the map dot and stops radio discovery.
- **Contacts stay reachable** in both cases.
- **Hide wins** when several triggers apply at once.
- **GPS refresh:** while the app is open, a Resident with at least one quiet place re-reads GPS every
  5 minutes, and once more when the app returns to the foreground. That is how arriving at a quiet
  place is noticed. Nobody else pays the battery cost.
- **With the window closed** the node follows the schedule and the places itself (owner, 2026-12-23): it
  hides or blurs when one begins and looks for people again when it ends. Where the phone is, a closed app
  does not ask (1.0.478, owner 2026-12-26: obey Android's limits, do not work around them): quiet places
  are noticed while the app is open, and my card stays where the app was last open.
- **"Follow my location while the app is closed"** (Settings → Location, off until switched on; so far only in
  builds that name Android's permission): the Android service (`LocationFollower.kt`) takes a fix from Android
  every 10 minutes and looks with GPS only after 15 minutes of silence. The node then hides at a quiet place,
  moves my Nearby card (never at a travel point or in a Place) and records the daily track if it is on
  (`PeerHostService.takeFix`). Switching it on, or saving a quiet
  place while it is off, brings up what it is for; only "Agree" switches it on, then Android asks for "Allow all the time" (`background-location-dialog.ts`, 1.0.491).
- **The daily track** is on by default (owner, 2026-12-23) and recorded by the node while the app is open: one short
  GPS look a minute (a few seconds) while the phone moves, never steady GPS. The window only draws it. It stops when
  switched off in Settings or without location permission.
- **How soon others notice:** the phone hides at once and tells the hub, which introduces it to nobody any more (before 1.0.474 it went on for up
  to 6 minutes). Someone who already had my card keeps it until their next check, up to about 5 minutes; it shows the area I was in
  before, never the quiet place.
- **A start while hidden stays hidden** (1.0.474): the quiet settings are read before the first room is chosen.

Blur is the default because hiding every evening from the same 1 km square outlines the home.
Settings say plainly that neither action is a guarantee.

Quiet places are stored only on the device. They are never published, synced or sent to the hub.
They are not encrypted at rest, because the only available key is stored beside them. This is a
deliberate exception to "IinPublic does not store a home or work address": the place never leaves
the device.

**Talk audience** (Settings → Talk Behavior) is one choice, independent of location:
- **Everyone in my room** (default).
- **Residents only:** no Talk exchange with room members marked ✈.
- **Contacts only.**

Contacts always pass. The audience applies to Talk offers both ways and to responses. Residents only
filters honest Travelers only: a spoofed GPS can claim Resident. It also excludes every website
user.

The **min/max distance Talk filter was removed**. The room already defines who is in range, and its
default 50-mile maximum hid Talks from members of the user's own room.

### 3.6 The room list (product decision 2026-10-11)

The flat room list replaces the retired chatroom tree.

- **Header:** "N online · M rooms". N counts distinct people in any room; TechSupport is a Contact
  and is never counted.
- **Your room first,** named after its area ("Around San Diego"). Then every other room with at
  least one person: Nearby groups and Places, flat, with no hierarchy.
- **Places near you:** below that, the nearest few discoverable Places that are empty right now (§4.2), so
  an empty Place can still be found and entered from the list.
- **Sort:**
  - **Nearest** (default): by distance from where you appear (your blurred or chosen point).
  - **Busiest:** most people first.
  - **Most room:** fewest people first.

  Distance breaks ties. The list shows 30 rooms at a time, with "Show more rooms".
- **Rows:**
  - A Nearby group is named by where it is from you ("0.6 mi W", or "Here" within 500 m). The
    nearest big city from the app's built-in city table is shown underneath as context
    ("near San Diego"). That table only knows major cities, so it is never used as the name.
  - A Place shows its own name, its type icon, and "Place · 0.6 mi W".
  - Nearby rows have no icon: a pin on every row carried no meaning.
  - Your own row is "Your room · near San Diego".
  - Rows that would read the same get "· 2", "· 3". Room ids are never shown.
  - The headcount reads "1 / 3 people", plus "· Full" when the room is full.
- **Title:** two lines, the room name, then "N users · M matches". Tap it to see the full text.
  While a room's member list is open, the title shows only the counts, because that screen has
  its own heading.
- **Full rooms** are shown greyed out and cannot be entered, because entering would force a split.
- **Tap a room** to enter it and see its member list:
  - Your own room just opens its members.
  - A Place is entered directly.
  - Another Nearby group is entered by traveling to its position. You become a Traveler ✈ in
    the group covering that point; 🏠 returns.
- **Map:** the same rooms appear as pins with headcounts. Tapping one does the same as tapping
  its row. Empty Places stay on the map as pins so they can be found and started.

**Where a room is:**
- A Place is at its public pin.
- A Nearby group is at the mean of its members' public map points (§3.4).

The hub cannot place a group from its partition path alone, because the hub cannot tell where the
geographic digits end and the identity-lane digits begin.

**Data source:** the hub serves `GET /api/active-rooms` from its in-memory room roster and the
map-presence index. Embedded phone nodes relay the request to the hub. The response shows no more
than the map already does: a position and a headcount per room.

**Map colours:** every other Nearby room is drawn as a dashed square in its own colour, with a
matching pin and a matching stripe on its list row. The colour is derived from the room id, so
everyone sees the same colour for the same room. Your own room keeps the solid green shading.

**Balanced lanes:** below a member's privacy floor, a split divides people by a lane hash rather
than by location. Each split carries a `laneThreshold`: the median lane hash of its own C + 1
signed witnesses. Members below the threshold take child "0" and the rest take "1", so the split
is roughly half and half (2 / 2 for C = 3) and less likely to split again. Every client
re-derives the threshold from the evidence and rejects a split whose threshold does not match.
Older splits without a threshold keep the legacy 1-in-4 identity digit.

**Known limit:** groups of the same area that differ only by identity lane cannot be targeted by
travel. Travel lands in your own lane.

### 3.7 Nearby v3: personal Nearby lists (accepted 2026-10-19, revised 2026-10-24)

Status: **the 2026-10-19 baseline and OPEN-85's 2026-10-24 authoritative presence/headcount
foundation are implemented; OPEN-86 E1–E4 (audience pages, directional radio eligibility,
green/yellow map dots, paging UI and bounded count refresh) landed on 2026-10-24 in
`src/shared/nearby-v3-audience.ts`, the hub and the client, and E5 browser/device qualification
passed the same day (see `docs/completed.md`).** There
is no prior official release to preserve, so v3 replaced v2 outright. The revision keeps personal
lists and removes no working transport, but restores yellow map dots, separates the uncapped
candidate headcount from the at-most-`C` visible page, and makes the user's selected blurred
location area the only geographic Nearby boundary. It replaces §3 to §3.3 and the Nearby parts of
§3.6. Places (§4) stay rooms, with the changes in "Places in v3" below.

**Why.** Room capacity exists only to bound traffic. It never required two people to share the
same list of nearby people, and making them share one is what costs the most today:

- a crowd in one place splits down one quadtree level at a time (10–20 room moves each; OPEN-68)
  and merges back one level per 3-minute dwell;
- every split record carries C + 1 = 499 signed presences (540 KB at C = 498), and every 15 s
  heartbeat re-uploads the phone's whole cached chain (up to 7.5 MB);
- in an arena, 30 groups share one map square and a user cannot move to any of them (§3.6
  "Known limit").

**Model.** Nearby is no longer a room. Each countable identity has a personal **Nearby candidate
population** and a visible list page of at most `C` other identities. The candidate population may
be larger than `C`; that larger number is the Nearby headcount. Two people's populations and pages
may differ, especially when they choose different blur sizes, and that is fine. Places (below) and
Contacts work as before.

#### Countable identity and one active presence

Headcounts count active identities, not verified physical humans:

- An unlinked installation has its own device-local identity and counts once. If one person uses
  two unlinked devices, they count as two; the protocol neither knows nor claims otherwise.
- Devices deliberately linked into one identity share one count key and count once while any of
  them remains online.
- One count key has exactly one current, expiring presence: Nearby at one blurred public area, or
  one `place:<id>`. Remembered home/travel points and inactive Places are not presences.
- A newer signed scope revision atomically replaces the old scope. Only a heartbeat carrying the
  accepted revision renews the lease; a stale linked device cannot renew or move the identity back.
  Linked devices receive and follow the accepted scope.

The hub's source of truth is therefore one lease per count key, not a sum of rolling per-location
windows. A login creates a lease; travel or an area-size change moves the same lease between Nearby
areas; entering/leaving a Place moves it between Nearby and that Place; logout removes it; and two
missed heartbeats let it expire. A move never increments the global total and never leaves the same
count key in both old and new audiences.

#### Nearby and global headcounts

For a viewer currently in Nearby, let:

- `G` be all live count keys in any active scope, including the viewer and people in Places;
- `A` be the number of *other* live count keys whose active scope is Nearby;
- `R` be the number of those identities whose public blurred point falls inside the viewer's
  selected blurred location area; and
- `C` be the signed maximum number of other identities displayed/reached on one page.

The displayed values are:

```text
online = G
nearby = min(A, max(C, R))
```

This gives `0 nearby · 1 online` for a singleton. If no more than `C` other Nearby identities exist,
all are shown regardless of distance. If more exist but the viewer's area contains no more than
`C`, page 1 is the nearest `C` worldwide and there is no page turn; changing people requires travel
or changing the selected blur size. If the area contains more than `C`, Nearby is `R` and page
turns traverse only those `R` identities. Exactly `C` fits on one page. The viewer is never included
in Nearby. Users in Places remain in `online` but are not in `A` or `R`.

Examples with `C = 3`:

| Live distribution | Viewer | Nearby | Online | Page behavior |
| --- | --- | ---: | ---: | --- |
| One identity | The only identity | 0 | 1 | No page |
| Two identities in different cells | Either identity | 1 | 2 | The other identity is the sparse fallback |
| 14 identities in one San Diego cell | A San Diego identity | 13 | 14 | Three rows per page, all pages stay in that cell |
| 14 in one San Diego cell and 6 in one Los Angeles cell | A San Diego identity | 13 | 20 | Three rows per page, San Diego only |
| 14 in one San Diego cell and 6 in one Los Angeles cell | A Los Angeles identity | 5 | 20 | Three rows per page, Los Angeles only |

In the last two cases, a San Diego viewer sees the other San Diego identities as green and Los
Angeles identities as yellow when they are in the viewport; a Los Angeles viewer gets the reverse
classification. If some identities enter Places, `online` stays 20 while each viewer's Nearby
population drops and the relevant Place markers gain those identities.

For a viewer inside a Place, let `P` be the number of distinct live count keys whose active scope
is that Place, including the viewer (its occupancy). The same header then shows (product decision
2026-10-24: self-exclusive, like Nearby):

```text
online = G
nearby = P - 1
```

The word `nearby` remains the compact UI label; in this state it is everyone else in the Place. The
room list and the Place's map icon keep showing the occupancy `P`.
The member list still excludes the viewer and shows at most `C` other members per page.

The selected blurred area is a deterministic cell represented by the published public point and
precision. Membership uses the other identity's published point inside the viewer's cell. This is
deliberately viewer-relative and may be asymmetric. Residents and Travelers use the same selected
area size; travel moves the cell without changing its size. Choosing a larger area discloses less
precision and may create a larger local crowd, so Settings must state both effects.

Counts update from the one presence transition, with no independent add-only counters:

| Event | Global `G` | Old audience | New audience |
| --- | ---: | ---: | ---: |
| New count key comes online or resumes its selected scope | +1 | — | Nearby area or Place +1 |
| Travel or blur-size change | unchanged | old Nearby area −1 | new Nearby area +1 |
| Nearby → Place | unchanged | Nearby area −1 | Place +1 |
| Place A → Place B | unchanged | Place A −1 | Place B +1 |
| Place → Nearby | unchanged | Place −1 | Nearby area +1 |
| Same-scope heartbeat | unchanged | unchanged | unchanged |
| Logout or lease expiry | −1 | active audience −1 | — |

Clients publish immediately on every transition and heartbeat periodically. The response carries
`online`, the active Nearby/Place headcount, pageability and a count revision. A graceful logout is
immediate; a crash disappears after the lease timeout. Other screens refresh on their next
heartbeat or a small count-revision notification, so the hub is authoritative immediately and UI
staleness is bounded by the refresh interval.

#### C is a manifest value, not a constant

`C` (498 today) is the signed protocol manifest's `chatroomCapacity`, never a number in code. A
later manifest may raise or lower it when real devices or networks call for it. Code, the model and
the tests take `C` as a parameter; the unit gate runs at `C = 32`, the experiment at 498.

v3 makes changing `C` cheap. Lists are personal, so nobody has to agree on a room's membership:

- a phone that accepts a new manifest trims its list to the new `C` (keeping the best-ranked) or
  lets gossip fill the extra slots;
- phones still on the old value keep working with the new ones: a list of a different length is
  just another asymmetric list;
- no protocol epoch is needed, unlike v2, where `C` decides when rooms split.

The manifest also carries the other v3 tunables, so they can change the same way: the gossip
period, cards per swap, card lifetime, the hub's sample size per cell and the incoming limits. The
v2 floor of `C ≥ 128` (OPEN-69) comes from the split depth and does not apply to v3; v3 sets its
own range once device measurements exist.

#### Planned: Nearby uncapped, two colours (owner decision 2026-12-13)

Not implemented yet; `C` stays 498 for now. Reasons: even 498 online people are more than a user
reaches today, and the idle-cost work (OPEN-124) left a long list cheap while the phone is quiet.
What `C` still bounds is the burst when a crowd is active: a Talk's fan-out, the Nearby list's
cards and the hub's introductions. That traffic grows with the square of the crowd (10,000 people
each sending one Talk: about 5 million deliveries at `C = 498`, about 100 million uncapped), so it
is revisited with measurements from a real crowd, not before.

The planned model, which replaces the candidate-population headcount and the green/yellow rule
below once implemented:

- **"N nearby" = the people I reach**: directly connected and receiving my Talks. In the near
  future `N` is not capped by `C`; while a cap exists, `N` is the people on my page.
- **Two colours only.** Green = my `N nearby`, standing on my public box. Yellow = everyone else
  online, out of my reach: people in my area beyond my page stand on my box as one counted bubble;
  people in other areas stay at their own points (reached by travel).
- **"M online"** stays everyone, everywhere, including people in Places.
- A crowd larger than `C` must be visible to the user (the yellow count on the box) rather than
  silently paged; moving to another page stays a manual choice.

#### Cards

A **card** is a signed, expiring record: count key, public key, active scope, scope revision,
timestamp, and—only in Nearby—the public point (§3.4, the centre of the selected blurred cell). The
owner re-signs it every few minutes. It carries no exact location and nothing private. A card
replaces both the Nearby control presence and the map-presence record. Compact, a Nearby card is
about 250 bytes.

#### Ranking: distance, then my own hash order

A list holds the `C` best cards by:

1. **distance** between public points (people in the same square tie);
2. **my hash order**, `hash(my key, their key, daily beacon)`.

The hash makes everyone's order different, so in an arena different people list different 498s:
everyone stays reachable and nobody is on far more lists than anyone else. It also gives a stable
order for reaching beyond the first `C`: page 2 is the next 498 in my order.

The order is **public**: anyone can compute where they rank in my list. That lets a gossip partner
send me exactly the cards I would keep, which converges far faster than a secret order. The
simulation compares both. A public order can be gamed by generating keys until some rank first for
one victim. Two rules stop that:

- the **daily beacon**, an unpredictable value the hub signs for each UTC day (its key can be
  pinned by the signed protocol manifest), changes every order each day;
- only identities that existed **before** that beacon count first in dense ties. The hub signs the
  day it first saw each key, and the card carries that proof.

(Implemented 2026-10-20; see "Daily beacon and identity-age rule" under the implementation plan.)

An attacker then has to register fake accounts before knowing where they will rank, which brings
them back to their population share.

#### Close by: whoever my phone reaches directly (NEAR-1, owner decision 2026-12-28)

The squares say where people say they are. A tablet without a GPS chip, a phone with its location
switched off or somebody with a 50 km square can stand next to me and rank far down, or outside a
crowded area. So the people this phone reaches **directly** over the local Wi-Fi, Wi-Fi Direct or
Bluetooth belong on its list whatever point they publish, and their links open first when Talks go
out. In a full list they take the places of whoever ranks last.

This is internal to the phone:

- **Nothing on the screen.** No mark, no label, and no other place in the list: they stand where
  their square puts them.
- **No position is made of it.** The app declares these radios `neverForLocation`.
- **Nobody is told.** The rank key, the group boundary and the counts do not know it. Whoever is
  listed only for being close by (`NearbyList.onlyBecauseClose`) is left out of digests, gossip
  offers, rumours and the hub's alive check; the phone asks them itself for their next card.
- **"Hide me" ends it,** as it ends the search: my radios stop and my phone answers no visit.

Same scope only: somebody in a Place is not close by for somebody in Nearby.

A radio signal is a rotating id, which names only people whose key the phone knows already. With a
phone it can call but not name (same Wi-Fi, or the owner of its Wi-Fi Direct group) it therefore
swaps cards **directly, phone to phone** (`NearbyClosePeople`, `POST /api/local/card`): the same
signed card everybody in Nearby gets, over private addresses only, never through the hub or the
shared Gun. A node takes only cards signed by their owner, from its own scope, at most six visits a
minute from one phone. Known people are not visited; the others again after 4 minutes, silent
phones after 30 s and then less and less often. Somebody not heard for 6 minutes is no longer
close by.

Limits: somebody heard only over Bluetooth can be named only once their card came another way; a
browser has no radios; one Wi-Fi can be a whole building.

#### The hub: counts and introductions, not lists

The hub never stores or serves anyone's nearby list. It keeps:

1. **One live presence lease per count key:** active scope, accepted scope revision, expiry, and a
   public blurred point only while the scope is Nearby. Global online is the number of distinct live
   leases. Nearby-area and Place counts query those same leases, so changing scope cannot count one
   identity twice. Aggregate indexes may cache the result, but must be derived from this source of
   truth rather than summed as an independent global count.
2. **Statistics:** live Nearby counts by blurred geographic cells and live Place counts. These feed
   the Nearby formula, Place markers, and the map's density heat layer.
3. **Introductions:** a bounded, rotating sample of recent cards per pyramid cell (64 in the
   model). Newcomers start from it. In a sparse area the sample holds most of the people there,
   because the hub cannot introduce lone people it does not know exist.
4. **Connection setup** (WebRTC signalling), as today.

The map endpoint returns a bounded set of live Nearby presences inside the viewport plus complete
anonymous density cells. The client classifies the candidate population green and other eligible
Nearby identities yellow. Yellow dots are city-zoom-and-closer detail; the heat layer represents
larger populations and wider zooms. Place-scoped identities are represented by one Place icon with
the room headcount, not by yellow person dots.

#### Finding the local population and the nearest-C fallback

The user's selected blurred cell, not a dynamically enlarged pyramid block or fixed-radius circle,
defines `R`. The hub first counts and samples that exact cell. If `R > C`, the first page is the best
`C` identities in the cell and later pages remain inside it. If `R <= C` while `A > C`, the pyramid
is only a search index for finding the nearest `C` identities across successively wider cells; it
does not redefine the viewer's region and it does not enable a second page. If `A <= C`, all other
Nearby identities form the first and only page.

The first page must be reachable without a page turn. A bounded rotating sample and gossip may
assist convergence, but the introductions contract must return or make reachable enough eligible
cards to fill the first `min(C, A)` positions; it cannot stop at `C` including the requester or rely
on a page action to complete page 1.

#### When the search runs

The candidate search is not repeated on every heartbeat. It runs only:

1. at first start;
2. when my public point changes: I travel to a point on the map, or my GPS moves to another square
   (past the existing 15 % edge hysteresis, §3.4);
3. when my selected blur size changes; or
4. when my list has emptied, for example after a long time offline.

Otherwise gossip keeps the list current, and newcomers find me through it. A newcomer, someone who
moved, and someone whose card changed swaps with the **three nearest** people at once. A crowded
blurred cell never searches outside itself. A sparse cell may use the pyramid to fill page 1, but
that wider search does not become a pageable audience.

**Places near me** use the same pyramid, with Place counts per cell instead of people. Places are
public descriptors the hub already holds (§4.2), so this is an ordinary hub query. The list looks
at the 3×3 block at the finest level and climbs only while the block holds fewer Places than the
list shows (the nearest few). In a city with many Places it never leaves the finest level. Entering
a Place does not run the people search; the Place's own sample seeds its member list.

#### Gossip

Every gossip period (30 s in the model), each phone swaps cards with one person from its list:

1. Pick a person at random from the list.
2. Send a compact digest of the cards I hold (for example a Bloom filter of keys and freshness).
3. Each side sends up to 32 cards: its own fresh card, then the cards the other is missing or holds a
   much older copy of, ranked the way the other would rank them.
4. Merge, verify signatures, keep the freshest copy, drop expired cards, keep the top `C`.

**Online, these swaps are only a slow repair** (revised 2026-12-13, next subsection): news travels
as a rumour, the hub vouches for who is still there, and a phone swaps once every 10 minutes. The
rules below hold while the hub is unreachable.

While nothing changes, the period stretches (OPEN-124, 2026-12-06): each swap that adds or drops
nobody doubles the time to my next one. The cap leaves a reissued card about three spreading rounds
per doubling of the list before it expires (card lifetime / (3 · ⌈log₂(n+1)⌉), at most 5 minutes,
never below the regular period): 100 s for 4 people, 150 s for 2, the regular 30 s for a full
list. Someone new or gone, my own card changing, or a move goes back to the regular period at once.
On phones each swap opens a WebRTC link, so idle swaps every 30 s cost a knock and connect each.

A card nobody refreshes expires after 30 periods (15 minutes). A swap that gets no answer is asked
once more at once (a link may still be opening), and a second silence removes that person; only a
newer card of theirs brings them back. A link that cannot be opened (a delivery gives up) is no
proof that someone left — under load or behind a strict NAT a live phone can fail to connect — so
it only triggers that swap; the mailbox carries their Talks meanwhile (implementation note,
2026-10-19: dropping people on link failures emptied six live lists under load). A knock carries
the knocker's card, so the person knocked has the knocker on their list before the link is up.
Gossip uses whatever link exists: Internet, LAN, Bluetooth or Wi-Fi Direct. Offline, the phones I
can reach are my list: a phone that cannot reach the hub posts its signed card on a **local board**,
a Gun channel per level-10 map cell (about 39 km) under `p2p-signal`, which every node keeps in
memory only. Offline its Gun is peered only with the phones it found over LAN or Wi-Fi Direct, so
only they read it; each reads its own cell and the eight around it, merges the cards like
introductions and swaps with anyone new at once. Back online it stops posting
(`nearby-v3-local.ts`, `GunNearbyLocalBoard`). Phones that reach each other directly also swap their
cards without the board, so they list each other from any distance between their points ("Close by"
above).

#### Spreading news and staying listed (OPEN-124, revised 2026-12-13)

**Why.** Under the rules above, one arrival set off a chain reaction: everyone whose list gained the
newcomer went back to swapping every 30 s, so the whole area swapped fast for minutes, mostly
trading cards the other side already had. And an area with no arrivals never went quiet, because
every card expires after 15 minutes and had to keep travelling by gossip to stay listed. Each swap
costs a knock and a WebRTC link on two phones (measured: an idle phone spent about 6–9 % of a CPU
core, 2026-12-13).

The fix separates two jobs that gossip did at once: **spreading news** and **staying listed**.

**1. Staying listed: the hub vouches, online.** Every phone already heartbeats its card to the hub
(its presence lease, two reissue periods). Every 5 minutes a phone asks the hub which people on its
list are live in its scope (`POST /api/nearby/v3/alive`, the list's public keys, at most `C`; the
answer is only the live keys — no cards, no points). A vouched card stays on my list past its
signed expiry until the next check plus a margin (10 minutes); a person the hub does not vouch for
leaves my list at once, unless their card is under a minute old. So departures show within about
5 minutes, faster than 15-minute expiry, and an idle area needs no mesh traffic to stay listed. A
plain reissue (same point, scope and name) no longer travels by gossip online. A vouched card past
its signed expiry is kept, but never offered to anyone else: others hold or fetch their own copy.
The hub answers only "live in this scope or not", as for Contacts online; a person who moved to
another scope reads as gone, and their own rumour brings them back where they still belong.
Offline, the hub vouches for nobody and the 15-minute expiry with gossip refresh stays as above.

**2. Spreading news: a rumour with feedback** (rumour mongering, Demers et al. 1987). News is a
card that enters my list or changes a held card's point, scope, traveler flag or name — never a
plain reissue.

- The newcomer (or someone who moved, or whose card changed) swaps with the three nearest people,
  as before. That swap is how they hear of the newcomer.
- A phone that learns news forwards it once, as a one-way **rumour** message (`nearby-gossip-rumour`:
  the card and a hop count), to people on its list no nearer to the card's point than itself (in one square all are
  equally far; "farther" left them all out until 1.0.543, BUG-61), those nearest itself first (nearest the card first left out the person at the edge of a group, 2026-12-23),
  skipping the card's owner, the person it heard it from, and anyone it already knows has it.
- Each receiver answers **new** or **known**. The forwarder stops at the first **known** (the
  news has reached people who know it already) or after two **new** answers, and makes at most three
  attempts. An unanswered rumour is skipped; it is no proof someone left.
- **Geographic stop:** the order is public (§3.7 "Ranking"), so the forwarder skips a person for whom
  the card would not rank in their `C` nearest, counted among the cards it holds. The rumour stops
  at the edge of the people it matters to.
- A card is forwarded at most once per phone (per public key and signing time), and a rumour past 8
  hops is not forwarded.
- Learning news does not reset anyone's swap period: the rumour does the spreading.

Each person who needs the card hears it about once or twice, within about log₂(n) hops, and the
spreading ends at the first duplicates.

**3. Whoever is missing.** The hub's answer to my card says how many people are nearby. If my list has fewer, I ask for
introductions again, once per change of the counts (BUG-61). Every such question says what my list holds (the digest of
§3.7 "Gossip"), and the hub sends only the cards I lack, those that say something else now, and those five minutes newer
than mine (BUG-60).

**4. Repair swaps.** Online, each phone still swaps with one person from its list every
10 minutes, the one it asked longest ago, never sooner for news. A repair swap catches anything the rumour missed (a lost
message, a phone that was asleep). Offline, the period rules above stay.

**5. Links.** A rumour or swap goes over a link that is already open when there is one; a new
WebRTC link opens only when nothing else reaches that person.

Tests: the idle model test (four phones, 30 minutes) counts swaps and rumours; an arrival test
checks that a newcomer reaches everyone's list and that rumours stop; the hub test checks
`/alive` answers only live keys in the asked scope.

**Beyond `C`: page only inside a crowded area or Place** (revised product decision 2026-10-24).

`C` bounds the active page and its automatic traffic. Group 1 is always the best `C` eligible cards
and requires no page turn. **Meet new people** appears only when the current audience itself has
more than `C` other identities:

- In Nearby, paging is allowed only when `R > C`, and every page is drawn from that same blurred
  location area. A sparse-area nearest-`C` fallback has no next page; the user must travel or change
  the selected blur size to change the audience.
- In a Place, paging is allowed only when the Place contains more than `C` other identities. Every
  page remains inside that Place.
- A page boundary is the last person's rank key. Cards at or before it stay off later pages, and
  the service reports whether another eligible card remains before the UI shows the action.
- Moving to another public cell, changing blur size, entering/leaving a Place, returning to page 1,
  or a new daily beacon resets the boundary. A scope revision, not a stale heartbeat from another
  linked device, decides the active location.
- At the end, the UI says that everyone in this area or Place has been met and offers a return to
  page 1. It never silently expands Nearby into a farther area.

**A new group and a new Place are the same kind of move: a new audience.** Both

1. replace the people my Talks reach automatically (at most `C`);
2. keep Contacts reachable, unlimited, with an online dot and an "Online now" filter;
3. send my active Talks to the new people automatically (the same-room catch-up when a link
   opens) and show "Sent to N of M";
4. use the same compact AppBar actions when the active area or Place is actually pageable:
   **Meet new people** and, past page 1, **Back to group 1**. No large paging bar is inserted above
   the people.

**Contacts online.** A contact is online when the hub has a heartbeat of their card from the last
two reissue periods (about 6 minutes; `POST /api/nearby/v3/online`, at most 500 ids per call,
answering only "online" or not). Phones forward it to the hub like the other v3 calls. This
replaces the presence registry for online dots, which held only the newest 200 records in one
scope and never saw phones. Trade-off: anyone who knows a user id can ask whether that user is
online now; a "show when I'm online" setting is the follow-up if that matters.

#### Delivering a Talk broadcast

A broadcast is a loop over my list in rank order, not a fixed set of live links:

1. Open a connection to the next person (direct, or through a relay hop if direct fails).
2. Exchange compact inventories, so only Talks they do not already have are sent. A person who
   already exchanged my Talks gets nothing again.
3. Close the connection unless a conversation needs it, and move on.

The same loop carries Talks for people who are not on my list (a contact group, a chosen audience),
after the listed ones; an answer opens a link to the Talk's author the same way. After two failed
connects to a person the loop leaves them to the mailbox for 5 minutes.

There is no fixed `K`. Concurrency adapts to the network: start with a few at a time, add more while
connections succeed quickly, halve on timeouts. A full pass over 498 people at 1–2 s per connection
and 8 at a time takes about 1–2 minutes. That is background work, so the UI shows progress
("Sent to 120 of 498").

**Receiving needs its own limit.** A list's size bounds what a person *sends*. What they *receive*
is the number of lists they are on, which nothing bounds directly. The hash order keeps it near `C`
on average, but each phone still accepts at most a fixed number of concurrent incoming connections
and new Talks per minute, and tells the rest to retry later with backoff.

#### Fake accounts and reputation (starter room-creation gate implemented)

Signatures stop anyone forging another person's card, but nothing stops someone creating many
accounts. The simulation shows the public hash order keeps fakes to their population share
(10.1 % for 10 %). That is still too much if one person runs thousands of accounts in one place,
and fakes can always create Places and push Talks.

**Starter custom-room credit (product decision 2026-10-22).** A user may publish at most one custom
room and must first have both:

1. at least **12 distinct incoming Friend marks** from other identities; and
2. **fewer than three received blocks** (zero, one or two pass).

A Talk exchange may automatically put a stranger in Contacts, but that does not create reputation.
Only an explicit **Friend** relationship choice contributes. The marker signs a directed status;
the hub verifies it, stores one opaque slot per marker/target pair, and derives the target's public
counter. Re-saving Friend is idempotent, removing Friend removes that slot, and one identity cannot
inflate the counter by clicking repeatedly. The stored aggregate slot does not identify the marker;
someone must already know both public keys to test a particular pair hash.

The hub repeats the gate when it receives the signed room descriptor, binds the application user id
to the descriptor's SEA creator key, and refuses the descriptor below the threshold. This supports
website and Android clients without making platform attestation part of social reputation. Settings
→ Credit shows the read-only Friend/block counters and whether room creation is unlocked.

Credit is also a continuing discovery condition, not merely a creation-time check. If the creator
later has fewer than 12 incoming Friend marks or at least three received blocks, the Place is hidden
from public list/map discovery. It is not deleted; if credit recovers while the Place is still live,
it becomes discoverable again. The creator may still see and revisit their own hidden descriptor.

This starter bar raises the cost of map spam but does not defeat a twelve-identity Sybil farm.
Backers, reputable-visitor liveness, official-build credentials for high-risk writes, and
reputation-weighted dense-crowd ranking remain separate deferred defenses.

#### Four tabs as graph views (OPEN-94, 2026-10-27)

Chatrooms represents Places/audiences, Contacts represents people, Talks represents exchanged
content, and Me represents my answers. Each view links to related nodes in the other views through
People, Talks, My answers, and Places. Missing history does not imply a relationship: links use
only the existing core-backed exchange and answer views.

- Person links from map dots, rosters, Contacts, and Talks open the relationship under Contacts.
  Message remains an explicit action. A person's Our Talks and My answers apply to every Talk
  type; they do not require shared tags. Shared tags remains a separate shortcut.
- Talk cards link to their people, my answers, and every recorded Place. Tag chips retain their
  answer mark and people links and also expose every Place. Me rows lead to the people, Talks,
  and Places associated with the question. Place browser/detail summaries include my answers.
- A historical Place link opens an exchange-history view inside Chatrooms, even if the Place is
  not in the current room list. It does not join, travel, or change the active audience. Room-row
  and map travel actions remain explicit. The history view links to People, Talks, and My answers,
  and shows an empty state if no recorded history remains. The live map/list retains its state.
- Back restores the source filter, person page, and historical Place, including nested traversals.
  Source state is captured before changing destination state. A manually selected bottom tab
  starts afresh. Keyboard and touch follow the same graph links; activating a child link must not
  also act on its parent tag. Directional broadcast effects remain independent of navigation.

#### Map, list and headcounts

- **Map (owner 2026-12-25, UI-22):** ★ me in the middle, in the smallest view that holds everyone on my
  Nearby list (at most `C` people); the ◎ button returns to it, and it follows until I move the map by
  hand (`map-fit.ts`). Green dots are every identity counted by Nearby, including later pages; yellow
  dots are other Nearby-eligible identities in view; the heat layer represents wider or larger crowds.
  People inside Places are represented by a Place type icon with the room headcount, not individual
  yellow dots. In my current blurred cell, a dashed box shows the published grid bounds. Someone whose
  point is in my square, or whose coarser square holds mine, stands on that box, because no exact place
  may be shown there; everyone else stands at their own coarse point, also when they are on my list
  (this replaces the 2026-12-13 rule that put the whole list on the box). The hub's exact per-square
  headcounts count people past its 1,000-dot cap. Icons that would lie over each other become one
  larger icon with the number of people, drawn again at every zoom; a tap zooms in until they separate,
  and lists the names when they share one point. My own marker stays inside my box when a held square's
  edge is just past my fix. The heat layer spreads a square larger than its cell evenly over the square
  (OPEN-81 walk, 2026-12-13).
  **City marks for the first days** (owner 2026-12-25): while fewer than `C` people are online, the map
  marks the cities someone once came to with 👣 in a dashed ring, so a newcomer does not find it empty.
  When somebody goes offline or moves on, the hub keeps the square of at least 10 km around them (50 km
  if that is what they share) and nothing else: not who, how many or when (`GET /api/nearby/v3/visited`).
  At most `C` squares, in memory only; a restart forgets them, a Place visit leaves none. A mark is never
  a person: a tap brings the legend. No mark where someone is online or an icon stands. With `C` people
  online the hub sends none. The view is fitted to the marks only while my list is empty.
  Whoever appears where their device is sees their
  own star at the device’s actual fix (with a ✈ at its corner if the device has no GPS); at a chosen point or in a Place elsewhere the star, with the ✈, stands at the shared center.
  The exact fix is local to the viewer’s map; everyone else still receives only the public point. Once the box spans at least 96 screen pixels per side, the people in it are arranged along
  its edges, with at most 12 markers and a person/count symbol for overflow. Wider views keep
  colour-specific summaries beside my star. Inside my current Place, the same arrangement uses
  a 144 px display box from zoom 14; it describes a shared location, not the Place's footprint.
  Residents also see their own GPS fix in Places; Travelers stay at the Place center.
  Place membership supplies the people even with GPS off, and overflow includes members beyond
  the loaded page using the Place headcount. Offsets are presentation only: public coordinates,
  audience membership, and map travel actions keep their original locations.
  Deliberate broadcasts show brief blue radial waves from me toward the selected visible recipients;
  accepted incoming Talks show purple dashed waves from the sender and pulses arriving at me.
  Effects expire, coalesce bursts, stop off-screen, and become static under reduced-motion settings.
  A matched person's individual dot shows `♥ N`, counting distinct matched Talks across either
  direction, and opens that person's contact details directly. Matched people receive priority
  for individual edge markers; overflow cards also link their matched names to contact details.
  The map consumes an in-memory match-count view, with no dependency on a browser-storage schema.
  `app.setMapMatchSource` connects the OPEN-91 core-backed exchange view through a GUI adapter:
  its `subscribe` callback emits an initial `MapMatchUpdate` snapshot and refreshed counts on
  hydration, writes, changed outcomes, and peer removal. It also accepts count patches;
  zero/null removes a badge. Replacing the source or logging out clears the previous view and
  unsubscribes. The existing exchange view owns restoration and persistence; this GUI change
  adds neither. Broadcast animations are transient UI events and never replay when persisted
  exchanges hydrate.
  **Navigation (OPEN-92, simplified 2026-12-25):** one tap on my star opens Me; one tap on a person
  opens their page, with or without a ♥, green, yellow or grey; there is no card in between. A tap on
  an icon with a number zooms in, or lists the names when the people share one point; a name opens that
  person's page. A Talk connection opens the Talks exchanged with that person. Travelling is a tap on
  the open map. Opening a person does not add a Contact.
  At zoom 14+, up to 12 thin neutral lines join me to individually visible people with exchange
  history. Counts deduplicate Talk ids across both directions and include all outcomes; they are
  separate from match counts. Selecting a line emphasizes it and shows its count plus Open Talks.
  Wide hit areas and keyboard controls provide alternatives to double-clicking. Count labels yield
  where they would overlap markers or other labels (especially compact Places); selected-line
  details remain available. Blue/purple broadcast waves remain transient, separate effects.
  Talks opens with a removable “With …” chip, both directions, and an explicit empty state for no
  available exchanged content. The navigation Back action restores the same map position/zoom;
  the person's own Back button also returns to the map. Empty-map double-click zoom is unchanged.
- **List:** one compact browser surface. Nearby is not a room. Its headcount occupies the top
  utility row, and the list begins with my own star/row, which opens Me, followed by other people.
  There is no redundant "People near you" heading or room-loading message. It shows at most `C` other identities. Room sorting appears only
  when rooms exist. "Meet new people" appears only for a crowded blurred area or Place with another
  page; after paging, "Back to group 1" appears there too. Only custom Places appear as enterable
  room rows, with a
  door icon, in a section below the people. Person rows preserve the v3 rank order: public
  distance, established identity, then the daily per-viewer hash. Relationship history decorates
  rows but never reorders them. Place sorting stays with the Place section below the people.
  Place member lists also begin with my own row; self is never counted as a nearby recipient.
  **Broadcasts (OPEN-93):** the same transient GUI events as the map send blue wavefronts down
  the avatar column toward visible recipients and purple dashed wavefronts up from a sender to me.
  Sending/Receiving labels and direction cues distinguish them. Unknown/offscreen senders get
  only an arrival halo; Places are never animation destinations. Effects last 2.6 seconds,
  survive roster redraws without replay, stop while hidden, and use static reduced-motion cues.
  Room/account changes clear active effects. Graph shortcuts follow the people so waves do not
  cross them. No database schema, persistence, or transport is added for these effects.
  The overlapping Nearby groups ("Here · 2…") disappear.
- **Headcounts:** "N nearby · G online". `N` is the candidate-population formula above and may be
  larger than the visible page while Nearby is active (planned: `N` = the people I reach, see
  "Planned: Nearby uncapped, two colours"). Inside a Place, `N` is that Place's
  occupancy minus me (the room list and map icon show the full occupancy). `G` is the number of live count keys across Nearby and Places.
  Neither number claims unique physical humans. TechSupport stays a Contact and is never counted.

#### Places in v3

Places (§4) stay real rooms. They are how a business, an event or an interest group marks a spot on
the map and draws people in. The Place descriptor, pin, lifecycle and creation limits (§4.2) are
unchanged.

- **Entering a Place** switches my Talk audience from my nearby list to the Place's members, as
  today. Entering is always my own tap (a row, the map pin); a business cannot pull people in, and
  being near a Place does not mean wanting it.
- **Leaving happens on its own (owner decision 2026-12-13)**, so nobody stays "in the coffee shop"
  all day and missing from Nearby. Leaving always returns me to Nearby:
  1. I open Nearby or another Place (as before);
  2. I walk away: I entered while physically at the Place (my GPS fix in the Place's blurred area,
     the same test that makes me a Resident there) and my fix has been outside that area for
     5 minutes. Someone visiting from afar (a Traveler there) is never removed for distance;
  3. I go idle: the app was in the background for 30 minutes; when it comes back I am in Nearby.
  A short notice says why ("You left <Place>: you walked away" / "...: the app was idle"). No new
  button: leaving uses actions that exist or happens by itself. Both times are app constants for
  now (`src/shared/place-leave-rules.ts`). With the app closed on a phone, its node follows rule 2 by
  itself (1.0.472): the window tells it the Place, its pin and the last fix, and a fix less accurate
  than its distance from the pin does not count as away.
- **Members find each other the same way as Nearby**, scoped to the Place: the hub keeps the
  Place's headcount and a bounded sample of its members' cards, and members gossip cards tagged with
  the Place id. Inside a Place everyone is "at" the Place, so ranking is my hash order alone.
- **Up to `C` other members:** everyone's visible list contains every other member, so the Place
  behaves like a shared room without a page turn.
  Its casual public chat is a bounded recent feed, not a lifetime replicated Gun map.
- **More than `C` other members:** each member sees at most `C` others in their own order and can
  page through the remaining members. A Place is **never full**. The v1 first-`C` seat claims,
  two-phase reservation and reconciliation losses, and the §4.1 cohort extension are no longer
  needed.
- **Creators have no powers**, as today.
- **Only accounts passing the starter custom-room credit create Places**, enforced by the hub:
  12 distinct incoming Friend marks, fewer than three received blocks, and one room per creator.
- **Backed by other people (rule 4).** A new Place is not public until a set number of *other*
  reputable accounts back it by co-signing its descriptor within a set time (for example 7 days).
  Each backer's own app checks that its user is reputable, and the hub counts a backing only from a
  genuine app. Until then only the creator and people with its link see it. An unbacked Place
  expires.
- **Alive only while used.** A Place stays on the map and in lists only while enough distinct
  reputable people have entered it within the live window (§4.2 uses 30 days and "anyone"; v3
  counts distinct reputable visitors). Below that it disappears from the map and lists. Backing it
  again brings it back. Numbers are signed-manifest values, not yet chosen.

Nearby has no room id in v3, so Nearby has no shared chat feed; Talks and Contacts carry it.

**Implemented (2026-10-19).** A Place is a list scoped `place:<placeId>`:

- In a Place my card sits at the Place pin, snapped to the 1 km grid, so every member ranks the
  others by hash order alone (`position()` in `src/web/app/app.ts`). Entering a Place stashes my
  Nearby list; going back restores it (`NearbyV3Service.ensureList`).
- No seats: entering is a list switch plus a visit record (§4.2). The hub refuses roster calls
  for a Place (`PLACE_HAS_NO_ROSTER`); `place-admission-claims` and the `place-admission-evidence`
  module are gone.
- The hub counts Place-scoped card heartbeats. `placeCounts()` (the live cards there, or the
  window count for a crowd larger than the sample) feeds `GET /api/active-rooms`, and a card also
  marks the Place visited, which keeps it live. A Place empties in the list as soon as its people
  leave: the runtime notices a new scope or point within a second and reissues the card at once. The online total counts everyone once,
  whichever list they are on.
- The Place's chat feed is kept (`hasRoomChat`), but OPEN-80 replaced the unbounded
  `chatrooms/<placeId>/messages` Gun map with `GET/POST /api/chatrooms/:id/messages`. The hub keeps
  only the latest `4 × C` messages and returns at most 50 per opaque-cursor poll; if a busy Place
  produces more than one page between polls, recency wins and the middle is deliberately skipped.
  Embedded Android nodes forward the endpoint to the hub, and an unavailable hub fails explicitly.
  Inside a Place the header counts everyone but me, as in Nearby (2026-10-24). The room list and its
  map icon show the full room occupancy, never "Full", while the people list shows at most `C` others per page. "Sent to N
  of M" works in a Place too.
- A card that moves (into a Place, back to Nearby, to a new point) leaves the hub's old samples at
  once, so the hub stops introducing someone where they were.

#### What v3 removes

- the adaptive partition lineage, split and merge records and the server's partition store (§3.1);
- the cohort control plane (§3.3) and Place seat claims (§4);
- the Nearby room row in `GET /api/active-rooms`; the bounded viewport-presence index remains for
  green/yellow dots and density;
- the tournament `K`-link schedule for Nearby delivery.

#### Historical v3 simulation results

The following evidence qualified the 2026-10-19 nearest-list baseline. OPEN-85 added deterministic
coverage for blurred-area headcounts, linked-device deduplication and scope moves on 2026-10-24.
OPEN-86 must add sparse nearest-`C` without paging, crowded-area-only paging, directional radio
eligibility and green/yellow map classification before the revised design is called implemented.

`scripts/nearby-gossip-experiment.ts` (model `src/test/support/nearby-gossip-model.ts`), C = 498,
everyone arriving at once (the hardest start), 30 s gossip periods assumed. The model has no network
timing, NAT failures or connection cost.

- **Convergence:** lists reach 95 % of their true nearest-498 distance band in 1 round (498 people in
  one city), 4 (2,000), 8 (a 10,000-person arena), 7 (lone people across the US plus an arena) and
  5 (100,000 people in 40 cities plus a stadium): at most about 4 minutes.
- **Pyramid seeding is what makes lone people work.** With the 3×3-block pyramid, lone people across
  the US reach 95 % in 7 rounds. With a plain regional + worldwide sample they never get there in
  30 rounds, and 100,000 people need 22 rounds instead of 5.
- **Balance:** everyone is on 498 lists on average. The most-listed person is on 584 lists in the
  arena (1.2 × C), 795 in a 2,000-person city and 1,125 at 100,000 (2.3 × C): people at the centre
  of a crowd are nearest to more people. That is why receiving needs its own limit.
- **Data:** about 64 cards sent per person per gossip period, about 1.9 MB per hour at 250 bytes per
  card, versus up to 1.7 GB per hour for the current v2 heartbeat once rooms split.
- **Public vs secret order:** the same distance quality, but a public order lets partners send
  exactly the cards I would keep. With a secret order, the arena's exact first page is only 34 %
  found after 30 rounds (99 % with the public order).
- **Fake accounts:** 10 % fake accounts that pass on no honest cards and push only each other end up
  with 10.1 % of honest lists under the public order (their fair share; honest recall 99 %), but
  29 % under the secret order, which cannot target. Grinding keys against one victim is not
  modelled; the daily beacon and identity-age rule above are the defence.
- **Churn:** after 20 % leave without a goodbye and as many arrive, newcomers reach 84–90 % within
  20 rounds. Departed people's cards hold about 16 % of slots until they expire at 15 minutes. A
  shorter card lifetime starved the lists (they could not keep 498 fresh cards by gossip alone), so
  the broadcast loop's failed contacts are what clear them in practice.

Results: `docs/testing/nearby-gossip-experiment.md`. Unit gate:
`src/test/unit/nearby-gossip-personal-lists.test.ts`.

#### Baseline implementation plan (2026-10-19; remaining revision tracked by OPEN-86)

Android first. Each phase lands with unit tests; phases 3–6 also with phone-path journeys and a
real-phone run.

1. **Core and hub — done (2026-10-19; authoritative lease/count revision done under OPEN-85,
   2026-10-24).**
   - Shared: `nearby-v3-config.ts` (C and every tunable from the manifest, `extensions['nearby-v3']`),
     `nearby-v3-card.ts` (signed cards), `nearby-v3-ranking.ts` (distance, then
     `hash(viewer, member, beacon)`), `nearby-v3-pyramid.ts` (cells, 3×3 blocks, the climb),
     `nearby-v3-list.ts` (the list, digests, gossip offers), `nearby-v3-gossip.ts` (swap messages).
   - Hub: `NearbyV3Hub` (`src/server/services/nearby-v3-hub.ts`) with `POST /api/nearby/v3/card`,
     `POST /api/nearby/v3/introductions` and `GET /api/nearby/v3/stats`; phones forward these to
     the hub.
   - Phone: `NearbyV3Service` (`src/web/services/nearby-v3-service.ts`): card reissue and heartbeat,
     introductions only on start / move / empty list, one swap per period, a silent person leaves
     the list, the incoming limit, the list saved across restarts. Not wired into the app yet.
   - Tests: `nearby-v3-core`, `nearby-v3-hub` (includes 300 people converging on the real modules)
     and `nearby-v3-service`.
2. **Peer link — done (2026-10-19).** A person on my list can reach me even when I am not on
   theirs: a signed knock (`nearby-v3-knock.ts`) on my own signalling channel asks me to open the
   pair's link, subject to my incoming limit (`NearbyKnockGate`). A block stops Talks only (both
   sides filter them), never card gossip or knocks: otherwise the blocker would vanish from the
   blocked person's list at the moment of the block and give himself away. Gossip rides the
   mesh as one-hop `nearby-gossip` frames. Journey `phone-path/08`.
   A knock goes two ways (2026-10-19): on Gun's `p2p-signal`, which reaches phones on the same
   LAN, and through the hub's knock mailbox (`POST /api/nearby/v3/knocks`, read by a long poll on
   `GET /api/nearby/v3/knocks/<channel>`; `nearby-knock-mailbox.ts`). A phone's embedded node
   reaches the hub over HTTP only, so before the mailbox no knock ever crossed between two phones;
   it went unnoticed while both sides had each other's card. The hub verifies each knock, keeps at
   most 32 per recipient for one minute, in memory only.
3. **Broadcast loop and the app's Nearby (in progress).** Nearby is the local scope
   `NEARBY_V3_ROOM_ID` (`nearby-v3`): its members are my list, the hub keeps no roster for it, and
   it has no chat. The app's mesh runs in personal mode there: links open only to pinned peers and
   to people with queued Talks, in list order, as many at a time as the adaptive limit allows
   (grows per delivered Talk, halves on a failed link); a link knocks when it opens; a person
   whose link fails twice after the knock grace leaves the list. A newcomer swaps with the nearest
   person at once, and an empty list asks the hub again every 5 s, doubling. Still to do:
   "Sent to N of M".
4. **UI baseline — done (2026-10-22); OPEN-86 revision pending.** Map currently has green dots for
   my list, ★ for me, and the heat layer from `GET /api/nearby/v3/stats`; OPEN-86 restores bounded
   yellow viewport dots and classifies the complete candidate population green. List: the
   Nearby and Place rows look like folders and the current v3 roster is shown directly as person
   rows in the same compact browser; opening Nearby starts with the group bar (2026-10-20: "Show
   more people here" was replaced by "Meet new people", see "Meeting new people in groups"). The
   current N-is-list headcount and unconditional paging eligibility are superseded by the formula
   and gates above. Match collection is ambient and defaults on (opt-out under Settings). It has no card or
   buttons on this list (owner, 2026-11-09, spec §1 hard rule): the AppBar Broadcast fills the
   current collection, and tapping the Chatrooms status line opens Contacts narrowed to the people
   the current (or latest ended) collection reached. The 2026-11-02 outing card (OPEN-98) is gone. Nearby has no chat feed. Web e2e
   `stage2-two-user/95-nearby-screens`.
5. **Places on lists.** Place-scoped cards, the hub's per-Place sample, bounded recent chat kept for
   Places; seat claims and cohorts go.
6. **Removal of v2 — done (2026-10-19)** (no epoch switch, no compatibility): the partition
   lineage, cohort control plane and its mesh frame, control presence, micro-rooms, capacity splits
   and evictions, room routing, map presence and the Nearby part of the room list (now Places
   only), with their server stores, routes and tests (unit and web e2e). The map's people layer
   already draws the list (green dots, ★ me) and the hub's heat; the tile grid and travel by map
   point remain until step 4. Found and fixed on the way (each with a unit test): renamed cards
   and knock cards reach peers at once, announcing to the three nearest, swap retry and a 15 s
   swap timeout (WebRTC alone may take 10 s), link failures probe instead of dropping, stale knocks
   (sent while I was away) no longer stop a returning phone from knocking back, a knock restarts a
   stale session, the broadcast loop and answers reach people outside the list.

Daily beacon and identity-age rule — done (2026-10-20). The hub has an attestor key
(`NearbyAttestor`, `src/server/services/nearby-attestor.ts`; key and seed in
`nearby-attestor-<port>/key.json`, created on first start). It signs:

- each UTC day's **beacon**, `HMAC(seed, day)`: nobody can predict it before the day starts, and it
  is the same after a restart (`GET /api/nearby/v3/beacon`, and in every heartbeat answer);
- per key, an **age proof**: the UTC day the hub first saw a card for that key. The hub keeps
  `<day> <sha256(pub)>` lines in `first-seen.log`, never the keys. The proof comes back with each
  heartbeat; the phone signs it into its next card (`NearbyCard.age`), so nobody can strip it.

Ranking (`nearby-v3-ranking.ts`) is distance, then **keys the hub saw before today first**, then
`hash(viewer, member, beacon)`. A key ground today against today's beacon is new today, so in a
dense tie it ranks behind everyone who already existed. Shared code: `nearby-v3-attestation.ts`.

- A phone learns the attestor key from its hub and keeps it. A signed manifest may pin the accepted
  keys (`extensions['nearby-v3'].attestorKeys`); then a phone accepts no other.
- Swaps carry the sender's beacon, so phones that cannot reach the hub still agree on the day's
  order; a beacon is taken only if it verifies and is for today.
- Without today's beacon a phone falls back to the UTC date; without a verifiable age proof a card
  counts as new. Both only weaken the defence, never break a list.

The production hub's key is pinned by protocol manifest M3 (2026-10-20, signed with K3; key id
`63276944e73dbe650db73d40de1a35fb`). Builds that bundle M3 accept beacons and age proofs from that
key only, so a development or E2E hub's own key is ignored there and those phones fall back to the
UTC date (harmless). Moving the hub to a new key needs a new manifest listing it. To add one:
`npm run protocol:manifest -- append ... --extensions-file <file>` with
`{"nearby-v3": {"attestorKeys": [{"keyId": ..., "publicKey": ...}]}}` (from `GET /api/nearby/v3/beacon`).
Not done: the credit rules for fake accounts (deferred, above).

#### Open questions before implementation

- Real connection cost per contact over mobile data (Wi-Fi and offline Wi-Fi Direct measured
  2026-10-20: ~4 s per contact one at a time, ~2.5 s for the receiver to accept a Talk).
- (Settled 2026-10-20: incoming limits — 8 connections and 24 new Talks a minute from people who are
  not contacts; an offer over the limit goes unanswered and the sender retries. Manifest values.)
- The credit model for fake accounts (above).
- Whether 30 s gossip periods are affordable on battery; the model counts cards, not radio time.
- (Settled: no migration. There is no official release yet, so v3 replaced v2 outright.)

## 4. Place rooms and map travel

Any user may publish an immutable, signed, content-addressed Place descriptor containing a display
name, type, description, public map point, creator public key, and creation time. The signature
proves provenance only. It does not prove a trademark or business claim and grants no ownership,
moderation, reserved seat, rename, deletion, or admission power. The UI labels these rooms
**Community-created**. Who may create one, how many may exist, and when an unused one disappears
are in §4.2.

A community pin is snapped to the selected public cell unless the creator deliberately confirms a
precise public business address. The application must never silently copy exact GPS into a Place.

The device keeps these values separate:

```text
home encounter location    = confirmed GPS-derived or saved self-defined area
current encounter location = home or a deliberately selected travel area
active stranger audience   = personal Nearby page at that location, or one selected Place
traveler                    = current encounter location differs from home, or a Place is active
```

Selecting **Meet people around here** on the map changes the current encounter location and starts
the personal Nearby population for that blurred cell. Joining a named Place instead stops Nearby discovery
before joining the Place's explicit audience. **Return home** recomputes or restores the home
encounter location and clears traveler state. A travel point or selected Place may persist across
restart, but the UI must keep that state visible.

> **Superseded by "Places in v3" (§3.7, implemented 2026-10-19).** A Place is never full: the
> first-`C` seat claims, two-phase reservations, partition reconciliation and the "Nearby around a
> full Place" offer below were removed. The rest of this section is kept as history.

Place rooms also use `C`. They do not subdivide by the visitors' physical locations because remote
visitors deliberately chose the same destination. The initial simple rule is: when a Place is full,
do not create visible `_part_N` rooms; keep the entrant in their current room and offer the Nearby
room around that point. This remains the complete rule for the current v1 Place-admission protocol
and for clients that cannot verify the later cohort extension.

The implemented admission rule is deliberately ownerless and easy to explain:

1. The first `C` live admissions observed by the room index hold active seats.
2. The creator is an ordinary participant and receives no priority or reserved seat.
3. A current member may refresh the same seat; leaving or expiry releases it.
4. Requests for one Place are serialized, so simultaneous `C+1` arrivals cannot all pass the same
   capacity check.
5. Admission uses a short-lived two-phase token. A reservation consumes one pending seat but is not
   room presence and starts no discovery, radio, or Talk exchange. The client reserves first, stops
   its old room, and only then commits active membership. A full-room rejection therefore leaves
   the current room, discovery, and Talk audience unchanged without briefly joining two rooms.

Every reservation and active heartbeat also carries a signed, expiring seat claim binding the
Place, stable public identity, global `C`, stable stay-entry time, current observation, and expiry.
Claims are public control metadata under
`place-admission-claims/<roomHash>/<identityHash>`; they contain no Talk or answer bodies. A stable
identity occupies at most one seat even if it presents several user handles. After indexes reconnect,
each verifies the portable claims, keeps the earliest `C` stay-entry times (room/public-key hash is
the deterministic tie-breaker), and reaches the same winner set independent of merge order.

During a network partition, independent indexes may still temporarily admit conflicting sets; this
is eventual deterministic convergence, not consensus or an instantaneous worldwide roster. A claim
outside the winning `C` is removed from the Place on its next heartbeat, falls back to Contacts-only,
and receives an explicit explanation plus the existing optional **Nearby around _Place name_**
action. Missing, malformed, or temporarily unverifiable evidence fails closed but does not falsely
eject the client as a reconciliation loser. Embedded phones forward the signed claim to the hub and
must propagate the hub's reconciliation loss instead of hiding it behind best-effort relay behavior.
Signing prevents forgery and one-key alias duplication; it does not prove honest clocks, physical
presence, or Sybil resistance. Those limitations remain explicit inputs to abuse controls and the
capacity experiment.

When a full Place has a public pin, the UI offers **Meet people around _Place name_** as a separate,
deliberate action. It resolves the shared Nearby room at that already-public point; it does
not use or publish the visitor's GPS as the destination. The visit retains the home encounter
location, carries a traveler marker, survives restart, and follows later `C` changes. Return home
restores the home location and clears the visit.

### 4.1 Decision: one visible Place may contain visitable exchange cohorts

**Accepted product direction, staged behind a new signed protocol version:** a sufficiently busy
Place may contain several invisible exchange cohorts. The Place remains one immutable descriptor,
one map pin, and one deliberate destination. Cohorts are runtime capacity scopes, not child Places,
map regions, owner-created rooms, or attributes stored in the Place descriptor. The global signed
protocol manifest enables the behavior for all Places; the creator cannot enable, disable, name,
moderate, reserve, or choose a cohort.

This extension exists for large restaurants, conferences, festivals, and stadiums where rejecting
everyone after the first `C` would make the Place increasingly useless. It does not promise that
every visitor at the Place can be reached at once. Its promise is narrower: a visitor can meet one
capacity-bounded group at a time and deliberately visit other groups over time. The current v1
first-`C` admission, creator equality, expiring claims, deterministic partition reconciliation,
and **Nearby around _Place name_** fallback remain unchanged until a client and index both verify
the new manifest and cohort evidence.

#### Audience and movement semantics

- The **active Place cohort**, not the aggregate Place, is the Talk audience. A sender offers Talks
  only to the at-most-`C` people in that cohort. There is no Place-wide broadcast, aggregate roster,
  automatic cross-cohort forwarding, or third-person relay.
- A visitor has at most one active stranger audience and one active Place cohort under a stable
  signing identity. Joining a Place still stops Nearby first. Changing cohorts keeps the same Place,
  public pin, traveler state, and location disclosure; it changes only the eligible stranger set.
- A stable identity and immutable cohort epoch determine the visitor's default cohort and a
  repeat-avoiding order for alternatives. The default provides a predictable return point, not a
  permanent assignment. **Meet another group at this place** visits one available cohort;
  **Return to my default group** attempts the identity-derived default.
- Movement uses the same safety shape as current Place entry: reserve a target seat, stop the old
  cohort, commit the target, and release the old claim. A full, stale, offline, or unverifiable
  target leaves the old cohort active. A reservation is not presence and exchanges no Talks.
- The sender may re-offer their own eligible Talks after entering another cohort according to the
  ordinary Talk rules. The client does not carry other people's Talks, answers, rosters, or
  conversations between cohorts. Previously received owner-private data remains local.
- Cohort capacity is the same global `C`; direct simultaneous connections remain bounded separately
  by global `K`. Aggregate Place attendance may exceed `C`, but it does not become one P2P mesh.

Place cohorts are not geographic. They must never inspect visitor GPS, change the Place pin, draw a
smaller map area, or imply physical proximity within the Place. They also must not reuse Nearby's
geographic replacement records. A Place-specific, versioned control record derives opaque cohort
IDs from the Place CID, policy epoch, and an immutable transition seed. New cohorts may be opened
only from bounded, verified occupancy/headroom evidence under the global policy, not by the Place
creator or an unsigned client request. An experimental target occupancy below hard `C` may preserve
switching headroom, but `C` is always the fail-closed ceiling.

#### Signed seat claims and convergence

The existing v1 claim remains valid only for the legacy single Place audience and is not silently
reinterpreted. A future Place-cohort claim must bind at least:

```text
protocol/policy version + Place CID + opaque cohort ID + cohort epoch
stable public identity + user handle + global C
selection generation + previous-selection claim hash
stable cohort-entry time + observation time + expiry
```

The selection generation and previous-claim link let indexes converge on one active cohort for one
signing key. On reconnect, the highest valid linked generation wins; a same-generation fork uses a
content-hash tie-breaker and is abuse evidence. Superseded claims consume no seat. Within each
cohort, the current ownerless rule remains: deduplicate by stable public key, verify freshness and
scope, order by stable cohort-entry time with a content-derived tie-breaker, and retain the first
`C`. Merge order must not affect either the active-cohort choice or the winner set.

Two indexes separated by a network partition can still admit temporarily conflicting occupants.
Reconciliation is eventual, just as it is for current Place admission. A confirmed loser is removed
on heartbeat and may try another verified Place cohort; if none can be verified, the existing
Contacts-only state and **Meet people around _Place name_** option remain the safe fallback. A
failed switch never converts the old committed seat into a reconciliation loss merely because the
target reservation failed.

#### Presentation

List and map view continue to show one Place card and one pin. They never expose cohort IDs,
numbers, a tree, `_part_N`, or overlapping pins. When verified aggregate control data is available,
the Place may say, for example, **1,240 people · 3 groups**. This is a bounded, possibly stale
summary, not a downloadable aggregate roster. The current-group card says **Meeting one group at
_Place name_** and shows that cohort's headcount and `C` ceiling.

The Place-specific actions are **Meet another group at this place**, **Return to my default group**,
and the existing **Meet people around _Place name_**. The first two stay inside the named Place;
the last leaves it for Nearby at the public pin. Wording must explain that changing groups does not
change or refine location. A legacy or unverifiable full Place keeps the current simple message and
Nearby fallback instead of advertising cohorts it cannot safely enter.

#### Abuse and resource limits

- Cohort hopping intentionally lets a person meet more than `C` visitors over time; it is not a
  privacy or moderation boundary. Apply a signed-manifest cooldown/backoff and bounded recent-visit
  history so one client cannot enumerate every cohort continuously or create radio churn.
- Stable-key deduplication prevents aliases under one key from consuming multiple seats, but keys
  are cheap. Cohort claims do not prove one human, honest clocks, physical presence, or resistance
  to Sybil seat exhaustion. The UI and capacity experiments must not claim otherwise.
- Cohort creation and aggregate summaries are bounded by verified live claims, expiration, a
  protocol maximum cohort count, and garbage collection after a stable empty dwell. Clients fetch
  summaries and the active cohort roster only, never every cohort roster.
- A Place remains ownerless. Cohorts add no moderator, trademark enforcement, creator priority, or
  power to exclude a participant. Blocking and Contacts-only policy continue to apply per user.

#### Mixed-release migration

The original Place room ID becomes the **legacy cohort** during migration. V1 clients continue to
use its unchanged signed claims, first-`C` winner rule, and full-room Nearby fallback. They neither
parse nor advertise additional cohorts. A capable client enters cohort mode only when the signed
manifest, index, and client all support the Place-cohort version; otherwise it behaves exactly as
v1. New cohort room IDs use a separate namespace so an old client cannot mistake one for a Place
descriptor or join it without verifying its transition.

V2 clients may treat the legacy cohort as one eligible cohort, subject to its existing `C`, but
must not evict or silently redistribute its v1 occupants merely to balance newer cohorts. No Talk,
answer, or conversation history migrates between cohorts. The global release policy may stop new
v1 admissions only after the normal signed mixed-release retirement process; cohort support is not
a per-Place flag and requires no descriptor rewrite.

#### Acceptance criteria for implementation

1. Before activation, a Place with at most `C` visitors behaves exactly as v1. After activation,
   low occupancy remains one cohort; creators and ordinary visitors receive identical admission
   priority in either version.
2. Under the cohort protocol, 10,000 simulated visitors produce bounded opaque cohorts, every
   active cohort remains at or below `C`, and no client downloads the aggregate roster.
3. Two indexes given the same signed claims in different orders converge on one cohort per stable
   key and the same at-most-`C` winner set per cohort; expired, forked, tampered, and wrong-policy
   claims fail closed.
4. A successful visit performs reserve/stop/commit/release and exposes exactly one active stranger
   audience. Full, offline, expired, or unverifiable targets leave the old cohort and Talk audience
   unchanged.
5. Talks reach only the active cohort. Switching neither rebroadcasts third-party content nor
   reveals or refines the visitor's location.
6. One Place card and pin represent all cohorts. UI and accessibility tests distinguish switching
   Place cohorts, entering Nearby at the pin, and returning home without exposing internal IDs.
7. V1 clients retain the legacy first-`C` behavior and Nearby fallback in a mixed release; v2-only
   records cannot be accepted as v1 claims or downgrade the signed global policy.
8. Churn, expiration, partition/reconnect, rapid-switch abuse, cohort garbage collection, and the
   separate `C`/`K` limits pass automated scale tests before the feature is enabled in production.

### Flat list and map presentation

List view has exactly two flat sections:

1. **Your current group** — one Nearby or selected Place card, its description, traveler marker
   when applicable, headcount, and the global capacity ceiling.
2. **Places** — independent public Place cards. A Place is never rendered underneath Nearby or
   another Place. Empty state points to Map or Place creation.

There are no expand arrows, indentation levels, parent/child labels, coordinate IDs, split
generations, or numbered capacity shards. The UI may call a sparse worldwide audience **Broad
discovery** rather than Nearby when that distinction is available from verified control state.

Map view shows only the user's blurred encounter-area shading and public Place pins/population
bubbles. It never plots member coordinates. Tapping a Place opens that Place. Tapping empty map
space opens a **Nearby here** preview; joining changes the encounter location and marks
the user as a traveler. **Return Home** recomputes the current blurred home area. Internal partition
boundaries may affect the shaded group footprint, but no partition node is rendered as a pin or
navigable room. Global, TechSupport, country/state layers, raw coordinate IDs, and room hierarchy
remain absent.

### 4.2 Place lifecycle and creation limits (product decision 2026-10-13)

An empty Place must stay reachable, but qualified users can create one, so unused Places still must
not pile up.

> **Deferred v3 hardening (§3.7):** backers, reputable-visitor liveness and official-build
> credentials may later add stronger defenses. They are not part of the starter creation gate.

- **Discoverable Places.** A Place is *live* while someone is in it or someone entered it in the last
  30 days (`PLACE_LIVE_WINDOW_MS`). Its `lastActiveAt` starts when the hub accepts it (the signed
  creation time is the creator's own claim, so a backdated one cannot dodge the limits) and moves
  forward on each entry or heartbeat the hub sees, written at most once an hour per Place. Only live
  Places whose creators still satisfy the 12-Friend/fewer-than-3-block bar are listed and drawn. A
  Place hidden for inactivity or lost credit is not deleted: its creator still sees it, a direct
  link still opens it, and activity/credit recovery can make it discoverable again.
- **Map.** The map draws every discoverable Place in view. An empty one is dimmed with "0" and is
  drawn only from city zoom (about 9) inward; farther out, Places group into clusters as before.
- **List.** Rooms with people come first (§3.6); then **Places near you** lists the nearest five
  empty discoverable Places.
- **Who may create.** At least 12 distinct other identities must explicitly mark the creator as a
  Friend, and fewer than three distinct people may block them. Automatically created Contacts do
  not count. The UI explains the current numbers and the hub enforces them against the signed
  descriptor.
- **How many.** The hub refuses a new Place when:
  - the creator's key has ever published a Place (one total per person; expiry does not reset the
    quota) — `PLACE_CREATOR_LIMIT`;
  - a live Place with the same name (ignoring case and spacing) is in the same ~1 km cell — the
    app offers to join that one instead — `PLACE_NAME_TAKEN`;
  - the cell already has five live Places (`MAX_LIVE_PLACES_PER_CELL`) — `PLACE_CELL_FULL`.

  A device-wide limit is not enforced: the hub cannot tell devices apart.
- **Trademarks.** The creation form reminds the user that names and descriptions must respect
  trademark and other laws, and that a Place grants no business claim.
- **After creating.** The creator enters the new Place at once, so it starts with one person.
- **Phones.** An embedded phone server publishes the new Place at the hub first and saves it locally
  only after the hub accepts it; if the hub is unreachable, creation fails. Phones list the hub's
  Places together with their own.

## 5. Gun.js boundary

Gun remains the database, but network-visible Gun is a control plane rather than a room-wide Talk
body bus.

Network-visible records:

```text
places/by-id/<placeCID>/descriptor
places/by-map-cell/<mapCell>/<placeCID>/reference
room-presence/<roomId>/<userPubHash>/signed-expiring-presence
nearby-control/<policyVersion>/<roomId>/signed-occupancy-summary
nearby-index/<policyVersion>/<transitionId>/signed-group-replacements
place-presence/<roomId>/<userPubHash>/signed-expiring-presence
place-admission-claims/<roomHash>/<identityHash>/signed-expiring-seat-claim
place-cohort-index/<policyVersion>/<placeCID>/<transitionId>/signed-cohort-control
place-cohort-selections/<placeHash>/<identityHash>/<selectionHash>/signed-selection
place-cohort-admission-claims/<placeHash>/<cohortHash>/<identityHash>/signed-expiring-seat-claim
public/protocol-manifests/<sequence>/signed-manifest
```

The three `place-cohort-*` paths are reserved for the accepted, not-yet-enabled v2 extension in
section 4.1. V1 clients neither read nor write them. Implementations must bound selection history,
cohort summaries, and expired claims; listing a Place must never require walking all three graphs.

The authoritative private store holds owner data:

```text
users/<owner>/talks/<talkId>
users/<owner>/receivedTalks/<author>/<talkId>
users/<owner>/meQa/<questionCid>
users/<owner>/chatbotMemory/...
users/<owner>/contacts/...
pairs/<pairId>/...
```

Ownership, encryption, and replication are distinct. A SEA-authenticated namespace limits writers;
it does not encrypt plaintext automatically. Owner-private records must be SEA-encrypted. The web
runtime now routes its private repository API to a local-only, IndexedDB-backed worker Gun and keeps
the main-thread peered Gun for public control. On upgrade, an existing SEA-encrypted private record
is imported locally on first read; subsequent updates are local-only. The former plaintext incoming-
Talk cluster envelope follows the same rule. Ordinary pair-message history now lives in one bounded,
encrypted local envelope per conversation; authenticated DataChannels perform digest/backfill
directly between the two endpoints. Pair conversation metadata and deal confirmations use the same
endpoint-local rule. A first contact publishes a signed, recipient-bound, 24-hour wake-up containing
only routing identity and an encrypted conversation-id ping; after that wake-up opens both endpoints'
pair sessions, the complete metadata crosses their authenticated DataChannel. An encrypted offline
mailbox message can materialize the same minimal local thread if that wake-up was missed. Signed
interaction-ledger events, indexes, heads, and checkpoints also live only in the local encrypted
store. Peers exchange bounded signed ledger deltas on that same ordered DataChannel, and a frame may
contain only events authored by the identity that signed it, so a phone cannot become a third-party
ledger relay. First read can import former peered ciphertext and metadata during the mixed-release
window; no new message, ledger, or conversation-metadata body is written back there. Room-public
paths never contain full Talk bodies, answers, message bodies, ledger histories, match scores, or
deal state.

The Nearby control graph stores signed, expiring room presences, bounded occupancy summaries, and
flat group-replacement transitions. A presence identifies the shared room, privacy precision,
policy version, travel generation, rotating discovery identifier, and short expiry. Clients verify
control evidence before following a repartition or coalescing transition and subscribe only to one active roster. This proves
signed declarations and occupancy observations, not physical location or Sybil resistance. BLE
proximity and future abuse controls may strengthen evidence without exposing exact GPS or claiming
the declared location is true.

Public profile fields are deliberate visibility-filtered mirrors. Private Me answers remain
encrypted. When an author sends a Talk, the receiver obtains the selected body from the author and
stores its received copy encrypted under the receiver's own key.

## 6. Direct Talk exchange and trust

The baseline is **direct endpoint-to-endpoint Talk exchange**. A phone does not forward another
person's Talk in the first implementation. Each device rotates through at most `K` concurrent room
peers, performs compact inventory negotiation, transfers selected bodies directly, and records
signed end-recipient acknowledgements. Unreachable delivery stays in the author's local queue for
a later direct opportunity.

The implemented scheduler uses the shared room's sorted identity set and a circle-method tournament.
Every phone independently derives the same pairings for each 30-second window. A window includes at
most `K` tournament rounds, so both endpoints choose each other, concurrent sessions remain bounded
by `K`, and a stable N-person roster covers every pair within `ceil((N-1)/K)` windows. A Talk send is
first committed to the author's encrypted peerless-Gun outbox per audience, receiver, Talk id, and
revision hash. The scheduled author sends only that receiver a bounded `talk-announce` inventory
offer. If the receiver does not already hold the revision and its intake policy accepts the offer,
it requests the body across the same authenticated DataChannel. The receiver ACKs the body only
after its encrypted incoming-Talk cluster write completes. That end-recipient ACK removes exactly
that outbox entry; a lost ACK is repaired when the receiver ACKs a later inventory offer for the
revision it already has. Reload, a missed window, or a failed connection therefore leaves a local
retry, not a third-phone or server-mailbox dependency.

In authoritative mode, a recipient-addressed frame is sent only on the matching direct edge. The
app does not register the old Talk-body mailbox fallback. The mailbox can still ingest envelopes
from mixed releases and remains available to other pair-private features such as offline direct
messages and responses; it is not part of ordinary Talk-body delivery.

Third-person forwarding is deferred, not prohibited. Existing forwarding machinery may remain
behind an experimental feature flag, disabled by default, and must never be required for baseline
delivery. If enabled later it must preserve the original author signature, end-to-end encryption,
deduplication, hop/rate/byte budgets, user settings, and end-recipient acknowledgements.

These uses of “relay” remain distinct:

- a Gun/bootstrap relay carries public control metadata;
- a TURN service carries encrypted packets between the two endpoints;
- third-person forwarding uses Carol's device to carry Alice's Talk to Bob and is deferred.

All stranger connections are encrypted. Public keys are public and are exchanged automatically in
the signed room handshake; that does not create a friendship. An ephemeral encrypted session
protects the first exchange from passive observers while the peer remains **Unknown**. Becoming a
Contact pins the stable identity and enables durable pair state, private conversations, offline
delivery policy, and future reconnection. Trust changes; basic transport protection does not.

The implemented `iinpublic-p2p-v2` DataChannel bootstrap sends only a stable SEA-signed identity,
stable user id, and fresh P-256 ECDH public offer in plaintext. Both endpoints derive an AES-256-GCM
key through HKDF-SHA256 over a transcript that binds the conversation, both stable identities, both
ephemeral keys, and both random session nonces. Each side must decrypt the other's transcript-id
confirmation before Talk inventory, bodies, answers, ledgers, conversation control, attachments, or
DMs can flow. Every ciphertext wrapper remains SEA-signed and nonce/timestamp checked. Replayed
offers derive a different transcript on the fresh peer, changed/tampered ciphertext fails GCM, and
legacy plaintext application frames are discarded rather than negotiated as a fallback.

When a user promotes an Unknown peer to Contact, the current stable `pub` (and available `epub`) is
stored in the user's encrypted known-person record. Edits keep that original pin. A later live
handshake whose signed stable key differs from the pin fails closed; removing and deliberately
re-verifying the Contact is required to accept a replacement identity.

“Public Talk” means the author permits eligible room members to read it, not that a network observer
may read it. Every Talk is signed. Every connection is encrypted.

## 7. Migration from the current implementation

The current Global-first L1-L4 cascade, FIFO tile eviction, `_part_N` UI, TechSupport Global seed,
room-wide gossip flood, and plaintext generic Talk repository are migration debt. Until replaced,
they describe implementation status, not the accepted product design in this document.

Migration order:

1. Introduce signed room presence, the adaptive flat partition manifest, Place IDs, and the Gun
   control schema.
2. Move owner-private Talk/Me repositories behind the encrypted storage interface.
   Pair-message history and signed ledgers use the same local boundary and direct endpoint sync.
3. Replace the existing geographic subdivision with flat group replacement/coalescing so a sparse
   population shares one broad room and every dense group stays at or below `C`.
4. Present one active group card, flat Place cards/pins, map-point travel, and Return Home.
5. Remove Global and TechSupport room membership/floors.
6. Make direct delivery scheduling authoritative and disable third-person forwarding by default.
7. Migrate saved legacy rooms without rebroadcasting old Talks, then retire legacy routing.
8. Verify with deterministic 2/499/500/10,000/million-user simulations and three-phone
   Internet/LAN/BLE/Wi-Fi Direct tests before selecting production precision, `C`, or `K`.
