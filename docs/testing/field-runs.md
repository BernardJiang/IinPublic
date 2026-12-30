# Field runs: phones outside, on battery

What happened when a phone was carried around with the app closed. No positions are recorded here, only times and counts. Newest first.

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
