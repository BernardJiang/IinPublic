# Google Play: why the app needs the precise location (form)

Draft of 2026-12-28, for the 3 km default. Google wants this from every app that names `ACCESS_FINE_LOCATION`, by **2027-01-27** (60 more days on request):
[Google's page](https://support.google.com/googleplay/android-developer/answer/17033915), read on 2026-12-28. The form was announced for December 2026 and was
not in our Play Console on that day. It is separate from the [form for location with the app closed](PLAY_BACKGROUND_LOCATION.md).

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

## Later: the location button

From target Android 17 (API 37) on, a one-time use of the precise position has to go through Android's own location button. That concerns "my exact place" in a
message. The app targets API 36 today, so nothing has to change now; do it together with the move to API 37.
