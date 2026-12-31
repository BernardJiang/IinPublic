#!/usr/bin/env bash
#
# Release procedure — one command, stops at the first failure.
#
#   npm run release              # full release
#   npm run release -- --no-deploy   # tests + bump + builds + phones only (no push, no VPS, no tag)
#   npm run release -- --no-android  # skip both real-phone steps (prints a warning; owner's call)
#
# Owner 2026-12-16: a release needs BOTH test:all and the full Android sweep (test:android:full)
# to pass with no failure before anything is bumped or built. On a failure: fix it, commit, and
# run the whole procedure again from the start.
#
# Phones for the Android sweep (step 2): the connected phones of tests/matrix/devices.json, or
# NATIVE_APP_ANDROID_SERIALS; ANDROID_SWEEP_EXTRA_PHONES=<serial> (env or .env.local) lets another
# connected phone take part, which shortens the sweep. Phones for step 6:
# RELEASE_ANDROID_SERIALS=<s1>,<s2> (env or .env.local). Their IinPublic app data is cleared, and
# debug APKs of this code are installed.
#
# Steps:
#   1. preflight   clean tree, HEAD contains origin/dev, signing secrets, SDK tools, VPS reachable
#                  and on `dev` with no tracked edits
#   2. tests       npm run test:release — two halves at the same time, both must pass:
#                  test:all (type-check, lint, jest, both builds, every e2e phase), and
#                  test:android:full on the real phones (phone journeys + core parity on each phone),
#                  from a copy of this commit; it restores the current debug build on the phones
#   3. bump        npm version patch (syncs Android/desktop/iOS), commit "release: <v>"
#   4. build       build:production, then signed Android .aab (Play) + .apk (checked, not published:
#                  the website offers Play's own signed APK, `npm run release:website-apk`, OPEN-115)
#   5. verify      both artifacts signed with CN=IinPublic, versionName == <v>, 16 KB page aligned
#   6. phones      real-phone release smoke on two phones (debug APK of <v>): fresh install boots,
#                  a Talk commits, a Place round trip — must pass (owner 2026-11-16)
#   7. push        origin/dev fast-forwarded to HEAD, tag v<v>, current branch pushed
#   8. deploy      VPS: ff to origin/dev, stop service, npm ci, build:production, start
#   9. check       https://iinpublic.com/api/downloads reports <v>
#
# Artifacts land in dist/release/<v>/ (gitignored). The .aab is uploaded to Play Console by hand;
# then Play's signed universal APK goes to the website with `npm run release:website-apk`.
# Log of the run: dist/release/<v>/release.log (and test:all's own phase logs).
#
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DEPLOY=1
ANDROID=1
for arg in "$@"; do
  case "$arg" in
    --no-deploy) DEPLOY=0 ;;
    --no-android) ANDROID=0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

VPS_HOST="${RELEASE_VPS_HOST:-ovh}"
VPS_DIR="${RELEASE_VPS_DIR:-IinPublic}"
SITE_URL="${RELEASE_SITE_URL:-https://iinpublic.com}"
DEPLOY_BRANCH="${RELEASE_DEPLOY_BRANCH:-dev}"
SECRETS="${RELEASE_SECRETS_DIR:-$ROOT/secrets}"
if [ -z "${RELEASE_ANDROID_SERIALS:-}" ] && [ -f .env.local ]; then
  RELEASE_ANDROID_SERIALS="$(sed -n 's/^RELEASE_ANDROID_SERIALS=//p' .env.local | tail -1 | tr -d "\"' ")"
fi

step() { printf '\n\033[1m[release] ── %s ──\033[0m\n' "$*"; }
die()  { printf '\033[31m[release] FAILED: %s\033[0m\n' "$*" >&2; exit 1; }
START=$(date +%s)

# ─── 1. preflight ──────────────────────────────────────────────────────────────────────────
step "1/9 preflight"
[ -z "$(git status --porcelain --untracked-files=no)" ] || die "working tree has uncommitted changes"
BRANCH="$(git branch --show-current)"
[ -n "$BRANCH" ] || die "detached HEAD"
git fetch origin --quiet
git merge-base --is-ancestor "origin/$DEPLOY_BRANCH" HEAD \
  || die "HEAD does not contain origin/$DEPLOY_BRANCH — merge it first so the deploy is a fast-forward"

for f in android-release.keystore android-release.keystore.passphrase; do
  [ -s "$SECRETS/$f" ] || die "missing $SECRETS/$f"
done
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
APKSIGNER="$(ls -d "$SDK"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1)"
AAPT="$(ls -d "$SDK"/build-tools/*/aapt 2>/dev/null | sort -V | tail -1)"
[ -x "$APKSIGNER" ] || die "apksigner not found under $SDK/build-tools"
if [ "$ANDROID" = 1 ]; then
  # Checked now, not after the tests: two named phones, both on adb.
  IFS=',' read -r -a PHONES <<<"${RELEASE_ANDROID_SERIALS:-}"
  [ "${#PHONES[@]}" -ge 2 ] || die "name two phones for the real-phone step: RELEASE_ANDROID_SERIALS=<s1>,<s2> (env or .env.local), or pass --no-android"
  # The full sweep's own preflight (at least two connected phones) runs as a plan now, so a
  # missing phone stops the release before the tests start.
  node scripts/run-android-full-sweep.mjs --plan >/dev/null || die "Android sweep plan failed (scripts/run-android-full-sweep.mjs --plan)"
  ADB_READY="$(adb devices 2>/dev/null | awk 'NR>1 && $2=="device" {print $1}')"
  for phone in "${PHONES[@]:0:2}"; do
    grep -qx "$phone" <<<"$ADB_READY" || die "phone $phone is not connected over adb (adb devices), or pass --no-android"
  done
fi
command -v jarsigner >/dev/null || die "jarsigner not found (install a JDK)"

if [ "$DEPLOY" = 1 ]; then
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$VPS_HOST" true || die "cannot ssh $VPS_HOST"
  VPS_BRANCH="$(ssh "$VPS_HOST" "cd ~/$VPS_DIR && git branch --show-current")"
  [ "$VPS_BRANCH" = "$DEPLOY_BRANCH" ] || die "VPS is on '$VPS_BRANCH', expected '$DEPLOY_BRANCH'"
  VPS_DIRTY="$(ssh "$VPS_HOST" "cd ~/$VPS_DIR && git status --porcelain --untracked-files=no")"
  [ -z "$VPS_DIRTY" ] || die "VPS tree has tracked edits:\n$VPS_DIRTY"
fi
echo "[release] branch $BRANCH @ $(git rev-parse --short HEAD), version $(node -p 'require("./package.json").version')"

# ─── 2. all tests ──────────────────────────────────────────────────────────────────────────
if [ "$ANDROID" = 1 ]; then
  step "2/9 npm run test:release: web tests and real phones together (both must pass)"
  npm run test:release \
    || die "a test failed — nothing was bumped, built for release, pushed or deployed; fix it and rerun the whole release"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "the tests left tracked changes: $(git status --porcelain --untracked-files=no | head -5)"
else
  step "2/9 npm run test:all (must pass); real phones SKIPPED (--no-android) — this release was not checked on phones"
  npm run test:all || die "test:all failed — nothing was bumped, built for release, pushed or deployed; fix it and rerun the whole release"
fi

# ─── 3. version bump ───────────────────────────────────────────────────────────────────────
step "3/9 version bump"
npm version patch --no-git-tag-version >/dev/null
npm run --silent version:check
VERSION="$(node -p 'require("./package.json").version')"
OUT="$ROOT/dist/release/$VERSION"
git commit -aqm "release: $VERSION" || die "version commit failed"
echo "[release] version $VERSION"

# ─── 4. builds ─────────────────────────────────────────────────────────────────────────────
step "4/9 production web/server build"
npm run build:production

step "4/9 signed Android .aab + .apk"
export IINPUBLIC_ANDROID_KEYSTORE="$SECRETS/android-release.keystore"
export IINPUBLIC_ANDROID_KEYSTORE_PASSWORD="$(cat "$SECRETS/android-release.keystore.passphrase")"
export IINPUBLIC_ANDROID_KEY_ALIAS="iinpublic-release"
npm run android:bundle:release
(cd android && ./gradlew --quiet assembleRelease)
mkdir -p "$OUT"
cp android/app/build/outputs/bundle/release/app-release.aab "$OUT/IinPublic-$VERSION.aab"
cp android/app/build/outputs/apk/release/app-release.apk   "$OUT/IinPublic-$VERSION-android.apk"

# ─── 5. verify artifacts ───────────────────────────────────────────────────────────────────
step "5/9 verify signatures + version"
# Capture first: `cmd | grep -q` under pipefail fails on SIGPIPE when grep exits early.
AAB_SIG="$(jarsigner -verify -verbose -certs "$OUT/IinPublic-$VERSION.aab" 2>&1 || true)"
grep -q "jar verified" <<<"$AAB_SIG" || die ".aab signature not verified"
grep -q "CN=IinPublic" <<<"$AAB_SIG" || die ".aab not signed with the IinPublic release key"
APK_SIG="$("$APKSIGNER" verify --print-certs "$OUT/IinPublic-$VERSION-android.apk" 2>&1)" \
  || die ".apk signature not verified: $APK_SIG"
grep -q "CN=IinPublic" <<<"$APK_SIG" || die ".apk not signed with the IinPublic release key"
if [ -x "$AAPT" ]; then
  APK_VER="$("$AAPT" dump badging "$OUT/IinPublic-$VERSION-android.apk" | sed -n "s/.*versionName='\([^']*\)'.*/\1/p")"
  [ "$APK_VER" = "$VERSION" ] || die ".apk versionName '$APK_VER' != $VERSION"
fi
# Google Play rejects 64-bit native code without 16 KB page support (libnode, native-lib, libc++).
bash scripts/check-android-16kb.sh "$OUT/IinPublic-$VERSION.aab" "$OUT/IinPublic-$VERSION-android.apk" \
  || die "native libraries are not 16 KB page aligned (scripts/check-android-16kb.sh)"
bash scripts/check-android-outdated-calls.sh "$OUT/IinPublic-$VERSION.aab" "$OUT/IinPublic-$VERSION-android.apk" \
  || die "the app calls screen-edge functions that Google Play reports as outdated (scripts/check-android-outdated-calls.sh)"
(cd "$OUT" && shasum -a 256 IinPublic-* > SHA256SUMS)
ls -lh "$OUT"

# ─── 6. real phones ────────────────────────────────────────────────────────────────────────
# Phones carry DEBUG builds (the release key can't install -r over them, and only a debug build
# lets the harness attach to the WebView), so the smoke builds and installs the debug APK of this
# same commit. Phone-path already ran inside test:all, so only the real-phone specs run here.
if [ "$ANDROID" = 1 ]; then
  step "6/9 real-phone release smoke on ${PHONES[0]}, ${PHONES[1]}"
  NATIVE_APP_ANDROID_SERIALS="${PHONES[0]},${PHONES[1]}" node scripts/run-android-release-smoke.mjs --install --skip-phone-path \
    || die "real-phone release smoke failed — commit 'release: $VERSION' is local; nothing pushed or deployed"
else
  step "6/9 real phones SKIPPED (--no-android) — this release was not checked on a phone"
fi

if [ "$DEPLOY" = 0 ]; then
  step "done (--no-deploy): artifacts in $OUT; commit 'release: $VERSION' is local only"
  exit 0
fi

# ─── 7. push ───────────────────────────────────────────────────────────────────────────────
step "7/9 push"
git tag -a "v$VERSION" -m "release $VERSION"
git push origin "HEAD:$DEPLOY_BRANCH"
git push origin "HEAD:$BRANCH"
git push origin "v$VERSION"

# ─── 8. deploy ─────────────────────────────────────────────────────────────────────────────
step "8/9 deploy to $VPS_HOST"
# Each step on its own under `set -e` (no `| tail` hiding a failure — 2026-10-03 outage);
# the service is stopped before `npm ci` (ENOTEMPTY on node_modules while running).
ssh "$VPS_HOST" "bash -s" <<EOF
set -euo pipefail
cd ~/$VPS_DIR
git fetch origin --quiet
git merge --ff-only origin/$DEPLOY_BRANCH
v=\$(node -p 'require("./package.json").version')
[ "\$v" = "$VERSION" ] || { echo "VPS checked out \$v, expected $VERSION"; exit 1; }
sudo systemctl stop iinpublic
npm ci --no-audit --no-fund
npm run build:production
sudo systemctl start iinpublic
EOF

# ─── 9. live check ─────────────────────────────────────────────────────────────────────────
# Our own APK is not published (OPEN-115): a phone with it could not take a Play update, nor the
# reverse. The website gets Play's signed universal APK after the .aab upload (release:website-apk).
step "9/9 live check"
ok=0
for _ in $(seq 1 30); do
  body="$(ssh "$VPS_HOST" "curl -fsS $SITE_URL/api/downloads" 2>/dev/null || true)"
  if echo "$body" | grep -q "\"version\":\"$VERSION\""; then ok=1; break; fi
  sleep 4
done
[ "$ok" = 1 ] || die "$SITE_URL/api/downloads does not report $VERSION (last: ${body:-none})"
ssh "$VPS_HOST" "systemctl is-active iinpublic" >/dev/null || die "iinpublic service not active"

END=$(date +%s)
step "released $VERSION in $(( (END-START)/60 ))m$(( (END-START)%60 ))s"
echo "  live:  $SITE_URL  (/api/downloads reports $VERSION)"
echo "  Play:  upload $OUT/IinPublic-$VERSION.aab in Play Console (versionCode $(sed -n 's/.*versionCode \([0-9]*\).*/\1/p' android/app/build.gradle))"
echo "  APK:   own key (only the first release after 1.0.395): npm run release:website-apk -- --own-key $OUT/IinPublic-$VERSION-android.apk"
echo "         Play's key (from the release after it): turn off protection for the release at the upload,"
echo "         then App bundle explorer → $VERSION → Downloads → \"Signed, universal APK\" (saves as"
echo "         ~/Downloads/<versionCode>.apk), and npm run release:website-apk   (Play's APK, OPEN-115)"
