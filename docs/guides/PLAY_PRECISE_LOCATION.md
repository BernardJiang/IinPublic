# Google Play: why the app needs the precise location (form)

Draft of 2026-12-28, for the 3 km default. Google wants this from every app that names `ACCESS_FINE_LOCATION`, by **2027-01-27** (60 more days on request):
[Google's page](https://support.google.com/googleplay/android-developer/answer/17033915), read on 2026-12-28.

**State on 2026-12-29:** the form is in our Play Console (App content → Location permissions) and had been filled in on 2026-12-15 for an earlier version. That text said
"never in the background" and called the daily track off by default; neither is true for 1.0.506. The same page holds the
[form for location with the app closed](PLAY_BACKGROUND_LOCATION.md). It shows one of the two, and saving one empties the other. For a version that names
`ACCESS_BACKGROUND_LOCATION`, as 1.0.506 does, it shows the second. If Google asks for this one again, use [the corrected answer](#corrected-2026-12-29).

**Where:** Play Console → App content → Location permissions. The owner fills it in; compare the questions with this draft first, the wording may differ.

## What the app uses the precise position for

| Use | In Google's list | Why an approximate position is not enough |
|---|---|---|
| Nearby: who is around me, and my place on my own map | Search nearby | People are found by squares on a fixed grid, 3 kilometers wide by default; users can pick 400 meters or 1 kilometer. Android's approximate position is one to three kilometers off, so the square, and with it the people, would often be wrong. |
| Quiet places: hidden at home or at work | Area-specific actions | A quiet place is a circle of 200 meters to 2 kilometers, 500 meters by default. A position that is kilometers off cannot tell whether the user is inside. |
| Phone-to-phone connection without a network, Android 12 and older | Nearby devices | Android itself asks for the precise location there before an app may use Wi-Fi Direct. From Android 13 on the app uses "Nearby devices" instead. |
| My daily track, kept on this device only | Automated tagging | The user's own route. An approximate position would not show where they were. |
| "My exact place" in a message, confirmed each time | One time location sharing | The user wants a friend to find them. |

The user can choose "Approximate" in Android's question, or no location at all; the app then works with a larger area or a place picked on the map.

## The answer (long)

> IinPublic shows the people nearest to the user and lets them exchange short questions phone to phone. It works while the user moves through a town, so it needs
> the position again and again while the app is in use, not once.
>
> The position hides the user at quiet places they mark, such as their home. These are circles of 200 meters to 2 kilometers. With an approximate position the app
> cannot tell whether the user is inside, and would fail to hide them where it matters most.
>
> It also chooses the right square on the grid. The app never shows the exact position to people nearby: it publishes only the center of a square, 3 kilometers wide
> unless the user picks another size (400 meters, or 1, 10 or 50 kilometers). An approximate position is off by one to three kilometers. The user would often be placed
> in a wrong square, see the wrong people, and be shown to strangers in a part of town where they are not.
>
> A location button cannot replace this, because both depend on noticing that the user has moved, without a tap each time.
>
> On Android 12 and older, Android also requires the precise location permission for Wi-Fi Direct, which connects two phones without a network.
>
> The exact position stays on the device unless the user sends it to someone in a message, after a separate confirmation. It is not used for advertising and not sold.
> Users who allow only the approximate location can still use the app, with a larger area.

## The same (short, under 500 characters)

> Quiet places hide the user inside circles from 200 m, and Nearby finds people by squares on a grid (3 km by default), again and again while they move. An approximate
> position is off by 1–3 km: the user would not be hidden at home, and wrong people would appear. A location button cannot notice movement. Others only see the
> center of a square, never the exact position. Wi-Fi Direct on Android 12 and older also requires this permission. No advertising, no sale.

<a id="corrected-2026-12-29"></a>
## The answer of 2026-12-15, corrected on 2026-12-29 for 1.0.506

Ticked: Search nearby, One-time location sharing, Live tracking, Automated location tagging, Geofencing, Nearby devices. Text (up to 4000 characters):

> IinPublic shows people near you and lets you meet them. Precise location is used for six user-facing features while the app is in use. With the app closed it is used only if the user switches that on and chooses "Allow all the time" (off by default).
>
> 1. Your own position on the map and Nearby list. With approximate location only, a user's own dot was placed 1-3 km away from where they stand, so the nearest-people list and the map were wrong for them. Nearby never gives other users the precise point: the app only publishes the centre of a grid square (3 kilometers across by default; the user can pick 400 meters, or 1, 10 or 50 kilometers).
>
> 2. One-time location messages. In a chat with a match, the user can choose to send their exact location once (for example to meet). They see the location before confirming; it does not update afterwards.
>
> 3. Nearby devices on older Android versions. Wi-Fi Direct discovery up to Android 12 and Bluetooth discovery up to Android 11 require ACCESS_FINE_LOCATION; newer versions use NEARBY_WIFI_DEVICES and Bluetooth permissions instead, marked neverForLocation.
>
> 4. Private daily track. Once location is allowed, the app saves the user's own exact positions on the device, so they can review where they have been. It can be turned off in Settings > Location. These points are never sent to other users or to us, and the user can erase them at any time.
>
> 5. Automatic location on the user's own content. When a user creates a Talk, the app attaches the centre of their grid square (never the precise point) so people nearby can find it and see roughly how far away it is. On the device, the app also stores the exact location alongside the user's own events for their private history; exact event locations are removed after 30 days.
>
> 6. Quiet places. The user can save places such as home or work with a radius of 200 meters to 2 kilometers. While they are inside one, the app automatically blurs their Nearby position to a large region or hides them from Nearby and the map. Quiet places are stored only on the device and never sent to other users or to us.
>
> A location button is not sufficient: Nearby and quiet places depend on noticing that the user has moved, without a tap each time.
>
> Location is optional: the permission dialog still lets the user choose Approximate, and the app works without location.

## Later: the location button

From target Android 17 (API 37) on, a one-time use of the precise position has to go through Android's own location button. That concerns "my exact place" in a
message. The app targets API 36 today, so nothing has to change now; do it together with the move to API 37.
