# Phone-path journeys

User journeys run through **phone-like embedded nodes** instead of straight against the hub, so
the route a real Android phone takes is tested on every run without a phone:

```
browser (stands in for the WebView) → embedded node (scripts/e2e-phone-node.mjs) → hub
```

Each phone node runs `dist/server/node-app/embedded-node.js` — the program the Android app boots —
in the production relay mode (`explicit-http`), at the release room capacity, with a fresh data
dir, and with mDNS LAN discovery off (so the phones meet only through the hub, and real phones on the
Wi-Fi cannot leak data in; `PHONE_NODE_LAN_DISCOVERY=1` turns it on), and with `globalThis.crypto` hidden (`scripts/e2e-phone-runtime.cjs`) because Node 18 on the
phone has no global WebCrypto. There are two phone nodes ("phoneA", "phoneB") so that "the other
user" really is on another device and can only learn things through the hub.

```bash
npm run test:e2e:phone-path            # builds dist/, then runs these specs in 3 shards side by side
npm run test:e2e:phone-path:slow-hub   # same, with 400 ms added to every hub API call
PHONE_PATH_SHARDS=1 npm run test:e2e:phone-path        # one at a time
node scripts/run-phone-path.mjs --no-build tests/e2e/phone-path/02-*.spec.ts   # some specs, dist/ as built
```

`scripts/run-phone-path.mjs` deals the spec files to shards by their measured time
(`scripts/phone-path-shards.mjs`, the same split `test:all` uses), gives each shard its own hub and
two phone nodes 20 ports apart, and prints every test's duration at the end. One at a time the
suite took 52.8 min (2026-11-29). The global setup (`artifact-guard.ts`) refuses to run when
`dist/` was built from other sources than those on disk (`PHONE_PATH_ALLOW_STALE_BUILD=1` skips it).

Several specs start extra phone nodes of their own (`startPhoneNode`, `PHONE_PATH_SPEC_PORTS`,
18185–18199): one whose hub is down, one restarted on the same data dir (`specDataDir`, a fixed
folder under `$TMPDIR/iinpublic-e2e-phone`), one killed outright (`kill()`, SIGKILL, phone-path/26).
`startPhoneNode(port, hub, dir, root)` runs another checkout's build: phone-path/25 with
`PHONE_PATH_LEGACY_ROOT=<checkout of v1.0.286, npm run build:embedded done>` puts Bob on the real
released app instead of the protocol stand-in.

One person, one phone: since OPEN-91 P5 a node is the device's one Gun and core, signed in as one
owner, so `openUser` never puts two people on the same node. The first person opened on
"phoneA"/"phoneB" gets that node; anyone opened while it is taken gets a phone node of their own
(40 ports from 18300 + 2 × the shard's port offset), stopped by `closeUsers`. `user.nodeUrl` is the node a phone user runs on.

Debugging: `PHONE_PATH_CONSOLE=1` prints browser errors and failing requests,
`PHONE_PATH_CONSOLE=all` every console line, `PHONE_PATH_TRACE_API=1` every room API response,
`PHONE_PATH_SERVER_LOGS=1` the hub's and phone nodes' logs. Each room move prints a `[timing]` line.

See `docs/testing/journey-coverage.md` for which use cases these cover and the rules for adding
journeys (assert on the other user's side; one journey per bug found on a device).
