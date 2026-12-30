# Google Play: location with the app closed (form and video)

Text of 2026-12-27, brought up to date on 2026-12-28 for the release after 1.0.496: the owner wants the feature in it, so its bundle names the permission.
Google's rules, read on 2026-12-27: [background location](https://support.google.com/googleplay/android-developer/answer/9799150),
[explanation inside the app](https://support.google.com/googleplay/android-developer/answer/11150561).

**Where:** Play Console → App content → Sensitive app permissions → Location permissions. The form appears once a bundle with the permission has been uploaded.

## Decided (owner, 2026-12-27) and built in 1.0.491

1. **The explanation also comes when somebody saves a quiet place**, not only after the switch in Settings. Nothing is on until they agree: "Not now", the
   Back key or Escape leave it off, and the place is saved either way.
2. **The button says "Agree"**, beside "Not now".
3. **The text**, as the video has to show it:

   > **Allow location all the time?**
   >
   > IinPublic collects location data to keep your quiet places, the people near you and your private daily track up to date even when the app is closed or
   > not in use.
   >
   > Your exact location stays on this device unless you send it to someone yourself. Otherwise, other people only see an area of the size you chose. On the
   > next screen, choose “Allow all the time”.

**The biggest risk:** Google names "suggest nearby friends or connections" as something an app can do while it is open. Finding people alone may
therefore be refused. Protection counts for more, so the text begins with hiding at home. Both reasons are the owner's (2026-12-26).

## The form

Name one feature only; several lead to a refusal. Google's page gives no length limit, so there is a long and a short answer.

### What is the main purpose of your app?

> IinPublic helps people meet others near them who answer everyday questions the same way. The app lists the people nearest to the user, exchanges short
> questions ("Talks") with them phone to phone, and tells the user when somebody nearby gave a matching answer.

### Why does your app need access to the location in the background? (long)

> One feature: Nearby, which shows the user to people around them as an approximate area and hides them at places they choose.
>
> Users mark quiet places, such as their home, where they do not want to be shown to strangers. When they arrive there, the app hides them. People come
> home with the phone in a pocket and the app closed. Without background location the app cannot notice it, and the user stays listed for others although they
> asked to be hidden there.
>
> The same feature keeps the area right when the user moves to another part of town. Otherwise they would go on being shown in a place they have left,
> would be matched with people there, and would miss the notification about a matching answer from someone who is really near them.
>
> Location while the app is in use cannot replace this. Arriving somewhere happens while the phone is in a pocket, and the user would have to open the app at
> every place just to be hidden.
>
> It is off until the user switches it on. The app explains it first, then Android asks. It takes a few updates an hour, never continuous tracking. Other
> people only see the center of a square on a fixed grid, 3 kilometers wide unless the user picks another size, never the exact position. The location is not used for advertising and not
> sold. The user can switch it off at any time, and the rest of the app works without it.

### The same (short, under 500 characters)

> Nearby shows the user to people around them as an approximate area and hides them at quiet places they choose, such as their home. People arrive there with
> the phone in a pocket and the app closed. Without background location the app cannot notice it: the user stays listed although they asked to be hidden,
> or is shown in a part of town they have left. Off by default, a few updates an hour, never the exact position to others, no advertising.

## The video

**Recorded 2026-12-27 with 1.0.491:** 29.7 seconds, 1920×1080, no sound. The owner has the file (`IinPublic-background-location-1.0.491.mp4`, not in the
repository), uploaded it to YouTube on 2026-12-28 and has the link (not written here: this repository is public).

30 seconds at most, as an unlisted YouTube link (Google Drive also works). It has to show how the feature is switched on, our whole explanation, Android's
question, and the feature at work with the app closed. Two devices: Maya's (M10 tablet, Android 16) and Leo's (PH-1). Invented names, public places in
Chicago only, never a home.

| Time | Picture | Caption |
|---|---|---|
| 0:00–0:05 | Maya: Settings → Quiet places and times → adds a quiet place on the map | Maya adds a place where she does not want to be shown. |
| 0:05–0:12 | Our explanation "Allow location all the time?" comes up by itself, enlarged and held still so that all of it can be read; she taps "Agree" | IinPublic explains what it uses location for. |
| 0:12–0:15 | Android's page; she chooses "Allow all the time" | Maya decides on Android's own page. |
| 0:15–0:17 | The app is closed; the home screen | The app is now closed. |
| 0:17–0:19 | Both screens: Leo's Nearby list with Maya in it | Maya is on Leo's list of people nearby. |
| 0:19–0:22 | Maya is gone from Leo's list | She arrives at her quiet place. The app hides her by itself. |
| 0:22–0:24 | Maya is on Leo's list again | Later, in another part of town, she is shown again. |
| 0:24–0:28 | Leo answers "Yes, I'm in"; Maya pulls down her notifications and taps "New match" | Someone near her gives a matching answer. Her tablet tells her. |
| 0:28–0:30 | The match | She opens the match. |

- Small line at the bottom: "Waiting time cut for this video.", from 0:17 "Movement simulated and waiting time cut for this video." A label under Maya's
  tablet names the simulated position. The real wait until Leo's phone noticed the hiding was about 4 minutes.
- The match notice makes a sound but does not pop up over the home screen, so the video opens the list of notifications. Clear or snooze other apps'
  notices first, and cover the name of the Wi-Fi network, which that page shows.
- No voice is needed; the captions say everything. English, because the reviewers read English.
- It was recorded from the screens of the test devices on our own test server, with simulated walking (`native-app/54` makes the same moves).
- Record it again if the explanation changes before the version is sent in: the video has to show it as it is there.

## With the same upload

- **Store description**, after "Places" (English approved by the owner 2026-12-26; the Chinese lines are unchecked translations). Google wants it said there too:

  > • Also with the app closed: if you allow location all the time, IinPublic keeps finding people near you while your phone is in your pocket. You can turn
  >   this off at any time.
  >
  > • 应用关闭时也可以：如果你始终允许使用位置，手机放在口袋里时，IinPublic 也会继续寻找你附近的人。你可以随时关闭。
  >
  > • 應用程式關閉時也可以：如果你一律允許使用位置，手機放在口袋裡時，IinPublic 也會繼續尋找你附近的人。你可以隨時關閉。

- **Privacy page:** already describes it (2026-12-25).
- **Manifest:** `ACCESS_BACKGROUND_LOCATION` is in `src/main` since 1.0.497, so Settings shows the switch to everyone.
- **Data safety:** [the answers](PLAY_STORE_SUBMISSION.md#data-safety-form), with "Precise location" ticked. Google refused 1.0.490 on 2026-12-28 because it was not.
