#!/bin/bash
# Opens every swap app on the C10 tablet for a few seconds, one after another,
# so the daily "open each app once" duty runs by itself. Skips apps past their
# last day. Twelve Testers apps go last, and the script saves a screenshot of
# each (clock visible) for that day's Twelve Testers check-in.
#
# Usage:  bash docs/guides/open-swap-apps.sh  [seconds per app, default 15]
#         bash docs/guides/open-swap-apps.sh --tt-only   (just the Twelve Testers screenshots)
# Screenshots: ~/Downloads/twelve-testers-screenshots/<date>/<App>.png
# Upload them soon after: Twelve Testers checks that the clock on the screenshot
# fits the check-in time.
# Keep this list in step with play-swap-daily-checklist.html.

SERIAL=${C10_SERIAL:-PADC100013000534}
TT_ONLY=0
if [ "$1" = "--tt-only" ]; then TT_ONLY=1; shift; fi
SECS=${1:-15}
TODAY=$(date +%m%d)
SHOTS="$HOME/Downloads/twelve-testers-screenshots/$(date +%Y-%m-%d)"

# package | name | last day (MMDD) | kind: - (open only), tt (Twelve Testers screenshot),
#                                          ttfull (Twelve Testers, full-screen app: screenshot the
#                                          recent-apps view, which shows the clock)
APPS="
com.veamcast.mobile|Veamcast|1214|-
com.toptierapps.dawwara|Jamiyatna (Gam3eyna)|1214|-
com.simbadscout|SIMBAD Scout|1203|-
com.arenaforgepro.game|Arena Forge Pro|1203|-
com.toptierapps.kidsdeen|My Salah & Quran|1214|-
com.bygameworks.snowbump|SnowBump 3D|1214|-
com.josha.runedex|Runedex|1216|-
com.drivermoney.app|Driver Money|1203|-
com.bankometrik.app|Bankometrik|1203|-
lt.meknaro.app|MEKNARO|1203|-
com.iconmingo.app|Iconmingo|1203|-
com.tutustudio.stickerfactory|TUTU Sticker Workshop|1214|-
com.fidovasoft.wagdoku|Wagdoku|1203|-
com.fidovasoft.rillbloom|Rillbloom|1203|-
com.gencoglugames.swordandforge|Sword & Forge|1214|-
com.boomhubs.boom|BOOM|1214|-
net.azprojs.vayadilema|Duda Inútil|1214|-
com.programadorweb.gramacrucis|GramaCrucis|1203|-
com.karayolyardim.karayolyardim_mobile|Kara Yol Yardım|1203|-
app.fiftybar|50Bar|1215|-
com.questorch.chasechess|ChaseChess|1216|-
com.bygameworks.kingdomdefense|Kalesar: Castle Defense|1217|-
com.sepindar.sepindar_app|SEPINDAR|1215|-
com.decon.game|Decon|1221|-
com.braintraining.game|Brain Training|1221|-
com.match3reflect.game|Reflect|1221|-
com.technoget.wickwatchfair|Wickwatch Fair Fun|1223|-
com.codenaud.temposudoku|Tempo Sudoku|1223|-
com.canegil.nebeviyasam|Nebevi|1224|-
com.iinpublic.app|IinPublic (ours)|1231|-
io.github.andyly00.korzina|Korzina|1215|tt
ua.org.mayakinfo.app|Mayak|1215|tt
com.groovydrop.neptune|N.E.P. Tune|1215|tt
in.opsetu.preview|Preview App|1214|tt
app.dancefeed.mobile|Dance Feed|1215|tt
com.parishportal.app|Parish Portal|1218|tt
de.equbs.microbe|Microbe Arena|1215|ttfull
com.assildev.littlecolorworld|Little Color World|1221|tt
"

if ! adb -s "$SERIAL" get-state >/dev/null 2>&1; then
  echo "C10 ($SERIAL) not connected. Plug it in and unlock it."; exit 1
fi
adb -s "$SERIAL" shell input keyevent KEYCODE_WAKEUP

opened=0; missing=(); shots=()
while IFS="|" read -r pkg name last kind <&3; do
  [ -z "$pkg" ] && continue
  [ "$TODAY" -gt "$last" ] && continue
  [ "$TT_ONLY" = 1 ] && [ "$kind" = "-" ] && continue
  if ! adb -s "$SERIAL" shell pm path "$pkg" >/dev/null 2>&1; then
    missing+=("$name ($pkg)"); continue
  fi
  echo "Opening $name ..."
  adb -s "$SERIAL" shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep "$SECS"
  if [ "$kind" != "-" ]; then
    mkdir -p "$SHOTS"
    if [ "$kind" = "ttfull" ]; then
      adb -s "$SERIAL" shell input keyevent KEYCODE_APP_SWITCH; sleep 2
    fi
    file="$SHOTS/$(echo "$name" | sed 's/[^A-Za-z0-9]\{1,\}/-/g; s/-$//').png"
    adb -s "$SERIAL" exec-out screencap -p > "$file"
    shots+=("$file")
  fi
  opened=$((opened + 1))
done 3<<< "$APPS"
adb -s "$SERIAL" shell input keyevent KEYCODE_HOME

echo
echo "$(date '+%Y-%m-%d %H:%M'): opened $opened apps."
if [ ${#shots[@]} -gt 0 ]; then
  echo "Twelve Testers screenshots (upload within a few minutes):"
  printf '  - %s\n' "${shots[@]}"
fi
if [ ${#missing[@]} -gt 0 ]; then
  echo "NOT INSTALLED (reinstall from Play as iinpublic2026):"
  printf '  - %s\n' "${missing[@]}"
fi

# Tick today on the printable checklist (full run only).
if [ "$TT_ONLY" = 0 ] && [ "$opened" -gt 0 ]; then
  CHECKLIST="$(cd "$(dirname "$0")" && pwd)/play-swap-daily-checklist.html"
  KEY="$(date +%-m)-$(date +%-d)"
  if [ ${#missing[@]} -eq 0 ]; then VAL="'all'"; else
    names=$(printf "'%s', " "${missing[@]% (*}"); VAL="{ all: true, except: [${names%, }] }"
  fi
  if [ -f "$CHECKLIST" ] && ! grep -q "'$KEY':" "$CHECKLIST"; then
    perl -0pi -e "s/(const done = \{\n(?:.*\n)*?)(  \};)/\$1    '$KEY': $VAL,\n\$2/" "$CHECKLIST"
    echo "Checklist: ticked $KEY."
  fi
fi
