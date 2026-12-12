# Starter Talks: topic research and catalog proposal

Status: research, with implementation started 2026-12-06. Work is tracked as DEFERRED-13 in
`docs/FEATURE-TODO.md`. The examples below are draft starting points, not claims about what current users
want or finished, validated Talk data.

## What already exists

- Starter interest tags are an existing separate experience (`src/shared/starter-tags.ts`). Likes
  teach the chatbot and can become the user's Broadcast On Talks under the current rules. This
  proposal does not silently change that existing feature.
- `src/web/ui/talk-templates.ts` already has 11 editable templates, including a simple Tag, Flow,
  Survey and Route examples. Users can reach them through **Talks → Create talk → Start from a
  template**. The empty-Talks starter shelf is conditional and may disappear once there is Talk
  history. `src/web/ui/starter-talk-seeds.ts` separately creates sample Talks from labeled practice
  contacts. These examples need clearer discovery and explanation before adding another catalog.
- Existing templates open the normal editor with editable fields. Newly selected templates now
  start with Broadcast Off; ordinary new Talks keep their existing default. Existing starter-tag
  Like and responder chatbot behavior do not yet implement the requested manual default.

## Research: broad starting points, not a ranked demand forecast

The evidence below describes mostly U.S. populations, not IinPublic users. Activity participation
and close-friend conversation data do not prove that people want to meet strangers on any topic.
Use the data to pick plausible, varied examples, then validate locally with users and adapt for
language and culture rather than presenting the order as a popularity ranking.

- The [U.S. Bureau of Labor Statistics 2025 time-use survey](https://www.bls.gov/news.release/atus.htm)
  reports substantial leisure time spent on entertainment, socializing, exercise and games. This
  supports trying activity, entertainment and scheduling examples; it does not measure Talk usage.
- The [Outdoor Industry Association's 2025 participation report](https://oia.outdoorindustry.org/participation-trends-report-exec-summary)
  reports growth in hiking, camping and fishing, supporting outdoor activity examples. It is an
  industry report, so its results should be interpreted as a U.S. activity signal.
- [AmeriCorps and Census research on 2025 civic life](https://www.americorps.gov/newsroom/press-release/americorps-reports-more-838-million-americans-volunteered-2025)
  reports both formal volunteering and widespread informal neighbor help, supporting community
  and helping examples. Informal help is not the same as willingness to help an unknown person.
- [Pew Research's 2023 friendship survey](https://www.pewresearch.org/short-reads/2023/10/12/what-does-friendship-look-like-in-america/)
  found work and family commonly discussed among close friends. Use this as a reason to explore
  work/learning themes, not to ask strangers for sensitive family details by default.

## Candidate starter catalog

Each entry should explain its purpose in plain language, show its shape and open an editable copy.
Pair-tags are a kind of Tag in the existing model, not a fifth Talk type. A Route really branches;
a Survey has independent questions. These examples are illustrative and not yet validated against
the editor, matching rules, localization or acceptance tests.

| Type | Starter idea | Example question or roles |
|---|---|---|
| Pair-tag | Language exchange | “I can practice [language A]” ↔ “I can practice [language B]” |
| Pair-tag | Mentoring | “I can mentor in [skill]” ↔ “I would like a mentor in [skill]” |
| Pair-tag | Buy and sell | “I am offering [item]” ↔ “I am looking for [item]” |
| Pair-tag | Skills swap | “I can help with [skill]” ↔ “I can help with [other skill]” |
| Pair-tag | Pet care | “I need help with pet care” ↔ “I can help with pet care” |
| Flow | Coffee or tea | “Interested in a café meetup?” → “Which day works?” |
| Flow | Walking partner | “Would you like a walk?” → “Easy stroll or brisk walk?” → “When?” |
| Flow | Board games | “Interested in playing?” → “Casual or competitive?” → “When?” |
| Flow | Book or movie chat | “Interested in discussing [book/movie]?” → “Online or in person?” |
| Flow | Practice a skill | “Interested in practicing [skill]?” → “Beginner-friendly?” → “When?” |
| Survey | Pick a community activity | Independent questions about activity, preferred day and cost range |
| Survey | Plan a meal | Independent questions about cuisine, timing and price preferences |
| Survey | Choose a shared activity | Independent questions about indoor/outdoor, group size and accessibility preferences |
| Survey | Pick a learning topic | Independent questions about subject, format and time commitment |
| Route | Find a meetup | Indoor → café or games; outdoor → walk or park; then a relevant time question |
| Route | Offer or request an item | Offer → item/condition; request → item/budget; then arrange details privately |
| Route | Neighbor help | Offer help → skill/availability; seek help → task/urgency; both paths can decline |
| Route | Learning or tutoring | Offer → subject/format; seek → subject/level; then discuss schedule |
| Route | Plan a shared ride | Offering → seats/approximate route; seeking → approximate route/time; confirm privately |

Start with a small, balanced featured set and make the full library searchable by purpose and type.
Do not preload exact addresses, current locations, phone numbers, names, ages, prices or sensitive
personal traits. Use neutral placeholders and let the author explicitly choose what to share.
Where an activity may carry safety implications, keep arrangements and identifying details for an
explicit later conversation. Every example needs a natural decline/skip path where appropriate.

## Owner's default and user journey

When someone selects a starter Talk, open a fresh editable draft, not a live example or a message
from a demo person. The user can preview the respondent's path, edit questions and choices, save
or cancel. A new Talk from a starter begins with **Broadcast Off**; no one receives it until the
user explicitly enables sharing or deliberately sends it to an approved audience. Its saved
answers begin **manual / not reusable by the chatbot**. A starter-derived Talk requires a manual
response unless that responder explicitly opts in to automatic answering; existing global chatbot
preferences alone must not silently authorize it. Each person controls their own answer and may
explicitly opt individual answers into approved automatic reuse. Sharing, automatic response and
future answer reuse are separate controls; opting into one must not silently enable the others or
change global chatbot settings.

Preserve the difference between authoring a Talk and answering a received Talk: an example draft
does not pre-answer for the user, and response choice defaults must be enforced wherever the user
actually records an answer, not only in the template metadata. Do not change unrelated existing
Talks, existing starter tags, or a user's previously approved answer rules. Resolve how the manual
answer default interacts with the existing Tag Like path before implementation; it currently
teaches the chatbot automatically. A template must not look or behave like a real sender or a
received response. An explicit preview should not write an answer, create a contact or send data.

## Qualification before promotion

Validate each template's Tag/Flow/Survey/Route structure, branches, match/decline semantics,
editable copies and English/Chinese localization. Test an existing user as well as first run; a
user should be able to rediscover the library after they have Talk history. Assert that cancel and
preview have no side effects, default drafts are not automatically sent, manual answers do not
teach the chatbot, opt-in is explicit, edits/copies are isolated, and the appropriate background
and group-send rules still apply after deliberate sharing. Check usability with people unfamiliar
with the terms Tag, Flow, Survey and Route, and refine topic choices using feedback from the
intended launch communities.
