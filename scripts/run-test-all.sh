#!/usr/bin/env bash
#
# Unified `test:all` runner — single merged Playwright report, minimal overhead. Independent
# phases use disjoint port bands and run in concurrent waves by default; set
# CONCURRENT_WAVES=0 on a constrained machine to serialize each wave.
#
# Background (measured on one box): the suite is ~83% idle — it waits on Gun sync and
# timeouts, it does not compute — so running phases concurrently on disjoint port bands
# (E2E_PORT_OFFSET) can in principle approach the machine's real limit instead of running
# light=454s and mass=338s back to back. But "in principle" turned out to be machine-specific:
# on a real 14-core Mac mini, full concurrency caused flaky failures (Gun sync timeouts in
# mass/stage5, a single-page settings-render assertion in light, even the unrelated phase-0
# jest run) that all disappeared the moment waves ran sequentially. Detected core count alone
# doesn't predict whether a given machine can sustain this many concurrent Chromium + Node +
# WebRTC processes — so this defaults to sequential and treats concurrency as an explicit,
# per-machine opt-in (see CONCURRENT_WAVES below) rather than a default to guess at.
#
# What it does:
#   - PARALLEL PREFIX : type-check, lint, jest and both builds run at once.
#   - BUILD ONCE      : server (tsc) + web (webpack dev mode) built one time up front.
#   - STATIC WEB      : each phase serves the prebuilt dev bundle in dist/web-dev (E2E_STATIC_WEB=1,
#                       E2E_STATIC_WEB_ROOT), no webpack reboot.
#   - WAVES           : phases in a wave run on offsets 0/100/200/300 (own port band, own fresh
#                       Playwright-managed servers) — together if CONCURRENT_WAVES=1, one at a
#                       time otherwise. Waves are sequenced so the timing-sensitive heavy-staged
#                       shard (it holds a 30s-budget chatbot spec) always runs alone.
#
# Tunables (env): PW_WORKERS(light,6) MASS_WORKERS(2) STAGE5_WORKERS(3) PW_MESH_WORKERS(4)
#                 PW_HEAVY_WORKERS(4) — auto-scaled to the detected core count when unset
#                 (they only ever scale down, never above their tuned baseline — see
#                 scale_down_only() below). CONCURRENT_WAVES(1/0, default 1) forces whether
#                 phases within wave 1 / wave 2 run together or one-at-a-time. If you hit
#                 memory pressure or flakiness with CONCURRENT_WAVES=1, drop back to 0 before
#                 lowering worker counts. Per-phase wall times are printed at the end.
#
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/scripts/lib/terminate-process-tree.sh"
source "$ROOT/scripts/lib/phone-path-port-plan.sh"
set -a; [ -f .env.local ] && . ./.env.local; set +a

# Defaults below (6/4/3/4/2) were tuned for correctness on the current staged E2E suite.
# The broad "light" shard contains many stateful staged specs and is not safe at HIGH worker
# counts: at 8+ workers it can fail on shared-room headcounts, contact replication, and
# timing-sensitive direct-P2P waits even when the same specs pass in isolation. It runs at 6
# workers by default (the same tuned default as test:e2e:parallel); explicit env vars
# (PW_WORKERS, MASS_WORKERS, etc.) always win.
#
detect_cores() {
  if command -v sysctl >/dev/null 2>&1 && sysctl -n hw.ncpu >/dev/null 2>&1; then
    sysctl -n hw.ncpu
  elif command -v nproc >/dev/null 2>&1; then
    nproc
  else
    echo 8
  fi
}
CORES="$(detect_cores)"
# scale <value-tuned-for-10-cores> -> ceil(value * CORES / 10), floor 1. Identity at 10 cores.
scale() {
  local v=$(( ($1 * CORES + 9) / 10 ))
  [ "$v" -lt 1 ] && v=1
  echo "$v"
}
# scale_down_only: like scale(), but never exceeds the tuned baseline. Use for phases whose
# per-worker cost is already heavy and roughly fixed (mass/stage5 each launch up to ~12 of
# their own Chromium processes inside ONE worker's test) — more cores let the *machine* do
# more, but they don't make any single one of those heavy tests cheaper, and running MORE of
# them concurrently just stacks additional simultaneous WebRTC/mesh-formation load instead of
# adding real throughput. So these phases only ever scale down (weaker box) never up.
scale_down_only() {
  local scaled; scaled="$(scale "$1")"
  if [ "$scaled" -lt "$1" ]; then echo "$scaled"; else echo "$1"; fi
}

# Light shard default: 6 workers. Each worker has isolated servers, but each staged spec can
# launch multiple browser processes and saturate WebRTC/Gun event loops independently of core
# count. Two 14-core Mac-mini runs at 12 workers produced different load-only failures (including
# the same route specs twice); every failed spec passed at one worker. Six is the established
# correctness ceiling and remains overrideable for an explicitly soaked host.
# OPEN-121 (2026-11-26, 14-core Mac mini): 8 workers passed clean (light 16.1 → 13.6 min, the
# same test-minutes, stage5 beside it green); 10 failed one cross-user deal wait. With the 6-min
# talk matrix in its own lane, 8 already ends light under the stage5 → heavy lane, so 8 it is on
# 14+ cores and 6 (scaled down) elsewhere.
if [ "$CORES" -ge 14 ]; then LIGHT_DEFAULT=8; else LIGHT_DEFAULT="$(scale_down_only 6)"; fi
LIGHT_WORKERS="${PW_WORKERS:-$LIGHT_DEFAULT}"
# mass at 2 workers (bumped from 1, 2026-08-18): split 5 specs across 2 workers — worker 1
# gets 01+02 (the two long ~9min specs share wall clock), worker 2 gets 03+04+05. On a
# 14-core M4 with 6GB per-worker heap this is headroom, not contention. Rollback per-run
# with MASS_WORKERS=1 if mesh-signaling 400 loops or lost exchanges reappear.
MASS_WORKERS="${MASS_WORKERS:-2}"
STAGE5_WORKERS="${STAGE5_WORKERS:-$(scale_down_only 3)}"
# mesh-batch: back to its tuned baseline of 4 workers. Measured evidence from two full runs
# at 1 worker: the phase took ~13 min instead of ~3 and failed the SAME specs it fails at 4
# workers (04-local-contacts, 09-ipfs-auto-share are real bugs, not parallelism flakes) —
# single-worker bought no reliability, only wall-clock.
MESH_WORKERS="${PW_MESH_WORKERS:-$(scale_down_only 4)}"
# heavy-staged at 2 workers (2026-07-17): its four specs sum to ~135s of tests but took
# ~242s wall at 1 worker. Each worker gets its OWN server/port pair, so the specs never
# share room state; the old "flakes under any concurrency" observation was machine-level
# CPU contention whose main drivers (mDNS-blocked WebRTC timeouts, unstable-click helper
# stalls) are fixed.
#
# Bumped 2->4 (2026-08-17): stage4-four-user/ grew from 1 real spec (03-capacity-eviction) to
# 4 (dealmaker, taxi, handyman added 08-10/08-11) — heavy-staged's file count roughly doubled
# (4 specs -> 8, including the 3 explicit extras below) while this stayed pinned at the
# original 2-workers-for-4-specs tuning. heavy-staged runs with the whole machine to itself
# already (no other phase concurrent), and each of its specs is a 4-browser test, not mass's
# 8-12-per-worker, so there's real headroom on a 14-core box. Rollback per-run with
# PW_HEAVY_WORKERS=1 or =2 if the chatbot spec's 30s budget or the stage4 headcounts start
# flaking again.
HEAVY_WORKERS="${PW_HEAVY_WORKERS:-$(scale_down_only 4)}"

# Base offset for every port band owned by this test:all invocation. Keep the relative phase
# bands below (0/100/200/...) stable and set this per clone/machine in .env.local when another
# checkout is already using the default ports. Example: TEST_ALL_PORT_OFFSET=1000 moves web
# ports from 3001+ to 4001+ and Gun ports from 8080+ to 9080+.
TEST_ALL_PORT_OFFSET="${TEST_ALL_PORT_OFFSET:-0}"
if ! [[ "$TEST_ALL_PORT_OFFSET" =~ ^[0-9]+$ ]]; then
  echo "[test:all] ABORT: TEST_ALL_PORT_OFFSET must be a non-negative integer (got '$TEST_ALL_PORT_OFFSET')."
  exit 1
fi
TEST_ALL_PORT_OFFSET=$((10#$TEST_ALL_PORT_OFFSET))
PHONE_PATH_BASE_OFFSET="${TEST_ALL_PHONE_PATH_PORT_OFFSET:-$TEST_ALL_PORT_OFFSET}"
PHONE_PATH_SHARD_COUNT="${PHONE_PATH_SHARDS:-3}"
if [ "${TEST_ALL_PHONE_PATH:-1}" != "0" ]; then
  if ! phone_path_validate_plan "$PHONE_PATH_BASE_OFFSET" "$PHONE_PATH_SHARD_COUNT"; then
    echo "[test:all] ABORT: invalid phone-path offset or shard count (offset=$PHONE_PATH_BASE_OFFSET shards=$PHONE_PATH_SHARD_COUNT)."
    exit 1
  fi
  PHONE_PATH_BASE_OFFSET=$((10#$PHONE_PATH_BASE_OFFSET))
  PHONE_PATH_SHARD_COUNT=$((10#$PHONE_PATH_SHARD_COUNT))
fi

# Waves run their phases CONCURRENTLY by default (each phase on its own port band with its
# own servers): sequential phases measured 36+ minutes wall clock on a 14-core machine while
# CPU sat under 10% — the suite is dominated by sync-waits, not compute. The earlier
# sequential-only default came from a flaky full-concurrency experiment, but that experiment
# ran with much higher per-phase worker counts (light=20, mesh=6, heavy=3) AND phase-0
# jest/builds in parallel with e2e; today's tuned counts (light≤6 + stage5 3 in
# wave 1; mesh 4 + two single-worker phases in wave 2; heavy alone in wave 3) are a far
# lighter simultaneous load. If Gun-sync flakes reappear on a weaker machine, set
# CONCURRENT_WAVES=0 to restore strictly sequential phases before touching worker counts.
if [ -z "${CONCURRENT_WAVES:-}" ]; then
  CONCURRENT_WAVES=1
fi

export E2E_BLOB=1
export E2E_STATIC_WEB=1
export E2E_STATIC_WEB_ROOT=dist/web-dev
export E2E_GUN_MEMORY_ONLY=1
# No test window on the screen: keys typed on this computer went into them and restarted two pages in
# the middle of a test (2026-12-29). PW_HEADLESS=0 shows them again.
export PW_HEADLESS="${PW_HEADLESS:-1}"
export DISABLE_HMR=true
export PLAYWRIGHT_HTML_OPEN=never

# Cross-browser phase (WebKit/Safari + Firefox @smoke, playwright.config.ts
# E2E_CROSS_BROWSER). Default AUTO (green on host since 2026-07-20): runs when both
# browser binaries are installed, silently skips otherwise (fresh CI runner without
# `npx playwright install webkit firefox` must not fail test:all). E2E_CROSS_BROWSER=1/0
# forces. Captured here and force-disabled for every OTHER phase — if the flag leaked
# into e.g. the light phase, its projectless invocation would re-run the smoke set on
# webkit/firefox inside the 12-worker wave.
if [ -n "${E2E_CROSS_BROWSER:-}" ]; then
  CROSS_BROWSER_PHASE="$E2E_CROSS_BROWSER"
elif node -e "const pw=require('playwright-core'),fs=require('fs');process.exit(fs.existsSync(pw.webkit.executablePath())&&fs.existsSync(pw.firefox.executablePath())?0:1)" 2>/dev/null; then
  CROSS_BROWSER_PHASE=1
else
  CROSS_BROWSER_PHASE=0
  echo "[test:all] cross-browser phase skipped: webkit/firefox not installed (npx playwright install webkit firefox)"
fi
export E2E_CROSS_BROWSER=0

# ─────────────────────────────────────────────────────────────────────────────
# Run identity. Every playwright invocation this script spawns writes its blob under
# blob-report/$E2E_RUN_ID/ (see playwright.config.ts), and ONLY that directory is merged at
# the end. A hung playwright process from a previous run writes its blob when it finally
# exits — outside this run's namespace, so it can never contaminate this run's merge.
# ─────────────────────────────────────────────────────────────────────────────
E2E_RUN_ID="run-$(date +%Y%m%d-%H%M%S)-$$"
export E2E_RUN_ID
RUN_BLOB_DIR="blob-report/$E2E_RUN_ID"

# ─────────────────────────────────────────────────────────────────────────────
# Concurrency guard. Two test:all invocations running at once clobber each other's
# blob-merged/ and playwright-report/ and fight for the same ports — observed to produce phases
# that fail with "port already used" or a merged report built from another run's blobs.
# ─────────────────────────────────────────────────────────────────────────────
LOCK_DIR="$ROOT/.test-all.lock"
acquire_lock() {
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" >"$LOCK_DIR/pid"
    return 0
  fi
  local other; other="$(cat "$LOCK_DIR/pid" 2>/dev/null || echo '')"
  if [ -n "$other" ] && kill -0 "$other" 2>/dev/null; then
    echo "[test:all] ABORT: another test:all is already running (pid $other)."
    echo "[test:all]   Concurrent invocations destroy each other's reports and servers."
    echo "[test:all]   Wait for it to finish, or stop it with: kill $other"
    exit 1
  fi
  echo "[test:all] removing stale lock ($LOCK_DIR, pid ${other:-?} no longer running)"
  rm -rf "$LOCK_DIR"
  mkdir "$LOCK_DIR" 2>/dev/null && echo "$$" >"$LOCK_DIR/pid"
}
acquire_lock
release_lock() { rm -rf "$LOCK_DIR"; }
trap 'release_lock' EXIT

# ─────────────────────────────────────────────────────────────────────────────
# Port preflight. Playwright refuses to start a webServer whose port is taken
# (reuseExistingServer=false, deliberately — a reused dev server has the wrong env vars).
# A leftover dev server (npm run dev / dev:multi) or a previous run's stray servers make
# entire phases fail with 0 tests. Fail fast here, naming the offenders, instead of letting
# 7 phases each discover it the slow way.
# ─────────────────────────────────────────────────────────────────────────────
preflight_ports() {
  command -v lsof >/dev/null 2>&1 || return 0
  local band0=$LIGHT_WORKERS
  [ "$MESH_WORKERS"  -gt "$band0" ] && band0=$MESH_WORKERS
  [ "$HEAVY_WORKERS" -gt "$band0" ] && band0=$HEAVY_WORKERS
  local ports=() spec relative_off off n i p
  local bands=( "0:$band0" "100:$MASS_WORKERS" "200:$STAGE5_WORKERS" "300:1" "400:$HEAVY_WORKERS" )
  [ "$CROSS_BROWSER_PHASE" = "1" ] && bands+=( "500:1" )
  for spec in "${bands[@]}"; do
    relative_off="${spec%%:*}"; n="${spec##*:}"
    off=$((TEST_ALL_PORT_OFFSET + relative_off))
    for (( i=0; i<n; i++ )); do
      if (( 8080 + off + i > 65535 )); then
        echo "[test:all] ABORT: TEST_ALL_PORT_OFFSET=$TEST_ALL_PORT_OFFSET produces a port above 65535."
        exit 1
      fi
      ports+=( $((8080+off+i)) $((3001+off+i)) )
    done
  done
  if [ "${TEST_ALL_PHONE_PATH:-1}" != "0" ]; then
    while IFS= read -r p; do ports+=( "$p" ); done < <(phone_path_list_ports "$PHONE_PATH_BASE_OFFSET" "$PHONE_PATH_SHARD_COUNT")
  fi
  local listeners busy=""
  listeners="$(lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null || true)"
  for p in "${ports[@]}"; do
    if printf '%s\n' "$listeners" | grep -q ":$p (LISTEN)"; then busy="$busy $p"; fi
  done
  [ -z "$busy" ] && return 0
  echo "[test:all] ABORT: E2E ports already in use:$busy"
  printf '%s\n' "$listeners" | while IFS= read -r line; do
    for p in $busy; do
      case "$line" in *":$p (LISTEN)"*) echo "  $line";; esac
    done
  done | sort -u
  echo "[test:all]   Likely a running dev server (npm run dev / dev:multi) or leftovers from a"
  echo "[test:all]   previous/hung test run. Stop them and re-run, e.g.:"
  echo "[test:all]     kill \$(lsof -tnP -iTCP:8080 -sTCP:LISTEN)"
  exit 1
}
preflight_ports
# test:release asks this first, before it starts the phones, which would go on for half an hour.
[ "${TEST_ALL_PREFLIGHT_ONLY:-0}" = "1" ] && exit 0

mkdir -p "$ROOT/test-logs"
LOG_DIR="$(mktemp -d "$ROOT/test-logs/$E2E_RUN_ID.XXXXXX")" || exit 1
echo "[test:all] run id: $E2E_RUN_ID"
echo "[test:all] phase logs: $LOG_DIR"
echo "[test:all] base port offset: $TEST_ALL_PORT_OFFSET"
echo "[test:all] phone-path base port offset: $PHONE_PATH_BASE_OFFSET"
echo "[test:all] detected cores: $CORES (defaults scale from a 10-core tuning baseline; concurrent waves=$CONCURRENT_WAVES)"
echo "[test:all] workers: light=$LIGHT_WORKERS mass=$MASS_WORKERS stage5=$STAGE5_WORKERS mesh=$MESH_WORKERS heavy=$HEAVY_WORKERS"
# Preserve earlier reports and blobs. This run merges only its own namespaced blobs.
ARCHIVE_DIR="$LOG_DIR/previous-reports"
node "$ROOT/scripts/archive-test-all-reports.js" "$ROOT" "$ARCHIVE_DIR" || exit 1
mkdir -p blob-merged "$RUN_BLOB_DIR"
start=$(date +%s)

WAVE_PIDS=()
PHASE_ORDER=()
cleanup() {
  local pid parent_pid
  # A finished job's PID can be recycled. Only terminate roots still parented by this runner.
  for pid in "${HB_PID:-}" "${WAVE_PIDS[@]:-}" "${PP_PID:-}" "${P_TYPE:-}" "${P_LINT:-}" "${P_JEST:-}" "${P_BSRV:-}" "${P_BWEB:-}"; do
    [ -n "$pid" ] || continue
    parent_pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d '[:space:]')
    [ "$parent_pid" = "$$" ] && terminate_process_tree "$pid"
  done
  wait 2>/dev/null
}
on_interrupt() {
  cleanup
  local zips; zips=$(ls "$RUN_BLOB_DIR"/*/*.zip 2>/dev/null | wc -l | tr -d ' ')
  if [ "${zips:-0}" -gt 0 ]; then
    echo "[test:all] interrupted — $zips completed-phase blob(s) kept at $RUN_BLOB_DIR"
    echo "[test:all]   merge them manually with:"
    echo "[test:all]   cp $RUN_BLOB_DIR/*/*.zip blob-merged/ && node_modules/.bin/playwright merge-reports --reporter html blob-merged"
  fi
  exit 130
}
trap 'on_interrupt' INT TERM

# Launch one phase in the background on its own port band. Records time + rc to $LOG_DIR.
#   start_phase <name> <relative_port_offset> <env-and-command...>
# Run one phase in the foreground on its own port band. Records time + rc to $LOG_DIR.
#   run_phase <name> <relative_port_offset> <env-and-command...>
run_phase() {
  local name="$1" offset=$((TEST_ALL_PORT_OFFSET + $2)); shift 2
  local s; s=$(date +%s)
  echo "$s" >"$LOG_DIR/$name.start"
  E2E_PORT_OFFSET="$offset" "$@" >"$LOG_DIR/$name.log" 2>&1
  local rc=$?
  echo "$rc" >"$LOG_DIR/$name.rc"
  echo "$(( $(date +%s) - s ))" >"$LOG_DIR/$name.time"
}

# Launch one phase in the background.
#   start_phase <name> <relative_port_offset> <env-and-command...>
start_phase() {
  PHASE_ORDER+=("$1")
  echo "[test:all]   ▶ $1 (offset $((TEST_ALL_PORT_OFFSET + $2)))"
  ( run_phase "$@" ) &
  WAVE_PIDS+=($!)
}

# Launch phases one after another in ONE background lane (a short phase fills the time a
# longer phase in the same wave leaves idle). Each argument is a phase name whose command is
# the function lane_<name>.
#   start_lane <name> [<name>...]
start_lane() {
  local name
  for name in "$@"; do PHASE_ORDER+=("$name"); done
  echo "[test:all]   ▶ lane: $*"
  ( for name in "$@"; do "lane_$name"; done ) &
  WAVE_PIDS+=($!)
}

HB_PID=""
wait_wave() {
  local label="$1" i pid
  echo "[test:all] wave '$label' running (${#WAVE_PIDS[@]} phases)…"
  # Heartbeat: phases write only to their log files, so without this the terminal is silent
  # for many minutes and a long serial phase looks hung. Every 60s print, per still-running
  # phase, its elapsed time and the most recent log line (the config adds a 'list' reporter
  # next to the blob reporter under E2E_BLOB so logs carry per-test progress lines).
  (
    while sleep 60; do
      for name in "${PHASE_ORDER[@]}"; do
        [ -f "$LOG_DIR/$name.rc" ] && continue
        if [ ! -f "$LOG_DIR/$name.start" ]; then
          echo "[test:all]     … $name (queued)"
          continue
        fi
        ps=$(cat "$LOG_DIR/$name.start")
        last="$(tail -c 4000 "$LOG_DIR/$name.log" 2>/dev/null | grep -E '\S' | tail -1 | tr -d '\r' | cut -c1-110)"
        echo "[test:all]     … $name ($(( $(date +%s) - ps ))s): ${last:-starting servers}"
      done
    done
  ) &
  HB_PID=$!
  for i in "${!WAVE_PIDS[@]}"; do
    pid="${WAVE_PIDS[$i]}"
    wait "$pid"
    unset "WAVE_PIDS[$i]"
  done
  kill "$HB_PID" 2>/dev/null; wait "$HB_PID" 2>/dev/null; HB_PID=""
  for name in "${PHASE_ORDER[@]}"; do
    local d rc b
    d=$(cat "$LOG_DIR/$name.time" 2>/dev/null || echo '?')
    rc=$(cat "$LOG_DIR/$name.rc" 2>/dev/null || echo '?')
    printf '[test:all]   ◀ %-20s %4ss  rc=%s\n' "$name" "$d" "$rc"
  done
  WAVE_PIDS=(); PHASE_ORDER=()
}

# Call between start_phase invocations within a wave: waits for the just-started phase
# immediately when CONCURRENT_WAVES=0 (so phases in that wave run one at a time instead of
# together), otherwise a no-op (phase stays queued for the wave's normal concurrent wait_wave).
maybe_wait() {
  [ "$CONCURRENT_WAVES" = "1" ] || wait_wave "$1"
}

# ─────────────────────────────────────────────────────────────────────────────
# Phase 0: static checks + builds, in parallel. Only the two BUILDS gate the e2e
# waves — type-check, lint and jest have no data dependency on the e2e phases, so
# by default they keep running in the background and are collected before the
# summary (speed win: the old code held every wave hostage to the slowest of
# jest/tsc even though the builds had long finished). Jest is capped at 50% of
# cores while overlapped so it can't starve the wave-1 browsers.
# TEST_ALL_PREFIX_OVERLAP=0 restores the old strictly-gated phase 0.
# ─────────────────────────────────────────────────────────────────────────────
PREFIX_OVERLAP="${TEST_ALL_PREFIX_OVERLAP:-1}"
echo "[test:all] phase 0: builds gate e2e; type/lint/jest overlap=$PREFIX_OVERLAP"
p0_start=$(date +%s)
# The phone-path production bundle is compiled later using this server build. Bind both
# to the same source snapshot and reject a changed checkout before writing their stamp.
IINPUBLIC_BUILD_SOURCE_HASH=$(node scripts/source-fingerprint.cjs --hash) || exit 1
export IINPUBLIC_BUILD_SOURCE_HASH
printf '%s\n' "$IINPUBLIC_BUILD_SOURCE_HASH" >"$LOG_DIR/build-source-hash"
JEST_WORKERS_ARG=""
[ "$PREFIX_OVERLAP" = "1" ] && JEST_WORKERS_ARG="--maxWorkers=50%"
npm run test:type    >"$LOG_DIR/type.log" 2>&1 & P_TYPE=$!
npm run lint         >"$LOG_DIR/lint.log" 2>&1 & P_LINT=$!
(npm run test:techsupport-key && npm run test:qualification-evidence && npx jest --forceExit $JEST_WORKERS_ARG) >"$LOG_DIR/jest.log" 2>&1 & P_JEST=$!
npm run build:server >"$LOG_DIR/build-server.log" 2>&1 & P_BSRV=$!
# The development bundle goes to dist/web-dev (E2E_STATIC_WEB_ROOT), so the phone-path phase can
# build the production bundle into dist/web while the other phases run (phone-path, below).
DISABLE_HMR=true npx webpack --mode development --config webpack.config.js --output-path dist/web-dev \
                     >"$LOG_DIR/build-web.log" 2>&1 & P_BWEB=$!
wait "$P_BSRV"; RC_BSRV=$?; P_BSRV=""
wait "$P_BWEB"; RC_BWEB=$?; P_BWEB=""
if [ "$RC_BSRV" -ne 0 ] || [ "$RC_BWEB" -ne 0 ]; then
  echo "[test:all] BUILD FAILED — cannot run E2E"
  cleanup
  echo "--- build-server.log ---"; cat "$LOG_DIR/build-server.log"
  echo "--- build-web.log ---";    cat "$LOG_DIR/build-web.log"; exit 1
fi
if [ "$(node scripts/source-fingerprint.cjs --hash)" != "$IINPUBLIC_BUILD_SOURCE_HASH" ]; then
  echo "[test:all] build inputs changed during phase 0; rebuild before running E2E"
  cleanup
  exit 1
fi
if [ "$PREFIX_OVERLAP" != "1" ]; then
  wait "$P_TYPE"; RC_TYPE=$?; P_TYPE=""
  wait "$P_LINT"; RC_LINT=$?; P_LINT=""
  wait "$P_JEST"; RC_JEST=$?; P_JEST=""
fi
p0_dur=$(( $(date +%s) - p0_start ))
if [ "$PREFIX_OVERLAP" = "1" ]; then
  echo "[test:all] phase 0 builds done in ${p0_dur}s (type/lint/jest still running in background)"
else
  echo "[test:all] phase 0 done in ${p0_dur}s (type=$RC_TYPE lint=$RC_LINT jest=$RC_JEST)"
fi

# ─────────────────────────────────────────────────────────────────────────────
# Phone-path journeys (tests/e2e/phone-path, docs/testing/journey-coverage.md) — the Android
# route without a phone: browser → phone-like embedded node (relay mode, no WebCrypto, release
# capacity) → hub. One worker per shard; port bands begin at 18180 plus the test-all base offset,
# or TEST_ALL_PHONE_PATH_PORT_OFFSET when explicitly supplied. TEST_ALL_PHONE_PATH=0 skips it.
#
# It runs beside wave 3 (TEST_ALL_PHONE_PATH_OVERLAP=1, default since 2026-11-15): run last
# and alone it added ~21 min to a ~57 min run while the machine was mostly idle. It needs the
# production bundle the phone ships, built here into dist/web (+ SRI, build id, checksums; the
# server was built in phase 0); the other phases serve the development bundle from dist/web-dev
# and never load a page from their hub, which serves dist/web. TEST_ALL_PHONE_PATH_OVERLAP=0
# runs it after wave 3, alone, as before.
# ─────────────────────────────────────────────────────────────────────────────
RC_PP=0
PP_PID=""
run_phone_path() {
  local s; s=$(date +%s)
  echo "$s" >"$LOG_DIR/phone-path.start"
  (
    set -e
    npx webpack --mode production --config webpack.config.js
    node scripts/add-sri.js
    node scripts/stamp-build-id.js
    node scripts/generate-web-checksums.js
    cp dist/web/build-id.json "$LOG_DIR/phone-path-build-id.json"
    # PHONE_PATH_SHARDS shards (default 3; 5 were tried 2026-11-30 to finish beside mass's 354 s:
    # the phone path got slower, 525 → 613 s, and mass's hub stopped answering — too much load), each with its own hub and two phone nodes 20 ports
    # apart from TEST_ALL_PHONE_PATH_PORT_OFFSET (default 0; another checkout running its phone path
    # on 18180+ blocked two shards on 2026-11-29 — move this run with e.g. 100).
    # apart (the suite uses 18180..18199). Its files ran one at a time for ~18 min alone;
    # Playwright shards whole files here (fullyParallel: false), so specs keep their order.
    # Playwright's --shard splits by test count (9/2/7 min here), so files are dealt to shards
    # by their measured seconds instead, longest first (scripts/phone-path-shards.mjs).
    local n="$PHONE_PATH_SHARD_COUNT" i pids=() rc=0 files offset
    for (( i=1; i<=n; i++ )); do
      files="$(node scripts/phone-path-shards.mjs "$i" "$n")"
      [ -z "$files" ] && continue
      offset=$(phone_path_shard_offset "$PHONE_PATH_BASE_OFFSET" "$i")
      # shellcheck disable=SC2086
      env -u E2E_BLOB -u E2E_STATIC_WEB_ROOT E2E_PHONE_PATH_PORT_OFFSET="$offset" PHONE_PATH_SHARD="$i" \
        npx playwright test --config tests/e2e/phone-path/playwright.config.ts $files \
        >"$LOG_DIR/phone-path-$i.log" 2>&1 &
      pids+=($!)
    done
    for i in "${!pids[@]}"; do wait "${pids[$i]}" || rc=1; done
    for (( i=1; i<=n; i++ )); do
      [ -f "$LOG_DIR/phone-path-$i.log" ] && { echo "--- shard $i/$n ---"; cat "$LOG_DIR/phone-path-$i.log"; }
    done
    exit "$rc"
  ) >"$LOG_DIR/phone-path.log" 2>&1
  local rc=$?
  echo "$rc" >"$LOG_DIR/phone-path.rc"
  echo "$(( $(date +%s) - s ))" >"$LOG_DIR/phone-path.time"
}
PHONE_PATH_OVERLAP="${TEST_ALL_PHONE_PATH_OVERLAP:-1}"

# ─────────────────────────────────────────────────────────────────────────────
# Wave 1: light, and beside it a stage5 lane and a matrix-then-heavy-staged lane (own port offsets).
# light is the long pole (~20 min); stage5 (~12) + heavy-staged (~6) fit in its shadow, where
# heavy-staged used to hold wave 2 open alone for ~4 min (2026-11-16).
# ─────────────────────────────────────────────────────────────────────────────
SEQUENTIAL_TAIL="${TEST_ALL_SEQUENTIAL_TAIL:-0}"
lane_stage5() {
  run_phase stage5 200 \
    env E2E_SKIP_FIND_SIMILAR=1 E2E_SKIP_ALL_MESH=1 PW_WORKERS="$STAGE5_WORKERS" \
      npx playwright test tests/e2e/staged/stage5-multi-user
}
# OPEN-121: the three-user talk matrix is one ~6-minute test. In light it began ~6 min in (files
# run in name order) and finished alone ~2.5 min after everything else. Here it starts with
# wave 1 on mass's port band (offset 100; mass runs only in wave 3).
lane_matrix() {
  run_phase matrix 100 \
    env E2E_SKIP_FIND_SIMILAR=1 E2E_SKIP_ALL_MESH=1 PW_WORKERS=1 npx playwright test \
      tests/e2e/staged/stage3-three-user/00-three-user-talk-matrix.spec.ts
}
lane_heavy-staged() {
  run_phase heavy-staged 400 \
    env E2E_SKIP_FIND_SIMILAR=1 E2E_SKIP_ALL_MESH=1 PW_WORKERS="$HEAVY_WORKERS" npx playwright test \
      tests/e2e/staged/stage4-four-user \
      tests/e2e/staged/stage2-two-user/01-login-two-users-headcount.spec.ts \
      tests/e2e/staged/stage3-three-user/02-multi-user-headcount.spec.ts \
      tests/e2e/staged/stage3-three-user/09-four-types-chatbot.spec.ts
}
start_phase light 0 \
  env E2E_SKIP_HEAVY=1 PW_WORKERS="$LIGHT_WORKERS" npx playwright test
maybe_wait 1
# heavy-staged follows the talk matrix (one ~6-min test, 1 worker), not stage5: behind stage5 that
# lane ran 697 s, longer than light; behind the matrix it ends with light (2026-11-30).
start_lane stage5
S5_LANE_PID=$!
if [ "$SEQUENTIAL_TAIL" != "1" ]; then
  start_lane matrix heavy-staged
else
  start_lane matrix
fi
MATRIX_LANE_PID=$!
# EARLY_TAIL (default since 2026-12-14; TEST_ALL_EARLY_TAIL=0 restores waves 1 → 2 → 3): the
# phone path starts the moment stage5 ends, and wave 2 the moment stage5 and the matrix → heavy
# lane are both done, all in light's shadow; only mass still waits for light. Light (12.6 min)
# followed by the phone path (11.6 min) had set a 25.7-min run. Stage5 never overlaps the phone
# path (the 2026-11-15 failures beside wave 1 were stage5's); mesh-batch moves off light's band.
EARLY_TAIL="${TEST_ALL_EARLY_TAIL:-1}"
[ "$SEQUENTIAL_TAIL" = "1" ] && EARLY_TAIL=0
[ "$CONCURRENT_WAVES" = "1" ] || EARLY_TAIL=0
MESH_BATCH_OFFSET=0
if [ "$EARLY_TAIL" = "1" ]; then
  MESH_BATCH_OFFSET=700
  if [ "${TEST_ALL_PHONE_PATH:-1}" != "0" ] && [ "$PHONE_PATH_OVERLAP" = "1" ]; then
    echo "[test:all]   ▶ phone-path (after stage5, $PHONE_PATH_SHARD_COUNT shards starting at port $((18180 + 10#$PHONE_PATH_BASE_OFFSET)))"
    ( while kill -0 "$S5_LANE_PID" 2>/dev/null; do sleep 2; done; run_phone_path ) &
    PP_PID=$!
  fi
  # Lanes write their rc files as they finish; a lane that died without one ends the wait too.
  while kill -0 "$S5_LANE_PID" 2>/dev/null || kill -0 "$MATRIX_LANE_PID" 2>/dev/null; do sleep 2; done
  echo "[test:all] stage5 and the matrix lane are done: wave 2 starts beside light"
else
  wait_wave 1
  RC_LIGHT=$(cat "$LOG_DIR/light.rc"); RC_S5=$(cat "$LOG_DIR/stage5.rc"); RC_MATRIX=$(cat "$LOG_DIR/matrix.rc")
fi

# ─────────────────────────────────────────────────────────────────────────────
# Wave 2: mesh phases + find-similar + isolated + heavy-staged (all concurrent at offset
# 0/100/200/300/400 when CONCURRENT_WAVES=1). Mesh-batch at offset 0 dominates ~6 min, so
# the others piggyback. Set TEST_ALL_SEQUENTIAL_TAIL=1 to restore the original sequential
# tail behavior on machines that can't handle this capacity.
# ─────────────────────────────────────────────────────────────────────────────
# isolated and heavy-staged tail is now folded into wave 2 by default (2026-08-18) —
# mesh-batch at offset 0 dominates ~6 min, so isolated at offset 100 and heavy-staged at
# 400 piggyback for 'free'. The original SEQUENTIAL_TAIL=1 was set after a mixed-saturation
# timeout regression, but on an M4 the extra capacity absorbed it without issue. Rollback
# per-run with TEST_ALL_SEQUENTIAL_TAIL=1 if you see Gun-sync flakes or port conflicts.
# heavy-staged moved to wave 1, behind stage5 (2026-11-16).
start_phase mesh-batch "$MESH_BATCH_OFFSET" \
  env PW_WORKERS="$MESH_WORKERS" npx playwright test \
    tests/e2e/talks-matching/01-mesh-ping-overlay.spec.ts \
    tests/e2e/talks-matching/03-mesh-response-match.spec.ts \
    tests/e2e/talks-matching/04-local-contacts.spec.ts \
    tests/e2e/talks-matching/05-mailbox-offline-response.spec.ts \
    tests/e2e/talks-matching/06-sender-suppression.spec.ts \
    tests/e2e/talks-matching/07-change-of-mind.spec.ts \
    tests/e2e/talks-matching/08-retraction.spec.ts \
    tests/e2e/talks-matching/09-exchange-suppression.spec.ts \
    tests/e2e/talks-matching/09-ipfs-auto-share.spec.ts
maybe_wait 2
start_phase mesh-isolated 200 \
  bash -c '
    set -e
    base="tests/e2e/talks-matching"
    PW_WORKERS=1 npx playwright test "$base/06-mesh-ping-with-hub-api-down.spec.ts"
    PW_WORKERS=1 npx playwright test "$base/07-mesh-ping-after-hub-stop.spec.ts"
    PW_WORKERS=1 npx playwright test "$base/02-mesh-broadcast-announce.spec.ts" --grep "find-similar broadcast"
    PW_WORKERS=1 npx playwright test "$base/02-mesh-broadcast-announce.spec.ts" --grep "ipfs attachment"
  '
maybe_wait 2
start_phase find-similar 300 \
  env PW_WORKERS=1 npx playwright test tests/e2e/staged/stage5-multi-user/find-similar-people.spec.ts
if [ "$CROSS_BROWSER_PHASE" = "1" ]; then
  maybe_wait 2
  # Offset 500 used to land here (TEST_ALL_PORT_OFFSET=1500 + 500 = 2000 -> gun port 10080).
  # 10080 is on the WHATWG Fetch spec's blocked-ports list (fetch.spec.whatwg.org/#block-bad-port,
  # implemented verbatim in Node's bundled undici, node_modules/undici/lib/web/fetch/constants.js).
  # Every test's own `fetch()` health check (helpers/clear-database.ts's waitForGunApiReady)
  # threw "TypeError: fetch failed" -> "Error: bad port" on every single attempt, deterministically,
  # regardless of load — found by isolating this phase alone and reproducing an identical failure
  # with zero concurrent load, then confirming directly: `node -e "fetch('http://127.0.0.1:10080/')"`
  # rejects with "bad port" even though Playwright's OWN webServer readiness probe (a raw
  # net/http check, not fetch()) sees the server as healthy immediately — which is exactly why
  # only the *test's* health check ever failed. 90s x 2 retries x 6 tests ate ~18 of the ~15
  # extra minutes behind a "16 -> 31 minute" regression. 550 avoids every port on that list for
  # both TEST_ALL_PORT_OFFSET=0 (8630/3551) and =1500 (10130/5051) -- see ports.ts's
  # assertNotFetchForbiddenPort, now called from playwright.config.ts's webServer construction,
  # which fails fast and loud instead of a silent 90s-per-test mystery if this ever recurs.
  start_phase cross-browser 550 \
    env E2E_CROSS_BROWSER=1 PW_WORKERS=1 npx playwright test tests/e2e/platform-smoke \
      --project=webkit --project=firefox
fi
if [ "$SEQUENTIAL_TAIL" != "1" ]; then
  maybe_wait 2
  start_phase isolated 100 \
    env E2E_RUN_ISOLATED=1 E2E_SKIP_ALL_MESH=1 PW_WORKERS=1 npx playwright test tests/e2e/isolated
fi
wait_wave 2
if [ "$EARLY_TAIL" = "1" ]; then
  RC_LIGHT=$(cat "$LOG_DIR/light.rc"); RC_S5=$(cat "$LOG_DIR/stage5.rc"); RC_MATRIX=$(cat "$LOG_DIR/matrix.rc")
fi
RC_MESH=$(cat "$LOG_DIR/mesh-batch.rc"); RC_MESHISO=$(cat "$LOG_DIR/mesh-isolated.rc"); RC_FS=$(cat "$LOG_DIR/find-similar.rc")
RC_XB=0
[ "$CROSS_BROWSER_PHASE" = "1" ] && RC_XB=$(cat "$LOG_DIR/cross-browser.rc")
if [ "$SEQUENTIAL_TAIL" != "1" ]; then
  RC_ISO=$(cat "$LOG_DIR/isolated.rc"); RC_HA=$(cat "$LOG_DIR/heavy-staged.rc")
fi

# Phone-path starts here, beside wave 3 (mass), after waves 1–2 (see its note above). Beside
# wave 1 it pushed stage5 over the edge (starter-tags short of Talks, 14-nearby-place-pagination);
# beside wave 2's five phases its 02 chat channel failed to connect twice running, while it
# passes alone and mass passed beside it in every run (2026-11-15).
if [ "${TEST_ALL_PHONE_PATH:-1}" != "0" ] && [ "$PHONE_PATH_OVERLAP" = "1" ] && [ -z "$PP_PID" ]; then
  echo "[test:all]   ▶ phone-path (beside wave 3, $PHONE_PATH_SHARD_COUNT shards starting at port $((18180 + 10#$PHONE_PATH_BASE_OFFSET)))"
  run_phone_path &
  PP_PID=$!
fi

# ─────────────────────────────────────────────────────────────────────────────
# Wave 3: mass ALONE. Its specs each launch 8-12 Chromium profiles; every failure mode
# observed across ten full runs (lost exchanges, mesh signaling 400 loops, key-publication
# lag) was latency-class and vanished whenever the phase had the machine to itself —
# measured twice passing solo at the exact same settings that failed in shared waves. This
# is a hardware ceiling, not a code path: fit the workload to the machine.
# ─────────────────────────────────────────────────────────────────────────────
# mass: Playwright deals files in name order, so the 5.6-min 06 started last and one worker ran
# it alone (9.6 min, 2026-11-16). With 2 workers, two single-worker lanes with files grouped by
# measured time end together (~8 min): 06+03 and 01+02+04+05, on offsets +0 and +1.
if [ "$MASS_WORKERS" = "2" ]; then
  start_phase mass 100 \
    bash -c '
      E2E_PORT_OFFSET=$E2E_PORT_OFFSET PW_WORKERS=1 E2E_SKIP_ALL_MESH=1 npx playwright test \
        tests/e2e/mass/06-map-world-operations-showcase.spec.ts tests/e2e/mass/03-route-mass-exchange.spec.ts & a=$!
      E2E_PORT_OFFSET=$((E2E_PORT_OFFSET + 1)) PW_WORKERS=1 E2E_SKIP_ALL_MESH=1 npx playwright test tests/e2e/mass \
        --grep-invert "map world operations|route mass" & b=$!
      wait $a; ra=$?; wait $b; rb=$?
      exit $(( ra || rb ))
    '
else
  start_phase mass 100 \
    env E2E_SKIP_ALL_MESH=1 PW_WORKERS="$MASS_WORKERS" npx playwright test tests/e2e/mass
fi
wait_wave 3
RC_MASS=$(cat "$LOG_DIR/mass.rc")

# ─────────────────────────────────────────────────────────────────────────────
# Sequential tail (default): the two machine-sensitive isolated specs, then
# heavy-staged, each with the machine to itself.
# ─────────────────────────────────────────────────────────────────────────────
if [ "$SEQUENTIAL_TAIL" = "1" ]; then
  start_phase isolated 100 \
    env E2E_RUN_ISOLATED=1 E2E_SKIP_ALL_MESH=1 PW_WORKERS=1 npx playwright test tests/e2e/isolated
  wait_wave 3
  RC_ISO=$(cat "$LOG_DIR/isolated.rc")

  start_phase heavy-staged 0 \
    env E2E_SKIP_FIND_SIMILAR=1 E2E_SKIP_ALL_MESH=1 PW_WORKERS="$HEAVY_WORKERS" npx playwright test \
      tests/e2e/staged/stage4-four-user \
      tests/e2e/staged/stage2-two-user/01-login-two-users-headcount.spec.ts \
      tests/e2e/staged/stage3-three-user/02-multi-user-headcount.spec.ts \
      tests/e2e/staged/stage3-three-user/09-four-types-chatbot.spec.ts
  wait_wave 3
  RC_HA=$(cat "$LOG_DIR/heavy-staged.rc")
fi

# ─────────────────────────────────────────────────────────────────────────────
# Wave 4: the phone-path phase (started after wave 2, see above) — wait for it here, or with
# TEST_ALL_PHONE_PATH_OVERLAP=0 run it now, alone.
# ─────────────────────────────────────────────────────────────────────────────
if [ "${TEST_ALL_PHONE_PATH:-1}" != "0" ]; then
  if [ -z "$PP_PID" ]; then
    echo "[test:all]   ▶ phone-path (alone)"
    run_phone_path &
    PP_PID=$!
  fi
  if ! [ -f "$LOG_DIR/phone-path.rc" ]; then
    echo "[test:all] waiting for phone-path…"
  fi
  wait "$PP_PID"; PP_PID=""
  RC_PP=$(cat "$LOG_DIR/phone-path.rc" 2>/dev/null || echo 1)
  printf '[test:all]   ◀ %-20s %4ss  rc=%s\n' phone-path "$(cat "$LOG_DIR/phone-path.time" 2>/dev/null || echo '?')" "$RC_PP"
fi

# Collect the overlapped static checks (no-ops when TEST_ALL_PREFIX_OVERLAP=0 —
# already collected in phase 0). By now they have almost certainly finished; if
# jest is somehow still running the wait is real time we'd have spent anyway.
if [ "$PREFIX_OVERLAP" = "1" ]; then
  wait "$P_TYPE"; RC_TYPE=$?; P_TYPE=""
  wait "$P_LINT"; RC_LINT=$?; P_LINT=""
  wait "$P_JEST"; RC_JEST=$?; P_JEST=""
  echo "[test:all] static checks collected: type=$RC_TYPE lint=$RC_LINT jest=$RC_JEST"
fi

# ─────────────────────────────────────────────────────────────────────────────
# Merge every phase's blob report into one combined HTML report.
# ─────────────────────────────────────────────────────────────────────────────
# Merge ONLY this run's blobs ($RUN_BLOB_DIR) — never whatever else may have accumulated in
# blob-report/ (stale runs, late-writing hung processes). cp errors are deliberately visible.
blob_count=$(ls "$RUN_BLOB_DIR"/*/*.zip 2>/dev/null | wc -l | tr -d ' ')
cp "$RUN_BLOB_DIR"/*/*.zip blob-merged/
merged_zip_count=$(ls blob-merged/*.zip 2>/dev/null | wc -l | tr -d ' ')
if [ "$merged_zip_count" != "$blob_count" ]; then
  echo "[test:all] WARNING: $blob_count blob(s) produced but $merged_zip_count copied to blob-merged/ — report may be incomplete."
fi
# Compute the real wall-clock total now (before merging) so it's available to patch into the
# report below — see the merge-reports "Total time" note there for why that's needed.
end=$(date +%s); dur=$((end - start))
# Call the local binary directly rather than `npx playwright` — npx adds a package-resolution
# step on every invocation (registry/version lookup) that plain node_modules/.bin does not,
# and running this right after an 11+ minute run with many just-exited Chromium processes is
# exactly the kind of moment where that extra step is most likely to misbehave.
PLAYWRIGHT_BIN="$ROOT/node_modules/.bin/playwright"
[ -x "$PLAYWRIGHT_BIN" ] || PLAYWRIGHT_BIN="npx playwright"

# merge-reports silently dies under Node majors newer than Playwright's support matrix
# (observed on Node 26.4 with Playwright 1.57: prints one "extracting:" line, exits without
# writing playwright-report/, sometimes with rc=0). Tests themselves run fine — only the
# merge is affected. Resolution order when the default node is too new: a supported major
# (18–24) from Homebrew/nvm, else a portable Node 22 downloaded ONCE into .cache/node-merge/
# and reused for every future merge — so the combined report works with zero manual setup.
NODE_COMPAT_VERSION="v22.22.3"
ensure_compat_node() {
  local m c
  for m in 24 22 20 18; do
    for c in "/opt/homebrew/opt/node@$m/bin/node" "/usr/local/opt/node@$m/bin/node"; do
      [ -x "$c" ] && { echo "$c"; return 0; }
    done
    c="$(ls -d "$HOME/.nvm/versions/node/v$m."*/bin/node 2>/dev/null | tail -1)"
    [ -n "$c" ] && [ -x "$c" ] && { echo "$c"; return 0; }
  done
  local cache="$ROOT/.cache/node-merge/$NODE_COMPAT_VERSION"
  local bin="$cache/bin/node"
  if [ ! -x "$bin" ]; then
    local os arch
    case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) return 1 ;; esac
    case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; x86_64) arch=x64 ;; *) return 1 ;; esac
    echo "[test:all] downloading portable Node $NODE_COMPAT_VERSION ($os-$arch) for merge-reports (one-time, ~50MB)…" >&2
    mkdir -p "$cache"
    if ! curl -fsSL "https://nodejs.org/dist/$NODE_COMPAT_VERSION/node-$NODE_COMPAT_VERSION-$os-$arch.tar.gz" \
      | tar -xz -C "$cache" --strip-components=1; then
      rm -rf "$cache"
      return 1
    fi
  fi
  [ -x "$bin" ] && "$bin" --version >/dev/null 2>&1 && echo "$bin"
}
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -gt 24 ] 2>/dev/null; then
  COMPAT_NODE="$(ensure_compat_node || true)"
  if [ -n "${COMPAT_NODE:-}" ]; then
    echo "[test:all] node $NODE_MAJOR breaks 'playwright merge-reports' (supported: 18-24) — merging with $COMPAT_NODE"
    PLAYWRIGHT_BIN="$COMPAT_NODE $ROOT/node_modules/playwright/cli.js"
  else
    echo "[test:all] WARNING: node $NODE_MAJOR may silently break 'playwright merge-reports' (supported: 18-24)"
    echo "[test:all]   and no compatible node could be found or downloaded. If the merge fails below,"
    echo "[test:all]   install one (e.g. 'brew install node@22') and re-run:"
    echo "[test:all]   /opt/homebrew/opt/node@22/bin/node $ROOT/node_modules/playwright/cli.js merge-reports --reporter html blob-merged"
  fi
fi
echo "[test:all] merging $merged_zip_count blob(s) with: $PLAYWRIGHT_BIN ($($PLAYWRIGHT_BIN --version 2>/dev/null))"
# Success requires BOTH a zero exit code AND an actual index.html on disk — merge-reports has
# been observed to exit 0 without producing a report (e.g. when fed a stale/foreign blob),
# which previously made this script print a success message for a report that didn't exist.
if [ "$merged_zip_count" -gt 0 ] \
  && $PLAYWRIGHT_BIN merge-reports --reporter html blob-merged \
  && [ -s "$ROOT/playwright-report/index.html" ]; then
  MERGE_RC=0
  echo "[test:all] HTML report: $ROOT/playwright-report/index.html (open with: npx playwright show-report)"
  # `merge-reports` computes "Total time" as max(per-phase duration) — correct for true
  # parallel shards, meaningless for test:all's sequential heterogeneous phases (it just shows
  # the single longest phase). No CLI/config override exists for this (hardcoded in
  # node_modules/playwright/lib/reporters/merge.js, mergeEndEvents). Patch the report's
  # embedded stats with the real total this script already knows authoritatively; failure here
  # is cosmetic-only and must never fail the run.
  node "$ROOT/scripts/patch-report-total-time.js" "$ROOT/playwright-report/index.html" "${start}000" "$((dur * 1000))" \
    || echo "[test:all]   (cosmetic: could not patch the report's Total time field — pass/fail counts are unaffected)"
  # Standalone HTML reporters reuse playwright-report; keep a run-specific copy with its logs.
  if cp -R "$ROOT/playwright-report" "$LOG_DIR/final-report"; then
    echo "[test:all] archived HTML report: $LOG_DIR/final-report/index.html"
  else
    MERGE_RC=1
    echo "[test:all] ERROR: could not archive the merged HTML report in $LOG_DIR" >&2
  fi
else
  MERGE_RC=1
  if [ "$merged_zip_count" -eq 0 ]; then
    echo "[test:all] ERROR: no blob reports were produced by any phase — nothing to merge."
    echo "[test:all]   Check the per-phase logs in $LOG_DIR (phases that can't bind their ports"
    echo "[test:all]   or crash before running tests write no blob)."
  elif [ ! -s "$ROOT/playwright-report/index.html" ]; then
    echo "[test:all] ERROR: merge-reports did not produce $ROOT/playwright-report/index.html."
    echo "[test:all]   The raw per-phase blobs are still at $ROOT/blob-merged/*.zip — retry manually with:"
    echo "[test:all]   $ROOT/node_modules/.bin/playwright merge-reports --reporter html blob-merged"
  else
    echo "[test:all] ERROR: merge-reports failed — no usable playwright-report/ was generated."
    echo "[test:all]   Retry manually with:"
    echo "[test:all]   $ROOT/node_modules/.bin/playwright merge-reports --reporter html blob-merged"
  fi
fi

# Preserve failing phases' logs inside the repo (the mktemp dir is easy to lose and gets
# cleaned by the OS): test-logs/<phase>.log survives for post-mortem, including the full
# browser console when E2E_VERBOSE_CONSOLE=1 is exported for the run.
mkdir -p "$ROOT/test-logs"
for name in light mass isolated stage5 mesh-batch mesh-isolated find-similar heavy-staged cross-browser phone-path; do
  rc="$(cat "$LOG_DIR/$name.rc" 2>/dev/null || echo '')"
  if [ -n "$rc" ] && [ "$rc" != "0" ] && [ -f "$LOG_DIR/$name.log" ]; then
    cp "$LOG_DIR/$name.log" "$ROOT/test-logs/$name.log"
    echo "[test:all] preserved failing phase log: test-logs/$name.log"
  fi
done

E2E_RC=$(( RC_LIGHT || RC_MATRIX || RC_MASS || RC_ISO || RC_S5 || RC_MESH || RC_MESHISO || RC_FS || RC_HA || RC_XB || RC_PP ))
PREFIX_RC=$(( RC_TYPE || RC_LINT || RC_JEST ))
SOURCE_RC=0
if [ "$(node scripts/source-fingerprint.cjs --hash)" != "$IINPUBLIC_BUILD_SOURCE_HASH" ]; then
  echo "[test:all] build inputs changed during qualification; results cannot qualify the current source"
  SOURCE_RC=1
fi
if [ "${TEST_ALL_PHONE_PATH:-1}" != "0" ] && [ "$RC_PP" = "0" ]; then
  if ! cmp -s dist/web/build-id.json "$LOG_DIR/phone-path-build-id.json" || ! node scripts/source-fingerprint.cjs --check; then
    echo "[test:all] phone-path build evidence changed during qualification"
    SOURCE_RC=1
  fi
fi

# OPEN-121: where the time went, per phase and per spec file, against the previous run.
if [ -d "$RUN_BLOB_DIR" ]; then
  mkdir -p test-logs
  TIMING_JSON="test-logs/timing-$E2E_RUN_ID.json"
  echo ""
  node scripts/test-timing-report.mjs "$RUN_BLOB_DIR" --json "$TIMING_JSON" --top 20 \
    $([ -f test-logs/timing-latest.json ] && echo "--compare test-logs/timing-latest.json") \
    && cp "$TIMING_JSON" test-logs/timing-latest.json \
    || echo "[test:all] timing report failed (the run's result is unaffected)"
fi

phase_time() { cat "$LOG_DIR/$1.time" 2>/dev/null || echo '?'; }
wave_label() { [ "$CONCURRENT_WAVES" = "1" ] && echo "concurrent" || echo "sequential"; }
echo ""
echo "[test:all] ───────────── per-phase wall time ─────────────"
printf '  %-26s %5ss  %s\n' "phase0 (builds gate e2e)" "$p0_dur" "type=$RC_TYPE lint=$RC_LINT jest=$RC_JEST$([ "$PREFIX_OVERLAP" = "1" ] && echo ' (overlapped)')"
printf '  %-26s %5ss  rc=%s   ┐ wave 1 (%s)\n' "light"      "$(phase_time light)" "$RC_LIGHT"          "$(wave_label)"
printf '  %-26s %5ss  rc=%s   │ (own lane, offset 100)\n' "matrix"   "$(phase_time matrix)"  "$RC_MATRIX"
printf '  %-26s %5ss  rc=%s   │\n'                      "stage5"     "$(phase_time stage5)"  "$RC_S5"
if [ "$SEQUENTIAL_TAIL" != "1" ]; then
  printf '  %-26s %5ss  rc=%s   ┘ (after matrix, same lane)\n' "heavy-staged" "$(phase_time heavy-staged)" "$RC_HA"
  printf '  %-26s %5ss  rc=%s   ┐ wave 2 (%s, tail folded)\n' "mesh-batch" "$(phase_time mesh-batch)" "$RC_MESH" "$(wave_label)"
  printf '  %-26s %5ss  rc=%s   │\n'                      "mesh-isolated" "$(phase_time mesh-isolated)" "$RC_MESHISO"
  printf '  %-26s %5ss  rc=%s   │\n'                      "find-similar"  "$(phase_time find-similar)"  "$RC_FS"
  printf '  %-26s %5ss  rc=%s   ┘\n'                      "isolated"      "$(phase_time isolated)"      "$RC_ISO"
  [ "$CROSS_BROWSER_PHASE" = "1" ] && \
    printf '  %-26s %5ss  rc=%s   │ (webkit+firefox @smoke)\n' "cross-browser" "$(phase_time cross-browser)" "$RC_XB"
  printf '  %-26s %5ss  rc=%s   ─ wave 3 (mass solo)\n'   "mass"          "$(phase_time mass)"          "$RC_MASS"
else
  printf '  %-26s %5ss  rc=%s   ┐ wave 2 (%s)\n' "mesh-batch"    "$(phase_time mesh-batch)"    "$RC_MESH" "$(wave_label)"
  printf '  %-26s %5ss  rc=%s   │\n'                      "mesh-isolated" "$(phase_time mesh-isolated)" "$RC_MESHISO"
  printf '  %-26s %5ss  rc=%s   ┘\n'                      "find-similar"  "$(phase_time find-similar)"  "$RC_FS"
  printf '  %-26s %5ss  rc=%s   ─ wave 3 (mass solo)\n'   "mass"          "$(phase_time mass)"          "$RC_MASS"
  printf '  %-26s %5ss  rc=%s   ─ isolated (serial, 1 worker)\n' "isolated"  "$(phase_time isolated)"      "$RC_ISO"
  printf '  %-26s %5ss  rc=%s   ─ wave 4 (solo)\n'        "heavy-staged"  "$(phase_time heavy-staged)"  "$RC_HA"
fi
[ "${TEST_ALL_PHONE_PATH:-1}" != "0" ] && \
  printf '  %-26s %5ss  rc=%s   ─ phone path (report: playwright-report-phone-path/%s/)\n' "phone-path" "$(phase_time phone-path)" "$RC_PP" "$E2E_RUN_ID"
echo "[test:all] ───────────────────────────────────────────────"
printf "  blobs: %s  |  TOTAL %dm%ds  |  report: npx playwright show-report\n" \
  "$blob_count" $((dur / 60)) $((dur % 60))
[ "$PREFIX_RC" -ne 0 ] && echo "  (lint/type/jest failed — see $LOG_DIR/*.log)"
[ "$E2E_RC" -ne 0 ] && echo "  (an e2e phase failed — see $LOG_DIR/<phase>.log and the report)"
[ "$MERGE_RC" -ne 0 ] && echo "  (REPORT MERGE FAILED — npx playwright show-report will not work; see errors above)"

exit $(( PREFIX_RC || E2E_RC || MERGE_RC || SOURCE_RC ))
