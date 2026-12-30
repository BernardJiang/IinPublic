# IinPublic

**Ask once. Answer once. Never repeat yourself.**

*Introvert? Shy? Let your digital you talk for you. Talk at light speed: with hundreds of people, on hundreds of topics, at once.*

IinPublic is a local-first, peer-to-peer app for the things you keep telling new people: what you
think, what you like, what you are looking for. You say each of them once, and your own chatbot
repeats your answers for you.

- **Web:** <https://iinpublic.com> (no account, email or password)
- **Android:** [Google Play](https://play.google.com/store/apps/details?id=com.iinpublic.app)
  (12 countries) or the APK on the website
- **License:** [MIT](./LICENSE)

The project is young. Expect rough edges, and few people online.

## How it works

- **A Talk is a small program in plain language.** It is a question, a tag list, a survey or a
  branching set of questions. Some answers are marked "match", others "ignore". There are no loops,
  and matching is exact.
- **You answer a Talk once.** When the same Talk reaches you again, from anyone, your chatbot sends
  the answer you already gave. It is not a language model, and it never makes an answer up.
- **When your answers fit someone else's, you both see it** and can chat one to one.

## Where your data goes

- **On your device:** answers, contacts and chats, in a local [Gun](https://gun.eco) graph. Your
  identity is a key pair, also kept there.
- **Between devices:** Talks and chats go over WebRTC. On Android, phones can also reach each other
  on the same Wi-Fi, or over Wi-Fi Direct and Bluetooth without the internet.
- **On the server:** it introduces devices and relays data for them. When a direct connection fails, an
  encrypted message waits there for the other person. Public profile cards are readable by anyone. An end-to-end test
  ([spec 09](./tests/e2e/talks-matching/09-talk-content-not-on-hub-wire.spec.ts)) checks that no
  readable Talk text reaches it.
- **TechSupport:** chats with the built-in TechSupport contact are encrypted the same way; the server keeps no readable copy.
- **Location:** other people see an approximate area (about 400 m or larger), not your position.

The rules are in [data sharing and privacy](./docs/design/data-sharing-privacy-rules.md).

## Architecture

The same TypeScript core runs in a Web Worker in the browser and in an embedded Node.js process on
Android. The user interface is a thin client of that core.

| Folder | What is in it |
|---|---|
| `src/shared/` | Types, the match engine, location and reputation rules |
| `src/core/` | The device core: storage, delivery, answering, chatbot, matching, Nearby |
| `src/node-app/`, `src/peer-host/` | The embedded Android node and its peer connections |
| `src/web/` | The web client: plain TypeScript, no framework |
| `src/server/` | The Express, Socket.IO and Gun server that introduces and relays |
| `android/` | The Kotlin app: WebView, foreground service, Wi-Fi Direct, Bluetooth |
| `tests/e2e/` | Playwright tests for the web, phone-like nodes and real phones |

More: [browser and Android compared](./docs/architecture/android-vs-web.md),
[device core](./docs/design/device-core-architecture.md),
[device graph](./docs/design/device-graph.md),
[Nearby and Places](./docs/design/nearby-and-place-chatrooms.md).

## Run it locally

You need Node.js 18 or newer (production runs on 24) and npm.

```bash
git clone https://github.com/BernardJiang/IinPublic.git
cd IinPublic
npm install
./scripts/gen-dev-cert.sh   # self-signed HTTPS certificate for this computer
npm run dev
```

Then open <https://localhost:3001> and accept the certificate warning. Use a second browser profile
to be a second person.

`npm run dev` starts with an empty local database each time, and first stops whatever is using ports
3001 and 8080. The server's health check is at <https://localhost:8080/health>.

## Test

```bash
npm run test:type   # type check
npm run lint
npm test            # Jest unit and integration tests
npm run test:e2e    # builds the server, then runs Playwright (slow)
```

Install the browsers once with `npx playwright install`. What is covered where:
[journey coverage](./docs/testing/journey-coverage.md).

## Documentation

- [Docs home](./docs/README.md)
- [How to run](./docs/guides/HOW_TO_RUN.md)
- [Technical specification](./docs/specs/iinpublic-technical-specifications.md)
- [Contributing](./docs/dev/contributing.md)
- [Current work](./docs/TODO.md) and [completed work](./docs/completed.md)

Feedback and bug reports are welcome in
[GitHub issues](https://github.com/BernardJiang/IinPublic/issues).
