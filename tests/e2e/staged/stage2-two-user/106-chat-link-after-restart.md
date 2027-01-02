# A chat is linked again after one of the two restarts

covers: SPEC-19.4, SPEC-19.3

J-CHAT-07, BUG-46. Alice and Bob are linked directly. One of them closes and opens the app and goes straight to the
chat. Within seconds the two are linked again, without either writing anything. Once for the one who makes
the connection offers and once for the one who answers them: the second case failed every time.

Run with `npm run test:e2e -- 106-chat-link-after-restart.spec.ts --project=chromium`.
