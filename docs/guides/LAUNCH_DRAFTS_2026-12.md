# Launch drafts (2026-12-19)

Drafts for the owner to edit and approve.

**Status 2026-12-19 evening:** "What's new" for 1.0.381 replaced (live, no review needed) with
"Ask once. Answer once. Never repeat yourself. …". Store listing sent for review: short description
"Ask once, Answer once, Never repeat yourself. Meet people by your own rules" (owner's words), new
full description (owner: no "No ads" line, may add ads later), the 5 new screenshots; AI labels on
the app icon and feature graphic (owner's choice). Owner clicks Publish after approval. Still open:
Teen rating, "Data can't be deleted" (Data safety), feature graphic still shows the old slogan.

## Play Store listing: what is live now (checked 2026-12-19)

The public listing still shows the **September text**, not the 2026-12-16 drafts in
`PLAY_PRODUCTION_LISTING.md`:

- Short description: "Build your digital you, one answer at a time"
- Full description mentions "Join chat rooms by location or topic", a retired feature.
- Content rating shown: **Teen**, though the target audience is 18+.
- Data safety shows **"Data can't be deleted"**, although erase exists (Settings → erase).

The 12-16 drafts were saved as a draft and the AI asset declaration was left unanswered, so they
were probably never sent for review. Fix: Store listings → Default store listing → check the draft
is still there → answer the AI asset question → Save → Publishing overview → send for review →
Publish.

## Play Store: short description (≤ 80)

> Meet people who answer life's questions the way you do. No account needed.

(73 characters.) Alternatives:
- "Answer short questions; find the people who think like you. No sign-up." (72)
- the 12-16 draft: "Meet people near you who answer life's questions the way you do." (64)

"Near you" is dropped from the first line on purpose: while the user count is under ~500, everyone
sees everyone worldwide (`selectNearbyAudience`, design doc §3.7).

## Play Store: full description

Use the 12-16 draft in `PLAY_PRODUCTION_LISTING.md`, with one change to the Nearby bullet so the
worldwide early phase is a selling point, not a footnote:

> • Nearby: see the people nearest to you on a list and a map. While IinPublic is young, the first
>   few hundred members all see each other, wherever they live: join early and you meet the whole
>   community.

## Show HN post

"Show HN" is a post type on Hacker News (news.ycombinator.com) for showing something you built.
Rules that matter: people must be able to try it without signing up (true here), the author posts
it, and the author answers comments, especially in the first 2–3 hours. Best time: a weekday
morning, US Eastern time (about 6–9 am Pacific). Don't ask friends to upvote; HN penalizes it.

**Title** (≤ 80 characters):

> Show HN: IinPublic – meet people by how they answer questions; no account, P2P

Alternatives: "Show HN: IinPublic – ask once, answer once, never repeat yourself" ·
"Show HN: A people-matching app with no accounts and no server-side profiles"

**URL:** https://iinpublic.com

**Text** (first comment, from the owner):

> Hi HN. I built IinPublic: ask once, answer once, never repeat yourself. Build your digital you,
> one answer at a time. It's an app for meeting people by what they think instead of by photos.
>
> You answer short questions ("Talks"), or write your own in plain language. When two people
> answer a Talk compatibly, they match and can chat one to one. If the same Talk reaches you
> again, the app repeats your earlier answer, so you answer each question once.
>
> Some design choices that may interest HN:
>
> - No account, email or password. Your identity is a key pair on your device.
> - Your answers, contacts and chats live on your device (Gun.js graph) and travel between phones.
>   Chats go phone to phone over WebRTC; the server is a relay and introducer, not a database of
>   profiles. Talk plaintext never goes to the hub, and an end-to-end test checks the wire for it.
> - Location is blurred to the centre of a grid square (≥ 400 m) before anyone else sees it.
> - On Android, each phone runs a small Node.js node, so phones can also find each other over
>   Wi-Fi Direct and Bluetooth without the internet.
> - A Talk is a small program written in natural language: a question graph whose answers mark
>   "match" or "ignore". No loops, exact matching.
>
> It's early: while there are fewer than ~500 users, everyone sees everyone worldwide, so the
> first people to join meet the whole community.
>
> Web: https://iinpublic.com · Android: Google Play (12 countries) or the APK on the site ·
> Code (MIT): https://github.com/BernardJiang/IinPublic
>
> I'd love feedback on the matching model and on the privacy design. Happy to answer anything.

Check before posting: every claim above against the release (worldwide visibility, MIT licence,
Play countries, Wi-Fi Direct/Bluetooth on current builds), and that the repo README explains how
to run it, since HN readers will open the code.

## Pending: slogan line in the store listing (owner 2026-12-19)

When the listing now in review is approved, edit the full description so it opens:

> Ask once, Answer once, Never repeat yourself.
> Build your digital you, one answer at a time.

then save and send for review again (owner clicks Publish). The "FOR ADULTS" section stays unless
the owner changes the 18+ target audience (Teen content rating is the owner's choice and stays).

## Website

`src/web/index.html`: meta description and Open Graph tags now carry both phrases (link previews
and search results). Goes live with the next deploy.
