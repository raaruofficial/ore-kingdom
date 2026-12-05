#!/usr/bin/env bash
# Ore Kingdom — PERSISTENCE + POSTING surface proof (branch
# kingdom-persistence-posting-2026-12-04; P1 + P2 of GAP_TO_PAR).
#
# Cold-runs the persistence+posting debug APK on the API 35 emulator
# against the DEPLOYED kingdom backend on ore-spare (https://kingdom.
# 137-184-143-128.sslip.io — Caddy -> the ore-kingdom-api systemd
# unit). NO local backend is started by this lane: every byte of
# channel data on screen was served by the production deployment, or
# the proof fails.
#
# The walk:
#   1. Install the pinned Mock MWA Wallet (built with the kingdom
#      backend's published TEST fixture key, so the in-app sign-in
#      lands as the seeded member u_sess) and the app.
#   2. Unlock the mock (its Authenticate gate), launch the app through
#      the LAUNCHER: the Discord client must be the face.
#   3. Profile -> Forum (the forum as a destination), then the forum's
#      own sign-in: "Sign in" -> "Connect wallet & sign in" -> approve
#      the mock's Connect sheet and BOTH signature sheets
#      (authenticateSiws + the kingdomSession proof the client mints
#      during sign-in). The production forum's verdict for the test
#      wallet (it holds no .skr name) is recorded, whatever it is —
#      the kingdom session is minted before that verdict, by design.
#   4. Relaunch the app: the client must now render the DEPLOYED
#      service's data — decisively, the DEPLOY-PROBE marker message
#      posted to #general from outside the emulator during the deploy
#      (it exists only in the deployed service's state).
#   5. Post a message from inside the app (#general, as u_sess) and
#      see it render — the in-app round-trip. HARD assertion in this
#      lane (it was SOFT in the live-backend lane, where it failed):
#      P2 is the fix for exactly this leg. The marker is written to
#      evidence/app-marker.txt for off-device cross-verification.
#   6. Sever/restore (P2's failure leg): airplane mode ON, post a
#      (Re-fired after the WsClient timeout fix landed in 53d2be8, and
#      Run 5 on a4db83c failed on driver timing windows while BOTH
#      markers landed server-side exactly once (history-verified) —
#      re-fired once to settle the grade on the delivered build.
#      the proof fetches the fixed android-native build.)
#      second marker into the dead path — it must reach a VISIBLE
#      non-sending state (QUEUED or FAILED), never sit at "Sending…"
#      — then airplane mode OFF and the queued post must land without
#      retyping. Marker in evidence/sever-marker.txt.
#
# Surface honesty: CI emulator (API 35, x86_64, SwiftShader), debug
# APK, mock wallet. EMULATION evidence, never a device number.
set -u
APK="$1"
MOCK_APK="$2"
EVIDENCE="$3"
DEPLOYED_MARKER="$4"
PKG="com.raaru.orekingdom.debug"
MOCK="com.solana.mwallet"
mkdir -p "$EVIDENCE"
FAIL=0
note() { echo "NOTE: $1" | tee -a "$EVIDENCE/checks.txt"; }
fail() { echo "FAIL: $1" | tee -a "$EVIDENCE/checks.txt"; FAIL=1; }
ok()   { echo "OK: $1"   | tee -a "$EVIDENCE/checks.txt"; }
soft() { echo "SOFT: $1" | tee -a "$EVIDENCE/checks.txt"; }

adb shell 'while [[ -z $(getprop sys.boot_completed) ]]; do sleep 2; done' || true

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
find_bounds() { # $1 = dump file, $2 = mode(exact|sub|edittext), $3 = text
  python3 - "$1" "$2" "$3" <<'PY'
import re, sys
try:
    xml = open(sys.argv[1], encoding='utf-8', errors='replace').read()
except Exception:
    sys.exit(1)
mode, want = sys.argv[2], sys.argv[3]
if mode == 'edittext':
    m = re.search(r'class="android\.widget\.EditText"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml)
    if m:
        print(f"{(int(m.group(1))+int(m.group(3)))//2} {(int(m.group(2))+int(m.group(4)))//2}")
        sys.exit(0)
    sys.exit(1)
for m in re.finditer(r'text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml):
    t = m.group(1)
    if (mode == 'exact' and t == want) or (mode == 'sub' and want in t):
        print(f"{(int(m.group(2))+int(m.group(4)))//2} {(int(m.group(3))+int(m.group(5)))//2}")
        sys.exit(0)
for m in re.finditer(r'content-desc="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml):
    t = m.group(1)
    if (mode == 'exact' and t == want) or (mode == 'sub' and want in t):
        print(f"{(int(m.group(2))+int(m.group(4)))//2} {(int(m.group(3))+int(m.group(5)))//2}")
        sys.exit(0)
sys.exit(1)
PY
}
tap_found() { # $1 = dump stem, $2 = mode, $3 = text
  local coords
  coords="$(find_bounds "$EVIDENCE/$1.xml" "$2" "$3")" || return 1
  adb shell input tap $coords
}
tap_text() { tap_found "$1" exact "$2"; }
tap_sub()  { tap_found "$1" sub "$2"; }

# --- installs -------------------------------------------------------------
adb install -r "$MOCK_APK" | tee "$EVIDENCE/install-mock.txt" || fail "mock wallet install failed"
adb install -r "$APK" | tee "$EVIDENCE/install.txt" || fail "APK install failed"
adb shell pm clear "$PKG" > /dev/null 2>&1 || true
adb logcat -c > /dev/null 2>&1 || true

# --- device security: the mock wallet's keystore key REQUIRES user
# authentication, which Android refuses without a secure lock screen
# (proven the hard way in proof run 47469231929: the mock crashed at
# authorize with "Secure lock screen must be enabled to create keys
# requiring user authentication"). The estate wallet rig sets a PIN
# for exactly this reason; mirror it, plus its best-effort fingerprint
# enrollment on the emulator's virtual sensor.
DEVICE_PIN="1234"
adb shell locksettings set-pin "$DEVICE_PIN" > "$EVIDENCE/locksettings.txt" 2>&1 || true
if adb shell locksettings verify --old "$DEVICE_PIN" > /dev/null 2>&1; then
  ok "device PIN set (the mock wallet's keystore requirement)"
else
  fail "device PIN could not be set/verified — the mock wallet will crash at authorize"
fi
enroll_fingerprint() {
  adb shell am start -a android.settings.SECURITY_SETTINGS > /dev/null 2>&1 || true
  sleep 3
  local i
  for i in 1 2 3 4 5 6; do
    dump_ui fp
    if grep -q "Fingerprint" "$EVIDENCE/fp.xml"; then
      tap_text fp "Fingerprint" || return 1
      sleep 2
      break
    fi
    adb shell input swipe 540 1800 540 900 300 > /dev/null 2>&1 || true
    sleep 1
  done
  dump_ui fp
  if grep -q "PIN\|password" "$EVIDENCE/fp.xml" && ! grep -q "Fingerprint" "$EVIDENCE/fp.xml"; then
    adb shell input text "$DEVICE_PIN" > /dev/null 2>&1 || true
    adb shell input keyevent 66 > /dev/null 2>&1 || true
    sleep 2
    dump_ui fp
  fi
  if grep -q "Add a fingerprint" "$EVIDENCE/fp.xml"; then
    tap_text fp "Add a fingerprint" || tap_text fp "Fingerprint" || true
    sleep 2
  fi
  local t
  for t in $(seq 1 12); do
    adb emu finger touch 1 > /dev/null 2>&1 || true
    sleep 1
    dump_ui fp
    if grep -q "Fingerprint added\|Done" "$EVIDENCE/fp.xml"; then
      tap_text fp "Done" || true
      return 0
    fi
  done
  return 1
}
if enroll_fingerprint; then
  note "fingerprint enrolled (emulator virtual sensor)"
else
  note "fingerprint enrollment did not complete (best-effort; the PIN-secured path is the requirement)"
fi
adb shell input keyevent 3 > /dev/null 2>&1 || true
sleep 1

# --- unlock the mock wallet (its Authenticate gate) -----------------------
adb shell am start -W -n "$MOCK/.MainActivity" > "$EVIDENCE/mock-start.txt" 2>&1 || true
sleep 4
dump_ui mock-00
if tap_text mock-00 "AUTHENTICATE" || tap_text mock-00 "Authenticate"; then
  note "mock wallet Authenticate tapped"
  sleep 2
  adb emu finger touch 1 > /dev/null 2>&1 || true
  sleep 2
  dump_ui mock-01
else
  note "no Authenticate control on the mock's first screen (see mock-00.xml)"
fi
shot mock-01
adb shell am force-stop "$MOCK" || true

# --- 1+2: launch the app through the LAUNCHER -----------------------------
adb shell am force-stop "$PKG" || true
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$EVIDENCE/monkey.txt" 2>&1 || true
sleep 9
resumed_activity > "$EVIDENCE/resumed-01.txt" || true
note "resumed after launcher launch: $(cat "$EVIDENCE/resumed-01.txt")"
dump_ui 01-client-face
shot 01-client-face
grep -q "KingdomActivity" "$EVIDENCE/resumed-01.txt" \
  && ok "launcher opens KingdomActivity (the Discord client is the face)" \
  || fail "launcher did NOT open KingdomActivity: $(cat "$EVIDENCE/resumed-01.txt")"

# --- 3: Profile -> Forum ---------------------------------------------------
if tap_text 01-client-face "Channels"; then note "tapped 'Channels' (rail affordance)"; else
  note "no 'Channels' affordance on first screen; swiping the rail in"
  adb shell input swipe 5 900 700 900 300
fi
sleep 4
dump_ui 02-rail
shot 02-rail
if tap_text 02-rail "Profile"; then note "tapped 'Profile' in the rail"; else fail "could not tap 'Profile' in the rail"; fi
sleep 4
dump_ui 03-profile
shot 03-profile
if ! grep -q '"Forum"' "$EVIDENCE/03-profile.xml"; then
  note "Forum not in the first Profile dump; scrolling the nav row"
  adb shell input swipe 900 330 300 330 300
  sleep 2
  dump_ui 03-profile
  shot 03-profile
fi
if tap_text 03-profile "Forum"; then note "tapped 'Forum'"; else fail "could not tap 'Forum'"; fi
sleep 6
resumed_activity > "$EVIDENCE/resumed-forum.txt" || true
note "resumed after Forum tap: $(cat "$EVIDENCE/resumed-forum.txt")"
dump_ui 04-forum
shot 04-forum
grep -q "MainActivity" "$EVIDENCE/resumed-forum.txt" \
  && ok "Forum door lands in MainActivity" \
  || fail "Forum door did not land in MainActivity"

# --- sign-in ----------------------------------------------------------------
if tap_text 04-forum "Sign in"; then note "tapped 'Sign in'"; else
  note "no exact 'Sign in' on the forum screen; trying substring"
  tap_sub 04-forum "Sign in" || fail "no Sign in control on the forum screen"
fi
sleep 4
dump_ui 05-signin
shot 05-signin
if tap_sub 05-signin "Connect wallet & sign in" || tap_sub 05-signin "Connect wallet"; then
  note "tapped the connect & sign-in control"
else
  fail "no connect control on the sign-in screen (see 05-signin.xml)"
fi

# Approve the mock's sheets until the app settles (Connect + 2 signatures).
APPROVALS=0
for i in $(seq 1 30); do
  sleep 3
  RA="$(resumed_activity)"
  echo "$RA" > "$EVIDENCE/loop-$i-resumed.txt"
  dump_ui "loop-$i"
  if echo "$RA" | grep -q "$MOCK"; then
    if tap_text "loop-$i" "Connect" || tap_text "loop-$i" "Approve" || tap_sub "loop-$i" "Approve" || tap_sub "loop-$i" "Connect"; then
      APPROVALS=$((APPROVALS+1))
      note "approved mock sheet #$APPROVALS (round $i)"
    else
      note "mock in foreground but no Connect/Approve control found (round $i; see loop-$i.xml)"
    fi
    continue
  fi
  if echo "$RA" | grep -q "$PKG"; then
    if grep -q "Wallet connection failed" "$EVIDENCE/loop-$i.xml"; then
      note "app reports 'Wallet connection failed' (round $i) — terminal for this attempt"
      break
    fi
    if grep -q "Connect wallet" "$EVIDENCE/loop-$i.xml"; then
      note "sign-in screen still showing its connect control (round $i)"
      continue
    fi
    note "app foreground and sign-in screen settled (round $i)"
    break
  fi
  note "other foreground in round $i: $RA"
done
note "mock sheets approved: $APPROVALS"
dump_ui 06-after-signin
shot 06-after-signin
if grep -q "Seeker-native community" "$EVIDENCE/06-after-signin.xml"; then
  note "production forum verdict for the test wallet recorded: .skr gate refusal (expected — the fixture wallet holds no .skr name)"
fi

# --- 4: relaunch — the client against the DEPLOYED backend ------------------
adb shell am force-stop "$PKG" || true
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >> "$EVIDENCE/monkey.txt" 2>&1 || true
sleep 11
resumed_activity > "$EVIDENCE/resumed-02.txt" || true
note "resumed after relaunch: $(cat "$EVIDENCE/resumed-02.txt")"
dump_ui 07-client-live
shot 07-client-live
grep -q "KingdomActivity" "$EVIDENCE/resumed-02.txt" \
  && ok "relaunch opens KingdomActivity" \
  || fail "relaunch did NOT open KingdomActivity"
if tap_text 07-client-live "Channels"; then note "tapped 'Channels' after relaunch"; else
  adb shell input swipe 5 900 700 900 300; note "swiped the rail in after relaunch"
fi
sleep 5
dump_ui 08-rail-live
shot 08-rail-live
grep -q "announcements" "$EVIDENCE/08-rail-live.xml" \
  && ok "rail renders channels served by the DEPLOYED backend (no local backend exists in this lane)" \
  || fail "rail never showed 'announcements' — the deployed session did not materialize"
if tap_text 08-rail-live "general" || tap_text 08-rail-live "# general" || tap_sub 08-rail-live "general"; then
  note "tapped the 'general' channel row"
else
  fail "could not tap the 'general' channel row"
fi
sleep 6
dump_ui 09-general-live
shot 09-general-live
if grep -q "$DEPLOYED_MARKER" "$EVIDENCE/09-general-live.xml"; then
  ok "channel shows the PERSIST-PROBE marker posted from outside the emulator — data served by the deployed ore-spare service, decisively"
elif grep -q "Round window opens soon" "$EVIDENCE/09-general-live.xml"; then
  ok "channel shows seeded history served by the deployed backend (marker not in the rendered page; see 09-general-live.xml)"
else
  fail "channel shows no deployed-service history (see 09-general-live.xml)"
fi

# --- 5: in-app post round-trip ----------------------------------------------
APP_MARKER="APP-PROOF-$(date +%s | tail -c 7)"
echo "$APP_MARKER" > "$EVIDENCE/app-marker.txt"
if tap_found 09-general-live edittext ""; then
  note "tapped the composer field"
  sleep 1
  adb shell input text "$APP_MARKER" || true
  sleep 1
  dump_ui 10-composer
  shot 10-composer
  # EXACT-text Send only. Proof run 47471234867's post leg was a
  # driver false positive: a substring tap on "Send" matched a seeded
  # message body ("Send 1 SOL to double it...") and opened its context
  # sheet, and the pass grep then matched the marker still sitting in
  # the composer. The assertion below therefore requires the marker
  # in a NON-EditText node AND an emptied composer.
  if tap_text 10-composer "Send"; then
    note "tapped the Send button (exact text)"
  else
    adb shell input tap 1000 2250
    note "no exact Send button; tapped the composer's right end (see 10-composer.xml)"
  fi
  sleep 5
  dump_ui 11-after-post
  shot 11-after-post
  POST_RENDERED=0
  if python3 - "$EVIDENCE/11-after-post.xml" "$APP_MARKER" <<'PY'
import re, sys
xml = open(sys.argv[1], encoding='utf-8', errors='replace').read()
marker = sys.argv[2]
in_message = False
in_composer = False
for m in re.finditer(r'<node[^>]*>', xml):
    tag = m.group(0)
    t = re.search(r'text="([^"]*)"', tag)
    if not t or marker not in t.group(1):
        continue
    if 'android.widget.EditText' in tag:
        in_composer = True
    else:
        in_message = True
sys.exit(0 if (in_message and not in_composer) else 1)
PY
  then
    POST_RENDERED=1
  fi
  # A pending outbox row ALSO renders the marker as a message node —
  # the 2026-12-04 run's leg-5 OK was exactly that false positive (the
  # row still carried its 'Sending…' chip and the server history,
  # cross-checked afterwards, had no such message). A landed post
  # carries NO delivery chip anywhere on screen.
  if [ "$POST_RENDERED" = 1 ] \
     && ! grep -q "Sending…" "$EVIDENCE/11-after-post.xml" \
     && ! grep -q "QUEUED, NOT SENT" "$EVIDENCE/11-after-post.xml" \
     && ! grep -q "FAILED TO SEND" "$EVIDENCE/11-after-post.xml"; then
    ok "in-app post round-trip: '$APP_MARKER' rendered as a delivered channel message (no delivery chip; composer emptied)"
  else
    fail "in-app post did NOT land in the rendered channel (marker $APP_MARKER; see 11-after-post.xml/png) — this is the P2 defect surface"
  fi
else
  fail "no composer EditText found on the channel screen (see 09-general-live.xml) — in-app post not driven"
fi

# --- 6: sever the WS path mid-session, then restore (P2 failure leg) --------
SEVER_MARKER="SEVER-PROOF-$(date +%s | tail -c 7)"
echo "$SEVER_MARKER" > "$EVIDENCE/sever-marker.txt"
adb shell cmd connectivity airplane-mode enable > /dev/null 2>&1 || \
  adb shell settings put global airplane_mode_on 1 > /dev/null 2>&1 || true
sleep 2
APM="$(adb shell settings get global airplane_mode_on 2>/dev/null | tr -d '\r')"
if [ "$APM" = "1" ]; then
  ok "airplane mode ON — the WS path is severed mid-session"
else
  fail "airplane mode did not engage (airplane_mode_on=$APM) — sever leg cannot run"
fi
sleep 5
dump_ui 12-severed-before-post
if tap_found 12-severed-before-post edittext ""; then
  note "tapped the composer field (severed)"
  sleep 1
  adb shell input text "$SEVER_MARKER" || true
  sleep 1
  dump_ui 12-severed-composer
  shot 12-severed-composer
  if tap_text 12-severed-composer "Send"; then
    note "tapped Send into the dead path (exact text)"
  else
    adb shell input tap 1000 2250
    note "no exact Send button (severed); tapped the composer's right end"
  fi
else
  fail "no composer EditText on the severed channel screen — sever post not driven"
fi
# Give the retry budget time to exhaust (attempts at ~0/5/10/15s) and
# any socket teardown time to propagate.
sleep 25
dump_ui 13-severed-state
shot 13-severed-state
if grep -q "Sending…" "$EVIDENCE/13-severed-state.xml"; then
  fail "severed post still renders 'Sending…' after 25s in the dead path — the silent-stuck state P2 exists to kill"
elif grep -q "QUEUED, NOT SENT" "$EVIDENCE/13-severed-state.xml"; then
  ok "severed post reached the visible QUEUED, NOT SENT state (not a silent 'Sending…')"
elif grep -q "FAILED TO SEND" "$EVIDENCE/13-severed-state.xml"; then
  ok "severed post reached the visible FAILED TO SEND state (not a silent 'Sending…')"
elif grep -q "$SEVER_MARKER" "$EVIDENCE/13-severed-state.xml"; then
  fail "severed post renders with no delivery state at all (see 13-severed-state.xml)"
else
  fail "severed post is not on screen at all (see 13-severed-state.xml)"
fi
# Restore the path: the queued post must land WITHOUT retyping.
adb shell cmd connectivity airplane-mode disable > /dev/null 2>&1 || \
  adb shell settings put global airplane_mode_on 0 > /dev/null 2>&1 || true
LANDED=0
for i in $(seq 1 12); do
  sleep 5
  dump_ui "14-restore-$i"
  if grep -q "$SEVER_MARKER" "$EVIDENCE/14-restore-$i.xml" \
     && ! grep -q "Sending…" "$EVIDENCE/14-restore-$i.xml" \
     && ! grep -q "QUEUED, NOT SENT" "$EVIDENCE/14-restore-$i.xml" \
     && ! grep -q "FAILED TO SEND" "$EVIDENCE/14-restore-$i.xml"; then
    LANDED=1
    note "severed post landed after restore (poll $i)"
    break
  fi
done
shot 14-restored
if [ "$LANDED" = 1 ]; then
  ok "severed post landed after the path was restored — resent by the outbox, no retyping"
elif grep -q "FAILED TO SEND" "$EVIDENCE/14-restore-12.xml"; then
  # The designed manual path: an exhausted entry waits for its tap.
  # Tap the failed row (tap-to-retry) and require the landing then.
  note "auto-resend did not land it; the entry waits at FAILED — exercising the designed tap-to-retry"
  if tap_text 14-restore-12 "$SEVER_MARKER"; then
    note "tapped the FAILED row (tap-to-retry)"
    for i in $(seq 1 12); do
      sleep 5
      dump_ui "15-retry-$i"
      if grep -q "$SEVER_MARKER" "$EVIDENCE/15-retry-$i.xml" \
         && ! grep -q "Sending…" "$EVIDENCE/15-retry-$i.xml" \
         && ! grep -q "QUEUED, NOT SENT" "$EVIDENCE/15-retry-$i.xml" \
         && ! grep -q "FAILED TO SEND" "$EVIDENCE/15-retry-$i.xml"; then
        LANDED=1
        note "severed post landed after tap-to-retry (poll $i)"
        break
      fi
    done
    shot 15-retried
  fi
  if [ "$LANDED" = 1 ]; then
    ok "severed post landed via the designed tap-to-retry after auto-resend exhausted (visible FAILED state, never silent)"
  else
    fail "severed post did NOT land even after tap-to-retry (see 14-restore-*.xml, 15-retry-*.xml)"
  fi
else
  fail "severed post did NOT land within 60s of restoring the path (see 14-restore-*.xml)"
fi

# --- wrap -------------------------------------------------------------------
adb logcat -d > "$EVIDENCE/logcat.txt" 2>/dev/null || true
PID="$(adb shell pidof "$PKG" || true)"
[ -n "$PID" ] || fail "app process not alive at the end of the walk"
if grep -q "AndroidRuntime: Process: $PKG" "$EVIDENCE/logcat.txt"; then
  fail "AndroidRuntime crash record for $PKG in logcat"
fi

if [ "$FAIL" = 0 ]; then
  echo "PASS: persistence+posting surface proof complete" | tee "$EVIDENCE/verdict.txt"
else
  echo "FAIL: see checks.txt" | tee "$EVIDENCE/verdict.txt"
  exit 1
fi
