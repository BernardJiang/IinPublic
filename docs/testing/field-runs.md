# Field runs: phones outside, on battery

What happened when a phone was carried around with the app closed. No positions are recorded here, only times and counts. Newest first.

## 2026-12-27 — planned: the hike

**Question.** Does the app live through some hours in a pocket now that it uses GPS for seconds a minute instead of steadily (1.0.477)?
P30 (Huawei, the phone that stopped it three times) and PH-1 (plain Android 10, the comparison; weak battery), both with a SIM.

**Set-up, each step shown on a local hub first.** Same version on both; location allowed all the time; "Quiet now" with "Hide me" set before the phone
meets the live site. Two cold starts each: the hub's log has no announcement and no search from the phone, and the page has no Nearby point.

**What to read afterwards, before anything else runs on the phones.** System log (`Force stopping`), the power manager's lines (`APwFeedback`), battery
statistics, the node's log, the number of track points per hour and the longest gap,
and what woke each GPS look (log tag `IinPublicLocation`: motion, alarm, fix or timer). No positions.

## 2026-12-26 — first walk with the daily track (P30, 1.0.472 debug, live site): not passed

**Set-up.** P30 (VOG-L29, Android 10, EMUI), fresh app data, mobile data on, location allowed all the time, "Quiet now" with "Hide me".
Unplugged at 11:37 with 82 %, back on USB at 20:15 with 70 %. Evidence read before any other test: system log, the node's log, battery
statistics, the node's store.

| App opened | Stopped by the system | After the app was left | Track points |
|---|---|---|---|
| 11:35 | 11:51 | about 9 min after the screen went off | 25 (none between 11:40 and 11:47, one at 11:47) |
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
