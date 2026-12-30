# Publish IinPublic at iinpublic.com

The production service is one long-running Node.js process. It serves the web
client, the Express API, Socket.IO, the Gun relay, health checks, and optional
native-app download links from one HTTPS origin.

## Release procedure (one command)

```bash
npm run release                 # full release
npm run release -- --no-deploy  # tests + bump + builds + phones only; nothing pushed or deployed
npm run release -- --no-android # skip both real-phone steps (warns; owner's call)
```

Name two phones first: `RELEASE_ANDROID_SERIALS=<s1>,<s2>` in the environment or `.env.local`
(their IinPublic app data is cleared). `ANDROID_SWEEP_EXTRA_PHONES=<serial>` there lets a connected phone
that is not in `tests/matrix/devices.json` take part in the sweep: five phones need 36 minutes, four about an hour.

`scripts/release.sh` stops at the first failure: preflight (clean tree, HEAD contains
`origin/dev`, signing secrets, both phones on adb, the Android sweep plan, VPS on `dev` with no tracked edits) →
`npm run test:release` (must pass): `test:all` here and `test:android:full` on the connected phones of
`tests/matrix/devices.json` at the same time, the phones from a copy of the commit in the temporary folder,
about 38 minutes with five phones → `npm version patch` + commit `release: <v>` → `build:production` → signed `.aab` and
`.apk` (verified `CN=IinPublic`, versionName = `<v>`) → real-phone release smoke on the two
phones with the debug APK of `<v>` (`docs/testing/journey-coverage.md`, "Release smoke") → push `HEAD:dev`, branch and tag `v<v>` →
VPS fast-forward, stop service, `npm ci`, `build:production`, start → `/api/downloads` reports
`<v>` and the service is active. Artifacts are in `dist/release/<v>/`. Upload the `.aab` to Play
Console by hand. The website APK is a separate publication using Play's signed universal APK
under [OPEN-115](../OWNER-TODO.md#open-115--website-apk).
`--no-deploy` still creates a local release commit and runs phone smoke by default.

**Both gates, no failures (owner 2026-12-16).** Nothing is bumped or built until test:all and the
full Android sweep both pass (they run together, and both to their end, so one run shows every failure). A failure, flaky or not, is fixed first (and committed); then the
whole procedure runs again from the start, both gates included.

## Local production check

```bash
npm ci
npm run build:production
PORT=8080 npm start
```

The server refuses to start without HTTPS. Generate the local certificate first
with `./scripts/gen-dev-cert.sh`, then open `https://localhost:8080` and check
`https://localhost:8080/health`.

The root `package.json` is the single release-version source. Use `npm version
patch` (or `minor`/`major`) to bump it; the npm version hook synchronizes the
desktop, Android, and iOS metadata. CI runs `npm run version:check` and rejects
version drift.

To test local installer downloads, first build the artifact, then stage it with
`npm run downloads:stage -- windows` (or `mac`, `linux`, `android`, `ios`). The
stager accepts only an artifact built for the current root version and copies it
to ignored `public/downloads/`. The server also ignores any older files left in
that directory. Supported extensions are `.dmg`, `.exe`, `.AppImage`, `.deb`,
`.apk`, and `.ipa`.

### Desktop auto-update manifest (added 2026-09-27, docs/TODO.md OPEN-33)

Electron's in-app auto-updater (`platforms/desktop/main.js`'s `autoUpdater`,
already wired: `autoDownload: true`, checks on launch and periodically) reads
`build.publish` in `platforms/desktop/package.json`, now `{ provider: "generic",
url: "https://www.iinpublic.com/downloads/" }` — it needs `latest.yml` (Windows),
`latest-mac.yml` (macOS), or `latest-linux.yml` (Linux) reachable at that same
URL, alongside the exact filename electron-builder itself produced (**not**
`downloads:stage`'s renamed `IinPublic-<version>-<platform>.<ext>` copy — the
auto-updater and the app's own `/downloads` page use two different, coexisting
filenames for the same release). After building a desktop installer, stage its
update manifest too:

```bash
npm run downloads:stage-autoupdate -- mac      # or windows, linux
```

This reads `platforms/desktop/dist/latest*.yml` directly (the real source of
truth for what electron-builder actually named things — never re-derives or
assumes a naming pattern) and copies it plus every file it references into
`public/downloads/`, failing loudly if a referenced file is missing rather than
silently shipping a broken auto-update path.

### Android release signing (added 2026-09-22)

`android/app/build.gradle`'s `release` build type only signs the APK when
`IINPUBLIC_ANDROID_KEYSTORE` is set in the environment — left unset,
`./gradlew assembleRelease` still builds, just unsigned (same as before this
config existed). The release keystore itself (`secrets/android-release.keystore`,
gitignored, 4096-bit RSA, ~30-year validity) and its passphrase
(`secrets/android-release.keystore.passphrase`) must be preserved indefinitely —
losing them means no future release can update an already-installed app; back
both up somewhere durable outside this machine (a password manager entry
holding the passphrase plus an encrypted copy of the keystore file is enough).

```bash
cd android
IINPUBLIC_ANDROID_KEYSTORE="$(pwd)/../secrets/android-release.keystore" \
IINPUBLIC_ANDROID_KEYSTORE_PASSWORD="$(cat ../secrets/android-release.keystore.passphrase)" \
IINPUBLIC_ANDROID_KEY_ALIAS="iinpublic-release" \
./gradlew assembleRelease
```
(or from the repo root: `npm run android:build:release`, with the same three
env vars set — it also runs `mobile:stage` first, same as `npm run
android:build` does for the debug APK.)

Output lands at `android/app/build/outputs/apk/release/app-release.apk`. The
stager's android auto-discovery only looks at the `debug` output dir, so stage
a release build with an explicit path:
`node scripts/stage-app-download.mjs android android/app/build/outputs/apk/release/app-release.apk`.
Verify signing before publishing:
`apksigner verify --print-certs <path-to-apk>` should show the `CN=IinPublic`
certificate, not a debug-keystore identity. `apksigner verify --min-sdk-version
21 --verbose` should additionally report `Verified using v1 scheme (JAR
signing): true` — AGP drops v1 signing above minSdk 24 by default
(`android/app/build.gradle`'s `enableV1Signing true`/`enableV2Signing true`
override this; without it some vendor installers reject the APK with "The
installation package does not contain any certificates" even though it
verifies fine with `adb install`/Google Play — found 2026-09-26).

### Protocol-manifest forward keys

These keys authenticate decentralized protocol-policy transitions between releases; they are
separate from Android/desktop package signing and do not attest the exact binary running on a
remote peer.

The one-time production bootstrap is complete: committed `M2` is signed by the historical key
already pinned by installed clients, changes no behavior, and commits dedicated `K3`. Encrypted
`K3` and `K4` vaults plus their separate mode-600 passphrase files currently exist under
`secrets/` and must be backed up to offline/cold storage before relying on them operationally.
Never copy a private vault or passphrase into source, build assets, CI logs, or a release package.

Read-only checks require no secret:

```bash
npm run protocol:manifest -- status
npm run protocol:manifest:verify
```

Every production build runs the second check automatically. To create `M3`, retrieve `K3` and its
passphrase from cold storage, generate `K4` ahead of time if it does not already exist, then append
the reviewed transition:

```bash
npm run protocol:manifest -- append \
  --expected-sequence 3 \
  --signing-key secrets/protocol-release-k3.key.json \
  --signing-passphrase-file secrets/protocol-release-k3.passphrase \
  --next-key secrets/protocol-release-k4.key.json \
  --effective-at 2027-01-01T00:00:00.000Z
```

Policy-changing options include `--capacity`, `--protocol-epoch`, `--minimum-engine`,
`--minimum-room-protocol`, comma-separated capability lists, and retirement fields. Omit them for
a pure key rotation. The tool derives the next sequence and previous hash from the fully verified
committed chain, refuses the wrong signer/next-key sequence, signs offline, verifies the entire
result before replacing the public history, and never prints private material. Generate the next
vault with:

```bash
npm run protocol:manifest -- generate \
  --sequence 5 \
  --out secrets/protocol-release-k5.key.json \
  --passphrase-out secrets/protocol-release-k5.passphrase
```

Keep at least the current signing vault and already-generated successor vault in separate durable
offline backups. The recovery key remains a distinct emergency authorization path and must not be
used as the ordinary next-release key.

### Google Play submission (Android App Bundle)

Upload the signed `.aab` (Android App Bundle) to Play Console. **Next upload:** the new store page waits there as a draft
and goes along; [the steps](STORE_LISTING_2026-12-30.md#sending-it-with-the-next-release-on-google-play). Keep the locally signed APK
for verification only. Publish the Play-signed universal APK on the website under OPEN-115.

```bash
cd android
IINPUBLIC_ANDROID_KEYSTORE="$(pwd)/../secrets/android-release.keystore" \
IINPUBLIC_ANDROID_KEYSTORE_PASSWORD="$(cat ../secrets/android-release.keystore.passphrase)" \
IINPUBLIC_ANDROID_KEY_ALIAS="iinpublic-release" \
./gradlew bundleRelease
```
(or `npm run android:bundle:release` from the repo root, same env vars, runs
`mobile:stage` first.)

Output lands at `android/app/build/outputs/bundle/release/app-release.aab`.
Verify it's signed with the real release key (not unsigned/debug) before
uploading: `jarsigner -verify -verbose -certs app-release.aab` should print
`jar verified` and show the `CN=IinPublic` certificate — `apksigner` does not
operate on `.aab` files directly, only on the APKs Play/`bundletool` later
generate from one. The "PKIX path building failed... unable to find valid
certification path" warning `jarsigner` also prints is expected and harmless:
an Android app-signing key is self-signed by design and is never meant to
chain to a public CA root; Android's own package-manager verification (and
Play's) doesn't use PKIX/browser-style trust chains at all.

On first upload, enroll in **Play App Signing** (Play Console's default and
recommended path since 2021): upload this `.aab` signed with the key above as
the "upload key," and Google re-signs the distributed APKs with its own
managed app-signing key. Keep `secrets/android-release.keystore` regardless —
it remains the upload key for every future release and is what
`apksigner`/`jarsigner` verify against locally; losing it means Play Console's
key-reset process, not a full republish, so it's still worth the same
indefinite backup treatment as any other release key (see above).

A Play Store listing additionally requires, outside this repo: a privacy
policy URL, the Data Safety form (what data the app collects/shares — see
`docs/guides/PLAY_STORE_SUBMISSION.md` for a first-draft answer set grounded
in this app's actual code), the content rating questionnaire, and
permission-usage justifications for sensitive runtime permissions (camera,
location, nearby devices) in the Console's app content section.

### Android distribution channel strategy

Both the legacy 1.0.286 website sideload `.apk` and the
Play Store's `.aab`-derived install share one fixed `applicationId
"com.iinpublic.app"` (`android/app/build.gradle`) — there is no flavor split
between them. Once Play App Signing is enrolled (mandatory for all new apps
since 2021, see above), the two are signed with **different** certificates:
the website's copy with `secrets/android-release.keystore` directly, the Play
copy re-signed by Google's own managed key. Same `applicationId` + different
certificate is exactly the case Android refuses to let coexist — a device
with one already installed will reject installing the other
(`INSTALL_FAILED_UPDATE_INCOMPATIBLE`) until the first is uninstalled, and
because this is a local-first app, uninstalling loses that device's identity/
keys/contacts unless explicitly moved first (see below).

This has no bearing on networking: peer discovery, matching, and chat all run
over the same relay hub and Gun.js protocol regardless of which channel a
device installed from — a sideloaded user and a Play Store user find and
talk to each other exactly like any other two devices. The channel only
affects how one phone installs the app, never who it can reach afterward.

**Superseded procedure (2026-11-24).** The release command previously published the locally
signed APK directly to the website. The next release follows OPEN-115 below.

**Decision (owner, 2026-11-25, OPEN-115): the website offers Play's own signed APK.** Google
signs a universal APK from each uploaded bundle with the Play app signing key, so the website
copy and the Play copy carry one certificate and update each other. `npm run release` still
builds and checks our own `.apk` but no longer publishes it. After the `.aab` upload: Play
Console → App bundle explorer → the version → Downloads → "Signed, universal APK" (saves as
`~/Downloads/<versionCode>.apk`), then `npm run release:website-apk` (`--dry-run` checks only;
pass a path for another file). The Play app signing certificate's SHA-256 is public and fixed, so
it is in the script (`75:18:82:C3:…:F3:C0`, copy in `secrets/certificates/deployment_cert.der`;
`PLAY_APP_SIGNING_CERT_SHA256` overrides it). The script refuses an APK signed with any other
certificate, of another package or version, or not 16 KB aligned, then
publishes it and checks `/api/downloads` offers it. Phones that installed the website APK signed
with our keystore (1.0.286, 2026-11-24) cannot update to it: they move once by plan B below.
Fetching the APK with the Play Developer API (`generatedapks`) would need a service account; not
set up. Plans A and B remain the alternatives.

**Update 2026-12-25 (BUG-8).** From 1.0.380 to the release planned for 2026-12-27 the website offered our own-key file, because Play's
Automatic protection made Google's file refuse to run outside Play. Protection can be turned off for each release, at
the upload ([owner steps](../OWNER-TODO.md#open-115--website-apk)), so from the Play release after that one on this section
applies again. The release of 2026-12-27 itself goes up with `npm run release:website-apk -- --own-key`. Its users then move once with
Settings → Save a backup file; the notice in the app tells them. Beside each file the script puts
`<name>.signer`, the certificate the app compares with its own. A backup made by a newer version does not open in an older one:
send Play the same version or a newer one before asking anyone to move.

**Backup plan A — separate `applicationId` for the sideload build**, if
true side-by-side coexistence on one device is ever wanted (e.g.
`com.iinpublic.app.direct`, the common "direct download" vs. "store" variant
pattern). They'd become two fully independent apps with no install
conflict — but also two separate local identities with nothing shared
between them unless a user manually links devices; not a free upgrade path,
just a coexistence one.

**Backup plan B — a documented device-linking migration path** for anyone
who already sideloaded and wants to move to the Play Store copy: open
Linked Devices in the sideloaded app (`linked-devices-dialog.ts` /
`WebIdentityLinkService` / `WebDeviceHandoffService` — the existing QR-code
device-linking feature) → link a new device → install the Play Store
version → confirm the link → only then uninstall the sideload install.
Nothing in the app currently tells a user this is the right sequence —
worth a short in-app or FAQ note once Play is actually live and this
scenario can occur for real.

Desktop installers built on this Mac are ad-hoc signed on macOS (see
`platforms/desktop/afterPack.js`'s doc comment — this is the project's normal,
accepted state, not a gap to fix) and unsigned on Windows/Linux — no paid
code-signing certificate is set up for those yet, so first-run OS warnings
(Gatekeeper "unidentified developer", SmartScreen) are expected.

After building, push new-version artifacts straight to `~/IinPublic/public/downloads/`
on the VPS (`scp`, matching the `IinPublic-<version>-<platform>.<ext>` naming
`stage-app-download.mjs` produces) and regenerate that directory's manifest
remotely — no rebuild/restart of the running service is needed for a
downloads-only update:
```bash
ssh ovh "cd ~/IinPublic && node -e \"require('./scripts/lib/sha256sums').generateManifestForDir('public/downloads', 'SHA256SUMS')\""
```

## Container check

```bash
docker build -t iinpublic .
docker run --init --rm -p 8080:8080 \
  -v "$PWD/certs:/app/certs:ro" iinpublic
```

The image contains both `dist/web` and `dist/server`; its health check calls
`/health`.

## Render deployment

`render.yaml` describes a first public deployment from the `dev` branch. Link
the GitHub repository as a Render Blueprint. Render builds the Dockerfile,
keeps WebSocket traffic on the same service, and provisions HTTPS.

The Blueprint starts on Render's free instance for a no-cost cutover test.
Before inviting normal users, change `plan` to `starter` or another always-on
instance type so the relay does not sleep.

Set installer URLs in the Render environment when signed release assets are
hosted outside the container:

- `IINPUBLIC_DOWNLOAD_MAC_URL`
- `IINPUBLIC_DOWNLOAD_WINDOWS_URL`
- `IINPUBLIC_DOWNLOAD_LINUX_URL`
- `IINPUBLIC_DOWNLOAD_ANDROID_URL`
- `IINPUBLIC_DOWNLOAD_IOS_URL`

URLs may contain a `{version}` placeholder, for example
`https://downloads.iinpublic.com/{version}/IinPublic-Windows.exe`.
Only `https://` hosted download URLs are accepted.

Do not publish unsigned desktop installers, debug APKs, or unsigned iOS builds
as end-user releases.

## Domain cutover

The current `www` record points to `ghs.googlehosted.com`. After Render reports
the service healthy and provides its `*.onrender.com` hostname:

1. Add `www.iinpublic.com` as the service's custom domain in Render.
2. In Squarespace Domains DNS, replace the existing `www` CNAME with the exact
   Render hostname.
3. Remove conflicting `AAAA` records, if any.
4. Verify the custom domain in Render and wait for its TLS certificate.
5. Confirm `/health`, `/`, `/gun`, Socket.IO, and `/api/downloads` over HTTPS.

Keep the old DNS value recorded until the final health check succeeds so the
change can be rolled back quickly.
