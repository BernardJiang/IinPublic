# Field runs: phones outside, on battery

What happened when a phone was carried around with the app closed. No positions are recorded here, only times and counts. Newest first.

<a id="resting-2027-01-01"></a>
## 2027-01-01 — The second night at rest: 1.0.527, 16 hours (FEAT-12)

The same P30 and PH-1 as the [night before](#resting-2026-12-31), from 5 pm to 9 am in the same Wi-Fi: screens off, off the cable, no Talks. The app ran through on both. A fault of the quiet line ([BUG-54](../completed.md#bug-54)) split the
night in two: hours in which it worked, and stretches in which it was asked for about every second.

| | Hours | Processor awake | Times it woke, an hour | Requests to the hub, an hour | KB with the hub, an hour | Battery, % an hour |
|---|---|---|---|---|---|---|
| P30, night before (1.0.525) | 8.7 | 31 % | 364 | 383 | 644 | 1.03 |
| P30, the line works | 7.4 | 33 % | 168 | 119 | 306 | 0.95 |
| P30, the fault | 8.8 | 54 % | 324 | 1,980 | 4,083 | 1.48 |
| PH-1, night before (1.0.525) | 8.7 | 99 % | 280 | 451 | 737 | 4.1 |
| PH-1, the line works | 12.8 | 73 % | 1,040 | 181 | 406 | 4.8 |
| PH-1, the fault | 3.4 | 65 % | 1,283 | 2,463 | 5,033 | 3.8 |

- **The whole night:** P30 79 to 59 %, PH-1 100 to 25 %. Worse than the night before on the P30 (1.24 % an hour) because of the fault.
- **P30:** with the line working it woke half as often and sent a third of the requests. In the battery that is hardly more than a hint: 0.95 instead of 1.03 % an hour, from parts of a night in whole percents.
- **PH-1:** it slept for the first time (a quarter of the night), but the battery did not last longer: 95 mAh an hour by its own counter, 98 the night before. Android's list of users explains 510 of about 2,250 mAh, our app 205 of them. Its
  battery is old. Its Wi-Fi part refused to let the phone sleep 2.0 million times (176,000 times in the shorter night before). Whether our traffic causes that only a night without the app can tell.
- **Bluetooth ([BUG-51](../completed.md#bug-51)):** 249 results in 16 hours on the P30 (2,113 in 9 hours before), 50 a minute on the PH-1 (942 before), not one from another device.
- **How it was read:** `scripts/read-resting-phones.mjs`. A stretch of the fault is a run of more than ten waits less than a minute apart.

<a id="resting-2026-12-31"></a>

## 2026-12-31 — a night at rest (P30 and PH-1, 1.0.525 debug, own hub in the same Wi-Fi): the starting point for FEAT-12

Off the cable from 00:07 to 08:49, 8.7 hours, screens off, both lying still. Two new people who list each other. Measured with
[`native-app/63`](../../tests/e2e/native-app/63-android-resting-phones.md), read with `scripts/read-resting-phones.mjs`. Not covered: mobile data, and a
night of the same phones without the app, so the battery numbers are those of the whole phone.

| | P30 | PH-1 (old, weak battery) |
|---|---|---|
| App | ran through, on the hub's list all night | the same |
| Battery | 78 to 69 %, about 1 % an hour | 100 to 64 %, about 4 % an hour |
| Processor awake | 31 % of the time, about 360 wake-ups an hour | **99 % of the time** |
| Android's deep sleep mode | 88 % of the time | 86 % of the time |
| Bluetooth results Android handed to the app | 2,113 | **491,625** (16 a second) |
| of these from IinPublic | 1,087 | 24,841 |
| Requests to the hub | 383 an hour, 15.8 MB a day | 451 an hour, 18.1 MB a day |
| Longest time without network traffic | 21 s | 20 s |
| Woken by the app's mail alarm | 5.9 an hour | 7.4 an hour |
| Kept awake by the app itself | 0.1 min | 0.1 min |
| GPS | 0.4 min | 0.3 min |

**What it shows**

1. **Our Bluetooth filter filters nothing (BUG-51), and that very likely kept the PH-1 awake.** The search asks for "our service data, any content". Android (tried on 7,
   10, 14 and 16) treats that as no filter, so the signals of every Bluetooth device around reach the app. In its record of failed attempts to sleep, the PH-1 names mostly the Bluetooth
   chip and its line. No other app searched for more than a few seconds. The filter was checked with a small test app on all five phones (below);
   that it explains the 99 % is proven only when the same night, repaired, is better.
2. **On the P30 it is the network.** Its wake-ups an hour (about 360) match its requests an hour (383). Two thirds of the requests are of two kinds: the wait for
   contact requests, which the hub ends after 20 seconds each time, and the check every 30 seconds whether the hub is there. Without these two, the moments of
   traffic drop from 229 to 51 an hour (P30) and from 220 to 62 (PH-1).
3. **Deep sleep did not stop the network** on either phone (both Android 10, app with a running foreground service). The app has no exemption from battery saving. Newer
   Android versions may differ.
4. **The mail alarm is within Android's allowance.** It asks for every minute and gets one about every 10 minutes.
5. **Huawei did not stop the app** in 8.7 hours lying still (BUG-20).
6. **Two thirds of the app's bytes did not go to the hub** (added later the same day; the recorder stood only at the hub, these are Android's own counts). All of the app's traffic was 8.3 MB up and
   12.7 MB down on the P30, 11.0 and 13.3 MB on the PH-1, of it with the hub 1.5 and 4.1 MB, 1.9 and 4.5 MB. The rest went from phone to phone. What it carried is not known yet.

**The Bluetooth filter on five phones** (screens on, on the cable, each phone sends and searches at the same time, 13 seconds for each kind of search; results, and in
brackets how many came from IinPublic's signal):

| Search | PH-1 (10) | P30 (10) | M10 (16) | C10 (14) | FRD (7) |
|---|---|---|---|---|---|
| Today: our service data, any content | 250 (10) | 316 (32) | 829 (61) | 56 (1) | 569 (0) |
| Our service data, first byte given | **0** | 24 (24) | 59 (59) | 2 (2) | 0 |
| Our mark in the service ID | 31 (31) | 30 (30) | 79 (79) | 11 (11) | 0 |

- The obvious repair, naming the first byte, would have made the PH-1 deaf: its Bluetooth chip does not know this kind of data. **With our mark in the service ID,
  four phones each heard all four others, and nothing else.** It needs a changed signal: the first half of the ID is the mark, the second half the changing part.
- The FRD hears nothing with any filter. The app already searches without one on Android 7. Its (0) in the first row is this filter, not the app's search.
- Gathering results in the chip and handing them over together works on the PH-1 and the P30, not on the other three.

**The same with the signal of 1.0.526** (2026-12-31: the first 4 bytes of the service ID are the mark, the other 12 the changing part; each phone sends the old and the new signal
at the same time):

| Search | PH-1 (10) | P30 (10) | M10 (16) | C10 (14) | FRD (7) |
|---|---|---|---|---|---|
| Our service data, any content (up to 1.0.525) | 331 (34) | 370 (51) | 927 (128) | 57 (5) | 893 (44) |
| **Our mark in the service ID** | **27 (27)** | **41 (41)** | **68 (68)** | **6 (6)** | 0 |
| No filter | 272 (55) | 380 (60) | 762 (103) | 48 (9) | 742 (51) |

## 2026-12-27 — the hike (P30 and PH-1, 1.0.478 debug, live site): both apps lived through it

On battery from 08:44 to about 10:41, just under two hours, screens off. Logs were saved before anything else ran.

| | P30 (following off) | PH-1 (following on) |
|---|---|---|
| App | never stopped, no crash, the same process throughout | the same |
| Battery | 81 to 70 % | 94 to 88 % |
| The app's share, Android's estimate | 28 mAh: processor 11, Wi-Fi 9, GPS 8 | 171 mAh, 167 of it the mobile radio |
| Mail checks that finished | 8 while the screen was off; none from 09:15 to 10:00 | about one a minute, longest pause under 2 minutes |
| Location | nothing allowed; the page looked 133 times ([BUG-24](../completed.md#gps-screen-off-2026-12-27)) | 18 fixes in 1 h 42 min, longest pause 16 minutes |

- **Huawei did not stop the app** (three times out of three the day before, after 9 minutes). It did note at 10:38:57 that the app was over its daily
  budget (71.9 of 45 mAh; whether that counts the evening's tests is not known). The cable came 1½ minutes later, so this run does not show what
  would have followed. The evening before, the same line was followed by no stop.
- **P30, mail:** Android let the alarm through about every 5 minutes, with one pause of 30 minutes, and 8 of 17 alarms brought no finished check within a
  minute. Not known: no network on the way, or held back by Huawei.
- **PH-1, cost:** the mobile radio was on for 50 of 116 minutes, because of the check every minute. That is nearly all the app used, and about half of what the
  phone used: the first thing for FEAT-12.
- **"Hide me" held:** neither phone announced itself, searched or met anyone new. The P30 tried once to reach a contact of the day before; it timed out.

### The plan for it

**Questions.** P30 (Huawei, the phone that stopped it three times), as everyone gets it, following with the app closed off: does the app live through some
hours in a pocket (1.0.478)? PH-1 (plain Android 10, weak battery), the same switched on: how many updates an hour, and what does it cost? Both with a SIM.

**Set-up, each step shown on a local hub first.** Same version on both; location allowed all the time; "Quiet now" with "Hide me" set before the phone
meets the live site. Two cold starts each: the hub's log has no announcement and no search from the phone, and the page has no Nearby point.

**What to read afterwards, before anything else runs on the phones.** System log (`Force stopping`), the power manager's lines (`APwFeedback`), battery
statistics, the node's log, the number of fixes and GPS looks per hour and the longest gap (log tag `IinPublicLocation`, no positions).

## 2026-12-26 — first walk with the daily track (P30, 1.0.472 debug, live site): not passed

**Set-up.** P30 (VOG-L29, Android 10, EMUI), fresh app data, mobile data on, location allowed all the time, "Quiet now" with "Hide me".
Unplugged at 11:37 with 82 %, back on USB at 20:15 with 70 %. Evidence read before any other test: system log, the node's log, battery
statistics, the node's store.

| App opened | Stopped by the system | After the app was left | Track points |
|---|---|---|---|
| 11:35 | 11:51 | about 9 min after the screen went off | 3 |
| 12:15 | about 12:25 | 9 min | 3 (12:15 to 12:18) |
| 18:37 | 18:46 | 9 min | 49 |

- **The system stopped the app every time** (BUG-20). The log of the third stop: `Force stopping com.iinpublic.app … from pid 2542 by app`, and
  that process is Huawei's power manager. For the first two the system log was already overwritten; the battery history shows the same end. The app's
  notification, its foreground service and "Allow all the time" did not prevent it, and Android did not start the service again.
- **While the app lived the track worked** on the third stretch: 49 points in 9 minutes. The second stretch has only 3 points in 10 minutes; not
  looked into, whether the phone moved is not known.
- **Battery, Android's estimate:** 39 mAh for the app in 33 minutes, 28 of it GPS, 10 processor, 1 Wi-Fi: about 1.7 % of the battery an hour while
  recording. The whole phone used 12 % in 8.6 hours.
- **"Hide me" did not hold while the app started** ([BUG-19](../completed.md#hidden-from-the-start-2026-12-26), fixed the same day): each start joined Nearby for some seconds.
- **The debug option that keeps a phone out of Nearby (`stay_out_of_nearby`) had no effect at the first start**; not known why. The phone met a
  person on the live site and its chatbot answered 6 of their Talks.

**Lessons.** Test phones hang on USB, where the power manager leaves the app alone: whatever has to run with the app closed must also be tried
unplugged. Before a phone goes to the live site, show on a local hub that it stays out of Nearby, also after a restart.
