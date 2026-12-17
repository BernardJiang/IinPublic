# First-run Starter Tags and Starter Talks

Status: implementation design, revised 2026-12-15 (starter Talks replace the demo contacts)
Tracking: `OPEN-32`, `OPEN-87`

## Welcome tour promise

> Ask once. Answer once. Never repeat yourself.

A new user should not face an empty Talks list or be asked to understand the Talk editor before
experiencing the product. IinPublic therefore gives a new local identity the starter interest
tags to answer and the starter Talks, its own Talks with Broadcast Off, to turn on, edit or delete.
The user learns the real interaction model on real Talks; there is no separate tutorial wizard,
multi-step instructor state machine or demo contact.

This follows established interaction guidance: suggested actions reduce typing and make available
choices explicit, while one-question-at-a-time flows reduce cognitive load.

- https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-add-suggested-actions
- https://design-system.service.gov.uk/patterns/question-pages/

## First run

First run opens the product introduction directly. The first slide introduces the digital you as
a chatbot that shares your questions with people nearby and reuses your approved replies. Nearby,
Contacts, and Talks use a tennis example to show sharing, matching, and follow-up questions. Me
shows the profile, and Settings highlights user control, open source, and peer-to-peer exchange.
Back and Next move through the deck, and the window close icon lets users exit early.

Completion or closing sets `iinpublic_actionable_guide_seen_v1` and then opens the **Talks** tab on
the incoming list, where the starter interest tags come first (below). Existing users are not enrolled
retroactively: enrollment occurs only when the identity has no real Talks (its untouched starter
Talks aside), contacts, or non-support conversations. Enrollment state is stored per user ID, so
answering the first tag does not make the rest disappear.

## Starter interest tags (OPEN-87)

After the introduction (finished or skipped) the user lands on the Talks tab. The incoming list
holds the **starter interest tags** (🥾 Hiking, ☕ Coffee, 📚 Books, …); My Talks holds the
starter Talks (below).

- **Ordinary incoming tags.** A starter tag is a normal single-keyword `tag` Talk rendered by the
  normal incoming list. Its only difference from a tag received from a nearby person is that no
  person sent it: it comes from a local starter source that is not a Contact (no Demo bot row), so
  answering it sends no response and creates no exchange record or Contact.
- **Answering uses the normal logic.** Like records the answer, teaches the chatbot its answer for
  that content (`saveChatbotTemplate`), and auto-copies the tag into My Talks (tags copy on answer;
  `copyTalkAutoSave` default on). The copy is the user's own Talk: it carries no starter marker, so
  it is delivered to the Nearby list like any active Talk and receivers answer it normally. Pass
  records an ignore, which the chatbot repeats for that content later.
- **Matching identical tags.** A starter tag has one canonical form in every UI language (type
  `tag`, language `en`, the English keyword); the UI shows the localized label by catalog id. All
  copies therefore share one content identity key: when Bob's copy of 🥾 Hiking reaches Alice, who
  liked the same starter, her chatbot answers it from the stored template, the tag matches, and they
  become Contacts exactly as with any tag match today.
- **One-tap answering.** Tapping a tag likes it: the chip moves right, then down into a **My tags**
  tray. Tags above it that were scrolled past without a tap are passed and fly left, then up off the
  screen. Swipe right or down likes; swipe left or the chip's ✕ passes that tag only; the ✕ on a
  liked chip undoes the like (owner, 2026-11-21). Two-step transforms of about 250 ms; with reduced motion the chips fade. The same
  list behaviour is meant for every incoming tag later, not only starter tags.
- **Catalog: content tags, one set per language.** `src/shared/starter-tags.ts` holds an English
  and a Chinese set (60 tags each, 9 groups), written for each audience: specific things people
  watch, read, play, eat and follow (Sci-fi, Hip-hop, NBA; 火锅, 国产剧, 剧本杀) rather than broad
  activities, because sharing a rarer interest attracts more (Alves 2018). A tag is stored in its
  set's language, so people in the same set match. Groups are display only: an icon heading with
  the group's tags indented below. Emoji are display only too; only the keyword enters the identity
  key. Order: the most widely shared groups first (food, screen, music), the most common tag first
  inside a group, so it is reached before a Like further down passes it. Starter tags skip the
  intake filters (they already follow the UI language). Interests only; buy/sell intents stay in
  TODO2 (DRAFT-OPEN-82).
- **Create my tag.** After the last starter tag a "Something more specific?" prompt explains that a
  tag only a few people share finds your people best; **＋ Create my tag** opens the editor on a new
  tag. Rarer tags are what bond people most, and creating them is what
  keeps people engaged.
- **After matches** the user travels a person↔tag graph built from local data, in any order: a tag
  page lists who likes the tag (senders of that tag ∪ people whose tag exchange with me matched); a
  person page lists their tags, shared first; a tag directory (Contacts → 🏷️) lists every known tag
  with its local like count; Contacts can sort by "Most tags in common".
- **Bounded Contacts.** Every exchange makes a Contact, so people the user has only exchanged Talks
  with are capped (Settings → Talk behavior: 500 / 1,000 / 2,000, default 1,000); beyond it the ones
  sharing the fewest tags and met longest ago are pruned (exchange records deleted, hidden from
  Contacts) until a new exchange brings them back. Explicit Contacts, people with messages, pinned,
  blocked and TechSupport always stay.

## Starter Talks (owner, 2026-12-15)

They replace the four demo contacts (Tag, Flow, Survey and Route Guide), which were local bots
sending practice Talks. A Talk is a natural-language program (spec §3.6.1a); a new user should start
with working programs of their own, not with demos.

- **What:** the uses people are expected to have most, taken from the e2e scenarios and the spec's
  usage cases (`src/web/ui/starter-talk-catalog.ts`): Tennis partner, Hiking buddy, Meet for
  coffee, Dog lovers, Dating, Buying a used dining table, Selling a used bike, a job-seeker route,
  a restaurant survey and a customer satisfaction survey. English and Chinese.
- **Where:** My Talks, as the user's own Talks (role `created`), saved through the normal Talk
  service like a Talk written in the editor. No starter mark.
- **Broadcast Off:** nothing is sent until the user turns a Talk on with the normal Broadcast
  switch. Editing keeps it off; ✕ deletes it.
- **Sample values** where the author's own facts go (time, place, price range, age range, "I
  am"), the owner's choice. The user changes them before turning a Talk on; Broadcast Off keeps a
  sample from going out unseen. Templates differ: their author facts stay blank and required.
- **Public places only:** the wording names public places (a park's public courts, a trailhead, a
  café downtown), never where someone lives, and a starter Talk carries no GPS position, since at
  first launch the device is most likely at home (owner, 2026-12-15).
- **Once:** seeded once per new identity, after its stored Talks and conversations are read; a
  deleted starter Talk does not come back. The untouched starter Talks do not make the identity
  look established, so it still gets new starter tags. The E2E harness turns seeding off
  (`iinpublic_starter_contacts_disabled`) like the starter tags.

## Visibility rules

- Starter tags are incoming Talks and starter Talks are outgoing ones; both respect the normal
  Incoming/Outgoing and type filters.
- Completion/outcome filters apply only to incoming rows; they must never hide newly authored
  outgoing Talks.
- Saving a newly created Talk turns on Outgoing, enables its type, and clears stale text/date
  filters so the user immediately sees what they created.
- Me remains a flat question/answer history regardless of whether an answer came from a real
  contact, a starter tag, or the user's own authored Talk.

## Product language

**Build your digital you** introduces the user's personal chatbot. There are no demo bots or demo
contacts.

## Acceptance

- Starter interest tags (OPEN-87): unit coverage for canonical identity keys across UI languages,
  starter answers sending nothing and creating no Contact, the chatbot template on Like, copies
  without the starter marker, and the like/pass ordering; a journey where five users like
  overlapping starter tags and Talk exchange matches exactly the shared ones.
- Starter Talks: unit coverage that every catalog Talk validates in both languages with no blank
  and sample built-in values, one-time seeding per new identity only after stored data is read,
  the E2E opt-out, and the handler saving each with Broadcast Off and sending nothing
  (`starter-talk-seeds.test.ts`, `talk-event-handlers.test.ts`). Browser: `stage1/87` (all off;
  turn one on, edit one, delete one, reload) and `stage2/102` (from the other person's side, only
  the Talk turned on arrives).
- Android and iOS use the same web runtime; one phone is enough for final shell smoke testing.
