# Apply for production: draft answers

Drafted 2026-12-14, the day Play Console unlocked **Apply for production** for IinPublic.
Each text answer has a 300-character limit; the count is shown after each draft.

The questions in section 1 were copied from the form on 2026-12-14. Sections 2 and 3 only open
after section 1 is filled in, so their wording here comes from Google's published version of the
form. Check it against the real screens before pasting.

**Check before you submit:**
- Twelve Testers: if you bought credits there, it counts as a paid provider. Say so in Q1.
- Q2.1 (audience) has to match **App content → Target audience** in Play Console.
- Q3.2 says testers reported no crashes. Look at **Android vitals** (crashes and ANRs) for the
  test period first.

---

## 1. About your closed test

**1.1 How did you recruit users for your closed test?**

> Test-for-test exchanges with other indie developers: the androidclosedtesting Google Group, Reddit test-for-test posts, the Twelve Testers swap site and direct emails. We joined each partner's test and used their app daily too. Testers joined a public Google Group and opted in on Play.

(286 characters)

**1.2 How easy was it to recruit testers?**

**Difficult.** Reaching 12 took about 4 days. Many people who joined the group never opted in on
Play, and the count stayed at exactly 12 for the whole 14 days.

**1.3 Describe the engagement you received from testers**

> Most testers opened the app daily and tapped interest tags, but few tried the core features: Nearby discovery and phone-to-phone chat need 2 people physically close together, and testers were in different countries, some on emulators. Real users would meet nearby people and chat with matches.

(293 characters)

**1.4 Summary of the feedback, and how you collected it**

> Collected in the pinned thread of our tester Google Group, by email, in Twelve Testers chats and through the in-app TechSupport chat. Testers confirmed installs and daily use; one reported that Arabic map labels drew left to right with letters unjoined, which we fixed. No crash reports.

(287 characters)

---

## 2. About your app

**2.1 Who is the intended audience of your app?**

> Adults who want to meet people near them by shared interests, not by swiping profiles: people new to a city, travellers and anyone looking for local friends or activity partners. Dating-related Talks are delivered only to members verified as 18+.

(246 characters)

**2.2 Describe how your app provides value to users**

> You answer short questions and tags once; IinPublic finds the people nearby who answered alike and lists them as your most similar contacts, then you chat phone to phone. No account, email or password is needed, data stays on your device, and the source code is open (MIT).

(273 characters)

**2.3 How many installs do you expect in your first year?**

**0–10K.** It's a new app from a solo developer with no marketing budget.

---

## 3. Your production readiness

**3.1 What changes did you make based on what you learned during your closed test?**

> Fixed right-to-left map labels (Arabic, Hebrew) a tester reported. Running the app on 6 Android phones daily during the test, we also fixed memory growth on idle phones, P2P on mobile data and map centering, and made Nearby refresh less often. These ship in the production release.

(281 characters)

**3.2 How did you decide that your app is ready for production?**

> It passed the 14-day closed test with 12+ testers and no crash reports. Every release passes our automated suite (unit, integration and browser end-to-end tests) and a smoke test on real phones, and we use it daily on 6 Android devices. Fixes from testing are in the production build.

(284 characters)

---

## Notes

- **Q3.1 and Q3.2** say the fixes "ship in the production release". The Alpha track still has
  1.0.286, so this is only true if the production release is a newer build (1.0.370 or later)
  with those fixes. If you would rather not say that, change the last sentence to "These are in
  our next release."
- **Q3.2** names the automated suite, `npm run release`'s gate and the Android release smoke.
  Remove any part you don't run before this release.
- After applying, Google usually answers within about 7 days. Keep running the daily swap script
  until then, so testers stay opted in.
