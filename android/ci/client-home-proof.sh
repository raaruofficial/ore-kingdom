#!/usr/bin/env bash
# Ore Kingdom — client-as-home SURFACE PROOF (branch client-as-home-2026-12-04).
#
# Installs a debug APK, launches it the way a user does — through the
# LAUNCHER intent, never by naming an activity — against the LOCAL
# contract backend (server/kingdom) on the CI host (the emulator reaches
# it at 10.0.2.2:8799, the debug build's compiled-in KINGDOM_API_URL),
# and captures the first screen plus a short navigation walk as PNG
# screenshots + UI hierarchy dumps. The verdict asserts which surface
# is the app's FACE (EXPECT_FACE=client|forum), from the resumed
# activity and the rendered hierarchy — not from the binary's contents.
#
# For EXPECT_FACE=forum (the pre-fix build) it additionally launches
# KingdomActivity directly via adb afterwards, to document that the
# client exists in the binary but is reachable only that way.
#
# Surface honesty: CI emulator (API 35, x86_64, SwiftShader), debug
# APK. EMULATION evidence, never a device number.
set -u
APK="$1"
EVIDENCE="$2"
BACKEND_DIR="$3"
EXPECT_FACE="$4"
PKG="com.raaru.orekingdom.debug"
mkdir -p "$EVIDENCE"
FAIL=0
note() { echo "NOTE: $1" | tee -a "$EVIDENCE/checks.txt"; }
fail() { echo "FAIL: $1" | tee -a "$EVIDENCE/checks.txt"; FAIL=1; }
ok()   { echo "OK: $1"   | tee -a "$EVIDENCE/checks.txt"; }

# --- backend (started in-step; see kingdom-cold-run.sh for why) ---
KINGDOM_PORT=8799 KINGDOM_HOST=0.0.0.0 KINGDOM_DEV_HOOKS=1 node "$BACKEND_DIR/server.mjs" > "$EVIDENCE/backend.log" 2>&1 &
BACKEND_PID=$!
trap 'kill $BACKEND_PID 2>/dev/null || true' EXIT
READY=0
for i in $(seq 1 20); do
  if curl -sf http://127.0.0.1:8799/api/spotlight > "$EVIDENCE/backend-probe.txt" 2>/dev/null; then
    READY=1; note "backend up on the host (127.0.0.1:8799, attempt $i)"; break
  fi
  sleep 1
done
[ "$READY" = 1 ] || fail "backend did not come up on the host"

adb shell 'while [[ -z $(getprop sys.boot_completed) ]]; do sleep 2; done' || true

# --- which activity does the launcher icon open? (host-side, decisive) ---
AAPT="$(find "${ANDROID_HOME:-$ANDROID_SDK_ROOT}" -name aapt -path '*build-tools*' 2>/dev/null | sort | tail -1)"
if [ -n "$AAPT" ]; then
  "$AAPT" dump badging "$APK" | grep -E '^(package|launchable-activity)' > "$EVIDENCE/badging.txt" || true
  cat "$EVIDENCE/badging.txt" | tee -a "$EVIDENCE/checks.txt"
fi

adb install -r "$APK" | tee "$EVIDENCE/install.txt" || fail "APK install failed"
adb shell pm clear "$PKG" > /dev/null 2>&1 || true
adb logcat -c > /dev/null 2>&1 || true

resumed_activity() {
  adb shell dumpsys activity activities 2>/dev/null | grep -m1 -E 'topResumedActivity|mResumedActivity' | sed 's/^ *//'
}
dump_ui() { # $1 = stem
  adb shell uiautomator dump "/sdcard/$1.xml" > /dev/null 2>&1 || true
  adb pull "/sdcard/$1.xml" "$EVIDENCE/$1.xml" > /dev/null 2>&1 || true
}
shot() { # $1 = stem
  adb shell screencap -p "/sdcard/$1.png" > /dev/null 2>&1 || true
  adb pull "/sdcard/$1.png" "$EVIDENCE/$1.png" > /dev/null 2>&1 || true
}
tap_text() { # $1 = exact text, $2 = dump stem to read
  local coords
  coords="$(python3 - "$EVIDENCE/$2.xml" "$1" <<'PY'
import re, sys
try:
    xml = open(sys.argv[1], encoding='utf-8', errors='replace').read()
except Exception:
    sys.exit(1)
want = sys.argv[2]
for m in re.finditer(r'text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml):
    if m.group(1) == want:
        x = (int(m.group(2)) + int(m.group(4))) // 2
        y = (int(m.group(3)) + int(m.group(5))) // 2
        print(f"{x} {y}")
        sys.exit(0)
sys.exit(1)
PY
)" || return 1
  adb shell input tap $coords
}

# --- launch through the LAUNCHER, as a user's tap on the icon does ---
adb shell am force-stop "$PKG" || true
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$EVIDENCE/monkey.txt" 2>&1 || true
sleep 8
resumed_activity > "$EVIDENCE/resumed-01.txt" || true
note "resumed after launcher launch: $(cat "$EVIDENCE/resumed-01.txt")"
dump_ui 01-first-screen
shot 01-first-screen

if [ "$EXPECT_FACE" = "client" ]; then
  grep -q "KingdomActivity" "$EVIDENCE/resumed-01.txt" \
    && ok "launcher opens KingdomActivity (the Discord client is the face)" \
    || fail "launcher did NOT open KingdomActivity: $(cat "$EVIDENCE/resumed-01.txt")"

  # Open the channel rail.
  if tap_text "Channels" 01-first-screen; then note "tapped 'Channels' (rail affordance)"; else
    note "no 'Channels' affordance on first screen; swiping the rail in"
    adb shell input swipe 5 900 700 900 300
  fi
  sleep 4
  dump_ui 02-rail
  shot 02-rail
  grep -q "announcements" "$EVIDENCE/02-rail.xml" \
    && ok "rail renders the backend-seeded channel 'announcements'" \
    || fail "rail never showed the backend-seeded channel 'announcements'"

  # Into the channel.
  if tap_text "announcements" 02-rail || tap_text "# announcements" 02-rail; then
    note "tapped the 'announcements' channel row"
  else
    fail "could not tap the 'announcements' channel row"
  fi
  sleep 4
  dump_ui 03-channel
  shot 03-channel

  # Back to the rail, then Profile (the shell's own secondary door).
  if tap_text "Channels" 03-channel; then note "re-opened rail from channel"; else
    adb shell input swipe 5 900 700 900 300; note "swiped rail back in from channel"
  fi
  sleep 3
  dump_ui 04-rail-again
  if tap_text "Profile" 04-rail-again; then note "tapped 'Profile' in the rail"; else
    fail "could not tap 'Profile' in the rail"
  fi
  sleep 4
  dump_ui 05-profile
  shot 05-profile
  if ! grep -q "Forum" "$EVIDENCE/05-profile.xml"; then
    note "Forum not in the first Profile dump; scrolling the nav row and re-dumping"
    adb shell input swipe 900 330 300 330 300
    sleep 2
    dump_ui 05-profile
    shot 05-profile
  fi
  grep -q "Forum" "$EVIDENCE/05-profile.xml" \
    && ok "Profile nav carries the 'Forum' door (forum reachable as a destination)" \
    || fail "Profile nav has no 'Forum' door"

  # Through the door: the forum as a destination, not the front door.
  if tap_text "Forum" 05-profile; then note "tapped 'Forum'"; else fail "could not tap 'Forum'"; fi
  sleep 5
  resumed_activity > "$EVIDENCE/resumed-forum.txt" || true
  note "resumed after Forum tap: $(cat "$EVIDENCE/resumed-forum.txt")"
  dump_ui 06-forum
  shot 06-forum
  grep -q "MainActivity" "$EVIDENCE/resumed-forum.txt" \
    && ok "Forum door lands in MainActivity (forum = destination, reached from the client)" \
    || fail "Forum door did not land in MainActivity: $(cat "$EVIDENCE/resumed-forum.txt")"
else
  # EXPECT_FACE=forum — document the pre-fix truth at the surface.
  grep -q "MainActivity" "$EVIDENCE/resumed-01.txt" \
    && ok "launcher opens MainActivity (the forum is the face of this build)" \
    || fail "launcher did NOT open MainActivity: $(cat "$EVIDENCE/resumed-01.txt")"
  if grep -q "announcements" "$EVIDENCE/01-first-screen.xml"; then
    fail "first screen unexpectedly shows the client rail ('announcements')"
  else
    ok "first screen shows no client rail — the Discord client is not at the door"
  fi
  grep -o 'text="[^"]*"' "$EVIDENCE/01-first-screen.xml" | sort -u | head -40 > "$EVIDENCE/first-screen-texts.txt" || true
  note "first-screen visible texts recorded in first-screen-texts.txt"

  # The client exists in this binary — but only adb can reach it.
  adb shell am start -W -n "$PKG/com.raaru.orekingdom.kingdom.KingdomActivity" > "$EVIDENCE/am-start-kingdom.txt" 2>&1 || true
  sleep 6
  dump_ui 02-client-via-adb
  shot 02-client-via-adb
  if tap_text "Channels" 02-client-via-adb; then sleep 3; dump_ui 02-client-via-adb; shot 02-client-via-adb; fi
  grep -q "announcements" "$EVIDENCE/02-client-via-adb.xml" \
    && ok "KingdomActivity launched directly by adb DOES render the client rail ('announcements') — present in the binary, unreachable from the launched UI" \
    || note "direct KingdomActivity launch did not render 'announcements' in the window polled (see dumps)"
fi

adb logcat -d > "$EVIDENCE/logcat.txt" 2>/dev/null || true
PID="$(adb shell pidof "$PKG" || true)"
[ -n "$PID" ] || fail "app process not alive at the end of the walk"
if grep -q "AndroidRuntime: Process: $PKG" "$EVIDENCE/logcat.txt"; then
  fail "AndroidRuntime crash record for $PKG in logcat"
fi

if [ "$FAIL" = 0 ]; then
  echo "PASS: surface proof complete for EXPECT_FACE=$EXPECT_FACE" | tee "$EVIDENCE/verdict.txt"
else
  echo "FAIL: see checks.txt" | tee "$EVIDENCE/verdict.txt"
  exit 1
fi
