# Production listing: review and drafts (2026-12-15)

Read-only check of Play Console before the first production release. Nothing in Play Console was
changed. The drafts below are for the owner to approve before anything is pasted.

## What Play Console has now

| Item | Status | Action |
|---|---|---|
| Location permissions declaration (App content) | Saved 2026-12-15, not yet sent for review. Was **needs attention.** The bundle asks for `ACCESS_FINE_LOCATION`; Play wants a declaration. Deadline **Jan 28, 2027**; after that, updates are blocked | Submit the declaration below |
| App name | IinPublic | Keep |
| Short description | "Build your digital you, one answer at a time" | Replace (below) |
| Full description | 807 characters, last updated Sep 28; talks about "chat rooms by location or topic" (retired) | Replace (below) |
| Screenshots | 4 from the first build: welcome, chatrooms, talks, settings | Retake: Nearby list, map, a Talk, a match chat |
| Icon, feature graphic | Present | Keep |
| Category | App → Social | Keep |
| Store contact | iinpublic2026@gmail.com, https://iinpublic.com | Keep |
| Privacy policy | https://iinpublic.com/privacy.html; the repo copy covers location blur, one-time exact messages and the 30-day track cleanup | Make sure the live site matches `public/privacy.html` at release |
| Target audience | 18 and over, minors blocked | Keep (matches the production application) |
| Data safety | Answers recorded in `PLAY_STORE_SUBMISSION.md` ("Data Safety form") | Re-check precise location and TechSupport rows against the release build |
| Pre-launch report | None generated ("Upload artifacts to generate…") | Check Pre-launch report → Settings is on before the production build |

## Production release draft (2026-12-16)

Production access was granted 2026-12-16. Claude saved a **draft** production release (not sent):
bundle 1000378 (1.0.378), release name "1000378 (1.0.378)", 39.7 MB for new installs, en-US notes:

> First public release of IinPublic.
> - Answer short Talks and tags; people nearby who answer alike become your most similar contacts.
> - Chat phone to phone after a match.
> - No account, email or password. Others never see your exact location.

Preview shows one error: **no countries / regions selected** for the Production track. Publishing
overview lists only the location permissions declaration as unsent. The live
iinpublic.com/privacy.html matches `public/privacy.html` (both "Updated December 12, 2026").

Later 12-16 (owner: "All countries"): Production → Countries / regions set to all **178**
countries / regions and saved (staged in Publishing overview, not sent). The release preview now
says **Ready to release**, no errors. Play offers no staged-rollout percentage on a first
production release, so it goes to 100%. The release itself was left as a draft (not saved to
Publishing overview), because with managed publishing off "Send for review" sends every staged
change together, so it can't go out early with the old listing.

Left for the owner, in order:
1. ~~Countries~~ done. Changed the same day (owner: the app speaks English and Chinese only, no
   capacity for other languages or moderating them) from all 178 to **12**: United States, Canada,
   United Kingdom, Ireland, Australia, New Zealand, India, Philippines (English); Taiwan, Hong Kong,
   Singapore, Malaysia (Chinese). Saved, staged, not sent. Mainland China has no Google Play; it
   gets the APK from iinpublic.com. Add countries later without a new build.
2. ~~Store text~~ pasted 2026-12-16 (owner: "Paste the drafts"): Store listings → Default store
   listing → short (64 chars) and full (1,653 chars) descriptions below, verbatim, **Save as draft**.
   The review step (Next) asks an **AI asset declaration** ("Don't label assets" / "Label assets
   created or edited using AI"): left unanswered for the owner, its Save not clicked. Old full
   description (807 chars, Sep 28) kept below under "Previous full description".
3. ~~Retake screenshots~~ taken 2026-12-16: `assets/screenshots/play-store-2026-12/` (1-tags,
   2-nearby-most-alike, 3-nearby-map, 4-answer-a-talk, 5-chat), 1080×2160 PNG, made-up test users
   (Maya, Leo, Sofia, Ken, Priya) around downtown San Diego, app in Android mode. Made by the
   untracked `tests/e2e/scratch-play-store-screenshots.spec.ts`. Uploaded 2026-12-16 (owner's ask)
   to Default store listing → Phone screenshots in order 1–5; the 4 old ones were taken off the
   listing (still in the asset library). Saved as draft.
4. Production release → Next → Save (no rollout % on a first release); then Publishing overview →
   **Send for review** (sends the release, the listing changes and the location declaration together).
5. After it goes live: download Play's signed universal APK for 1000378 and run
   `npm run release:website-apk` (owner rule, OPEN-115) if the website should offer 1.0.378.

## Location permissions declaration (draft)

**User-facing features that need ACCESS_FINE_LOCATION** (tick):
- Search nearby
- One-time location sharing
- Live tracking (the optional private track history; owner 2026-12-15)
- Automated location tagging (Talks carry the author's grid square; exact event locations on the device)
- Geofencing (Quiet places: home/work radius blurs or hides the user; `src/shared/quiet-places.ts`)
- Nearby devices

**Precise location reason** (Play allows 4000 characters):

> IinPublic shows people near you and lets you meet them. Precise location is used for six
> user-facing features. Quiet places, the Nearby area and the optional track history also work while
> the app is closed, only if the user separately allows location "all the time":
>
> 1. Your own position on the map and Nearby list. With approximate location only, a user's own
>    dot was placed 1–3 km away from where they stand, so the nearest-people list and the map were
>    wrong for them. Other users never receive the precise point: the app only publishes the
>    centre of a grid square (at least 400 meters across, larger depending on the user's
>    settings and GPS accuracy), so precise location stays on the device.
> 2. One-time location messages. In a chat with a match, the user can choose to send their exact
>    location once (for example to meet). They see the location before confirming; it does not
>    update afterwards.
> 3. Nearby devices on Android 12 and older. Wi-Fi Direct and Bluetooth discovery between two
>    phones requires ACCESS_FINE_LOCATION on those Android versions; on Android 13 and newer the
>    app uses NEARBY_WIFI_DEVICES and Bluetooth permissions instead, marked "neverForLocation".
> 4. Optional private track history. It is on when the user allows location and can be
>    turned off in Settings > Location (from 1.0.401). The app saves their own exact positions on the device, so
>    they can review where they have been. These points are never sent to other users or to us,
>    and are erased after 30 days or on request.
> 5. Automatic location on the user's own content. When a user creates a Talk, the app attaches
>    the centre of their grid square (never the precise point) so people nearby can find it and see
>    roughly how far away it is. On the device, the app also stores the exact location alongside
>    the user's own events for their private history; exact event locations are removed after 30
>    days.
> 6. Quiet places. The user can save places such as home or work with a radius. While they are
>    inside one, the app automatically blurs their Nearby position to a large region or hides them
>    from Nearby and the map. Quiet places are stored only on the device and never sent to other
>    users or to us.
>
> Location is optional: the permission dialog still lets the user choose "Approximate", and the
> app works without location.

**Background location: not needed now.** Since 1.0.478 release builds do not name the permission (owner, 2026-12-26: defer the form), so none of this
applies until "Follow my location while the app is closed" is offered to everyone. Kept for that day. Rules read on 2026-12-26 in Google's help:
[background location](https://support.google.com/googleplay/android-developer/answer/9799150),
[declaration form](https://support.google.com/googleplay/android-developer/answer/9214102).

- **When:** the form appears in Play Console → App content → Sensitive app permissions → Location permissions, once an app bundle with this permission has
  been uploaded (Play still has 1.0.395 or older, without it). The release then waits as "pending publication"; Google says up to several weeks.
- **Before it:** the live privacy page must already name location with the app closed. Ours does from the first website release after 1.0.400 on.
- **Name one feature only.** Google rejects a form that names several. The feature is Nearby with the app closed, and staying quiet is part of it
  (owner, 2026-12-26: "need to locate nearby people and stay quiet when needed"). The daily track is left out here; the explanation inside the
  app names everything, as Google asks.

*What is the main purpose of your app?*

> IinPublic helps people meet others near them who answer everyday questions the same way. The app lists the people nearest to the user, exchanges short
> questions ("Talks") with them phone to phone, and tells the user when somebody nearby gave a matching answer.

*One location-based feature that needs access in the background, and why:*

> Nearby, while the app is closed. Nearby always has to know in which part of town the user is, for two sides of the same thing: to find the
> people around them, and to stop showing them to others at a place they marked as quiet, such as their home. The user answers questions once and
> puts the phone away; Nearby goes on in the background and shows a notification when somebody close by gave a matching answer. People meet while
> they are out, with the phone in a pocket, so this happens almost only while the app is closed. Without background location Nearby would stay at
> the place where the app was last open: the user would be shown to, and matched with, people in a part of town they have left, would miss the people
> really near them, and would still be visible after coming home. Location while the app is in use cannot replace this, because the user would
> have to keep the app open on the screen while walking. Other people only see the centre of a grid square, never the exact position.
> The permission is asked for on its own, after an explanation in the app, and the app works without it.

*Video* (YouTube link, unlisted; about 30 seconds; real phone; test location in a public place, never someone's home):

1. Settings → Location → "Follow my location while the app is closed" is switched on: our explanation "Allow location all the time?", long enough to read it.
2. Continue → Android's page → "Allow all the time".
3. The app is closed: home screen.
4. The phone comes to another part of town, where somebody with a matching answer is: the match notification appears. A tap opens the match.

*Store listing:* Google wants it said there too. Add these lines after "Places" with the upload that has this permission, not earlier (en-US approved by the
owner on 2026-12-26; the Chinese ones are translations nobody has checked):

> • Also with the app closed: if you allow location all the time, IinPublic keeps finding people near you while your phone is in your pocket. You can turn
>   this off at any time.
>
> • 应用关闭时也可以：如果你始终允许使用位置，手机放在口袋里时，IinPublic 也会继续寻找你附近的人。你可以随时关闭。
>
> • 應用程式關閉時也可以：如果你一律允許使用位置，手機放在口袋裡時，IinPublic 也會繼續尋找你附近的人。你可以隨時關閉。

Update this declaration in the release that adds an automatic move-by-move event log, Talks that
publish a precise location (for example a taxi pair-tag): those can
add "Location tagging by user" or shared live tracking (owner 2026-12-15).

## Short description (draft, ≤ 80 characters)

> Meet people near you who answer life's questions the way you do.

(64 characters)

Alternative: "Answer once, find people nearby who think like you. No account needed." (70)

## Full description (draft, ≤ 4000 characters)

> Meet people near you who answer life's questions the way you do.
>
> IinPublic matches you with people by what you actually think, not by swiping photos. Answer short
> questions and tags once; the app finds the people nearest to you who answered alike and lists
> them as your most similar contacts. Then you chat phone to phone.
>
> HOW IT WORKS
> • Talks: a Talk is a question, or a short set of questions, written in plain language. Answer
>   the ones you like, or write your own.
> • Your chatbot: when the same Talk reaches you again, your chatbot repeats the answer you already
>   gave. It never invents an answer for you.
> • Matches: when you and someone else answer a Talk compatibly, you find each other in Contacts
>   and can start a real one-to-one conversation.
> • Nearby: see the people nearest to you on a list and a map. While IinPublic is new, "nearest"
>   can mean another city or country, so you can meet people anywhere from day one.
> • Places: create or join a Place for an event, a venue or a campus and see who is there.
>
> PRIVATE BY DESIGN
> • No account, no email, no phone number, no password. Your identity is a key on your phone.
> • Your answers, contacts and chats are stored on your device and travel phone to phone.
> • Others never see your exact location: Nearby uses the centre of a grid square. You can send
>   your exact location to a match once, only when you choose to.
> • No ads, no analytics, no data sold.
> • Open source (MIT): github.com/BernardJiang/IinPublic
>
> FOR ADULTS
> IinPublic is for people 18 and over. Dating-related Talks reach only members verified as adults.
> Block anyone from their profile; ask TechSupport in the app for help at any time.

(About 1,660 characters.)

Check before pasting: every claim matches the release build (Places, Nearby wording, "No ads").
The app's own tab label is still "Chatrooms" (`navChatrooms` in `src/web/ui/ui-translations.ts`), so
the description avoids naming that tab.

## Screenshots to retake (phone, 1080×2200 or similar)

1. Nearby list with a few people and the similarity order.
2. The map with my dot and others' squares.
3. A Talk being answered (tag or flow).
4. A match: the contact and a short chat.
5. Optional: a Place.

Use test users, not real people's names or faces, and no real precise location.

## Previous full description (replaced 2026-12-16)

Short: "Build your digital you, one answer at a time"

> Build your digital you, one answer at a time.
>
> IinPublic lets you talk to hundreds of people about hundreds of topics at
> once — without scrolling through profiles or repeating yourself. Write a
> question in plain language (a "Talk"), other people answer it, and the app
> surfaces who you're actually compatible with.
>
> HOW IT WORKS
> • Write a Talk once — a real question you'd genuinely ask or answer often.
> • Your chatbot repeats your approved answer whenever the same question
>   comes up again. It never invents an answer for you — only reuses one you
>   already gave.
> • When you and someone else answer a Talk compatibly, that's a match —
>   find them in Contacts and start a real conversation.
> • Join chat rooms by location or topic to discover who's around. The
>   conversation itself always stays one-to-one.
