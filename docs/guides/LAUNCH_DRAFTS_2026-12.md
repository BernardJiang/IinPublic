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

**Do not paste this draft (2026-12-23).** The [HN guidelines](https://news.ycombinator.com/newsguidelines.html)
do not allow generated text or automated posting. Use it as a list of facts and write the post in your own words.
Planned for January 2027.

"Show HN" is a post type on Hacker News (news.ycombinator.com) for showing something you built.
Rules that matter: people must be able to try it without signing up (true here), the author posts
it, and the author answers comments, especially in the first 2–3 hours. Best time: a weekday
morning, US Eastern time (about 6–9 am Pacific). Don't ask friends to upvote; HN penalizes it.

**Title** (≤ 80 characters):

> Show HN: IinPublic – build your digital you. Say it once, never repeat yourself

(Owner's wording: "IinPublic: build your digital you. say once, never repeat yourself." HN wants the
"Show HN: " prefix; with it the title is 79 characters, under the 80 limit.)

**URL:** https://iinpublic.com

**Text** (first comment, from the owner):

> Hi HN. I built IinPublic: ask once, answer once, never repeat yourself. Build your digital you.
>
> Most of what we say to new people is the same thing again and again: where we stand on a topic,
> what we like, what we're looking for. IinPublic lets you say each of those things once. Your
> answers become your public image, and a personal chatbot repeats them for you, so you can talk
> with hundreds of people on hundreds of topics at once, without typing the same answer twice.
>
> How it works: anyone can write a "Talk", a question or a short question flow in plain language.
> You answer the Talks you care about, once. When the same Talk reaches you again, from anyone,
> your chatbot replies with the answer you already gave (never one you didn't give). When your
> answers fit someone else's, you both see it and can talk one to one. Meeting people is the
> result; building your own public image is the point.
>
> All of it stays with you:
>
> - Your data stays on your phone. Answers, contacts and chats live in a local Gun.js graph; the
>   app is local-first and the network only syncs it.
> - Only you hold all of your connections. Your contacts are a list on your device, not rows in
>   our database. There is no account, email or password: your identity is a key pair on the phone.
> - P2P and decentralized: chats go phone to phone over WebRTC. The server only introduces and
>   relays; it never sees Talk plaintext, and an end-to-end test checks the wire for that. On
>   Android each phone runs a small Node.js node, so phones can also reach each other over Wi-Fi
>   Direct and Bluetooth without the internet.
> - The chatbot is not an LLM. A Talk is a small program written in natural language (a question
>   graph whose answers mark "match" or "ignore", no loops, exact matching), and the chatbot replays
>   your own choices through it.
> - Location is blurred to the centre of a grid square (3 km wide unless you pick another size) before anyone else sees it.
>
> It's early: while there are fewer than ~500 users, everyone sees everyone worldwide.
>
> Web: https://iinpublic.com · Android: Google Play (12 countries) or the APK on the site ·
> Code (MIT): https://github.com/BernardJiang/IinPublic
>
> I'd love feedback on the idea of a "say it once" public image, and on the local-first/P2P design.
> Happy to answer anything.

Framing (owner 2026-12-20): the focus is building your own public image, not meeting people (same
thing seen from the other side). Lead with: say it once and never repeat; the chatbot repeats for
you, a more efficient way to communicate; all data stays on your phone; only you hold all your
connections; talk with hundreds of people on hundreds of topics at once (owner: never "1000"). Each keyword sits next to its mechanism,
because HN readers dislike buzzword stacking.

Check before posting: every claim above against the release (worldwide visibility, MIT licence,
Play countries, Wi-Fi Direct/Bluetooth on current builds), and that the repo README explains how
to run it, since HN readers will open the code.

## Pending: slogan line in the store listing (owner 2026-12-19)

When the listing now in review is approved, edit the full description so it opens:

> Ask once, Answer once, Never repeat yourself.
> Introvert? Let your digital you talk for you.
> Shy? Let your digital you talk for you.
> Talk at light speed: with hundreds of people, on hundreds of topics, at once.

(Second slogan: owner 2026-12-23. On one line: "Introvert? Shy? Let your digital you talk for you.")
Chinese: 内向？害羞？让数字化的你替你开口。光速交谈：同时和数百人聊数百个话题。

then save and send for review again (owner clicks Publish). The "FOR ADULTS" section stays unless
the owner changes the 18+ target audience (Teen content rating is the owner's choice and stays).

## Website

`src/web/index.html`: meta description and Open Graph tags now carry both phrases (link previews
and search results). Goes live with the next deploy.

## Chinese store listing (drafts, 2026-12-19)

Play has only en-US today, so Taiwan, Hong Kong, Singapore and Malaysia see English. Plan: add
zh-CN (Simplified: Singapore, Malaysia) and zh-TW (Traditional: Taiwan; Play falls back to it for
zh-HK unless zh-HK is added). Wording follows the app's own zh strings: 话题 (Talk), 附近, 地点,
联系人, 问一次，答一次，再也不用重复。(walkthroughWelcomeTagline), 塑造数字化的你。

### zh-CN

Short (≤ 80): 问一次，答一次，再也不用重复。用你自己的规则认识人。

Full:

> 问一次，答一次，再也不用重复。
> 塑造数字化的你。
>
> 厌倦了每认识一个新朋友都要重复同样的寒暄？在 IinPublic，一个问题你只需回答一次，你的答案会一直替你工作：帮你找到和你想法相近的人。不用刷照片，也不用一遍遍回答“你是做什么的？”
>
> 以想法相识，而不是看资料
> • 话题：用日常语言问任何问题，从“咖啡还是茶？”到“你会为爱搬去国外吗？”回答你喜欢的话题，或者自己写一个。
> • 你的聊天机器人记得你：同一个话题再次来到你面前时，它会重复你给过的答案，绝不替你编造。
> • 匹配成功：当你的答案与别人的相契合，你们会在联系人中找到彼此，然后一对一、手机对手机地真正聊起来。
> • 附近：在列表和地图上看到离你最近的人。
> • 地点：为活动、场所或校园创建一个地点，看看谁在那里。
>
> 趁早加入
> IinPublic 刚刚起步。在成员超过几百人之前，全世界的人都能互相看到。现在加入，你认识的是整个社区，而不只是你家附近的人。
>
> 隐私优先
> • 无需账号、邮箱、手机号或密码。你的身份就是手机上的一把密钥。
> • 你的答案、联系人和聊天都保存在你的设备上，在手机之间直接传递。
> • 没有人能看到你的确切位置。只有在你愿意时，才会把位置一次性发给匹配的人。
> • 不做数据分析，不出售数据。
> • 开源（MIT）：github.com/BernardJiang/IinPublic
>
> 仅限成人
> IinPublic 面向 18 岁及以上的用户。与约会相关的话题只会发给已验证为成年人的成员。你可以在对方的资料页屏蔽任何人；如需帮助，随时在应用内联系 TechSupport。

What's new (1.0.381):

> 问一次，答一次，再也不用重复。
> 欢迎来到 IinPublic：以想法认识人，而不是看外表。
> • 你的问题和答案会一直替你工作，帮你找到想法相近的人。
> • 匹配后，一对一、手机对手机地聊天。
> • 无需账号、邮箱或密码。你的数据留在你的手机上。
> • 趁早加入：最早的几百位成员，无论身在何处，都能互相看到。

### zh-TW

Short: 問一次，答一次，再也不用重複。用你自己的規則認識人。

Full:

> 問一次，答一次，再也不用重複。
> 塑造數位化的你。
>
> 厭倦了每認識一個新朋友都要重複同樣的寒暄？在 IinPublic，一個問題你只需回答一次，你的答案會一直替你工作：幫你找到和你想法相近的人。不用滑照片，也不用一遍遍回答「你是做什麼的？」
>
> 以想法相識，而不是看資料
> • 話題：用日常語言問任何問題，從「咖啡還是茶？」到「你會為愛搬到國外嗎？」回答你喜歡的話題，或者自己寫一個。
> • 你的聊天機器人記得你：同一個話題再次來到你面前時，它會重複你給過的答案，絕不替你編造。
> • 配對成功：當你的答案與別人的相契合，你們會在聯絡人中找到彼此，然後一對一、手機對手機地真正聊起來。
> • 附近：在清單和地圖上看到離你最近的人。
> • 地點：為活動、場所或校園建立一個地點，看看誰在那裡。
>
> 趁早加入
> IinPublic 剛剛起步。在成員超過幾百人之前，全世界的人都能互相看到。現在加入，你認識的是整個社群，而不只是你家附近的人。
>
> 隱私優先
> • 不需要帳號、電子郵件、手機號碼或密碼。你的身分就是手機上的一把金鑰。
> • 你的答案、聯絡人和聊天都儲存在你的裝置上，在手機之間直接傳遞。
> • 沒有人能看到你的確切位置。只有在你願意時，才會把位置一次性傳給配對的人。
> • 不做資料分析，不出售資料。
> • 開放原始碼（MIT）：github.com/BernardJiang/IinPublic
>
> 僅限成人
> IinPublic 適用於 18 歲以上的使用者。與約會相關的話題只會傳給已驗證為成年人的成員。你可以在對方的個人頁面封鎖任何人；如需協助，隨時在應用程式內聯絡 TechSupport。

What's new (1.0.381):

> 問一次，答一次，再也不用重複。
> 歡迎來到 IinPublic：以想法認識人，而不是看外表。
> • 你的問題和答案會一直替你工作，幫你找到想法相近的人。
> • 配對後，一對一、手機對手機地聊天。
> • 不需要帳號、電子郵件或密碼。你的資料留在你的手機上。
> • 趁早加入：最早的幾百位成員，無論身在何處，都能互相看到。

## Play release notes for the 2026-12-23 release (draft; Play allows 500 characters each)

```
<en-US>
Ask once. Answer once. Never repeat yourself — even while your phone is in your pocket.

• Your chatbot keeps answering after interruptions and restarts
• Questions that need you are announced as soon as notifications are on
• Many Talks? All of them stay, and all of them show up
• Shared files carry on after a lost connection

Please update to keep receiving messages from TechSupport.
</en-US>
<zh-CN>
问一次，答一次，再也不用重复。手机放在口袋里也一样。

• 中断或重启后，你的聊天机器人会继续回答
• 打开通知后，需要你回答的问题会马上提醒你
• 话题再多，也都会保留，都能看到
• 连接中断后，分享的文件会继续传送

请更新，以便继续收到 TechSupport 的消息。
</zh-CN>
```

## Play release notes for 1.0.490 (sent 2026-12-27)

```
<en-US>
Ask once. Answer once. Never repeat yourself.
Introvert? Shy? Let your digital you talk for you.

• Fresh colors by day and by night: your Talks in violet, theirs in yellow
• Simpler screens: tap a number to see what is behind it
• No network? Write anyway. Your message goes out once you are back
• Talks and files get through even on a shaky connection
• Yours to keep: save everything in a backup file locked with your password
</en-US>
<zh-CN>
问一次，答一次，再也不用重复。
内向？害羞？让数字化的你替你开口。

• 全新配色，白天夜晚都好看：你的话题是紫色，别人的是黄色
• 页面更简洁：点一下数字，就能看到背后的内容
• 没有网络也能写：恢复连接后，消息会自动发出
• 网络不稳定时，话题和文件也能送达
• 数据归你所有：可存为备份文件，用你的密码锁好
</zh-CN>
```
