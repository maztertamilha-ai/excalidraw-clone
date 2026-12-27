#!/usr/bin/env bash
# live-ui.sh — end-to-end UI test for the Excalidraw Desktop Linux AppImage.
#
# What it does
#   * Starts a private Xvfb (1600x1000) + xfwm4 + private D-Bus session, so it
#     never touches the user's desktop / other test runs.
#   * Launches the AppImage with isolated XDG config/data/cache directories.
#   * Drives the real UI with xdotool, captures screenshots with scrot, and
#     validates them with tests/e2e/ui_checks.py (PIL/numpy).
#   * Writes screenshots + results.txt to OUT_DIR and saved/exported scenes to
#     SAVE_DIR. It never writes into the product source or tests/fixtures/.
#
# Usage (from anywhere):
#   APPIMAGE=/abs/path/Excalidraw.AppImage \
#   OUT_DIR=/abs/path/tests/e2e/artifacts/live-ui-mybuild \
#   SAVE_DIR=/abs/path/tests/verifier/live-ui-mybuild \
#   bash tests/e2e/live-ui.sh
#
# Defaults: APPIMAGE=dist/linux/Excalidraw_0.1.0_amd64.AppImage
#           OUT_DIR=tests/e2e/artifacts/live-ui
#           SAVE_DIR=tests/verifier/live-ui-out
#
# Environment: Linux, 1600x1000 virtual display, xdotool, scrot, python3 with
# Pillow+numpy, Xvfb, xfwm4, dbus-run-session. No network, no installs.
#
# Cases
#   1. Launch -> title "Untitled — Excalidraw", UI visible
#   2. Draw rectangle -> property panel; Ctrl+Z removal (also in-app Undo diagnostic)
#   3. Second-instance open of tests/fixtures/sample.excalidraw with unsaved prompt
#   4a. Undo-after-open via Ctrl+Z once
#   4b. Undo-after-open via one in-app Undo click
#   4c. Extra Undo after Save As must not corrupt the loaded document
#   5. Save As via Ctrl+Shift+S into SAVE_DIR (fixture untouched)
#   6. Unsaved close via title-bar X, then Cancel
#   7. Native File menu + SVG and PNG exports
#   E1. Immediate edit -> close (inside the dirty-debounce window) must prompt
#   E2. Immediate edit -> Ctrl+N (File > New) must prompt
#   E3. Second open queued while an unsaved prompt is up (newest wins)
#
# Exit code: 0 when every recorded check passed, 1 when any check failed,
# 2 when the harness could not start. A FAIL here is a real product result.

set -u -o pipefail
LC_ALL=C.UTF-8

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
HELPER="$SCRIPT_DIR/ui_checks.py"

export APPIMAGE="${APPIMAGE:-$ROOT/dist/linux/Excalidraw_0.1.0_amd64.AppImage}"
export OUT_DIR="${OUT_DIR:-$ROOT/tests/e2e/artifacts/live-ui}"
export SAVE_DIR="${SAVE_DIR:-$ROOT/tests/verifier/live-ui-out}"
export LIVE_UI_DISPLAY="${LIVE_UI_DISPLAY:-:97}"

# Re-exec inside a private session bus so tauri-plugin-single-instance cannot
# talk to any other Excalidraw instance / another tester's run.
if [ -z "${LIVE_UI_INSIDE:-}" ]; then
  if ! command -v dbus-run-session >/dev/null 2>&1; then
    echo "ERROR: dbus-run-session is required for an isolated single-instance bus" >&2
    exit 2
  fi
  exec dbus-run-session -- env LIVE_UI_INSIDE=1 bash "$0" "$@"
fi

export DISPLAY="$LIVE_UI_DISPLAY"

# --- safety guards: only ever clear/write test output directories ----------
case "$OUT_DIR" in
  "$ROOT/tests/e2e/"*|/tmp/*) ;;
  *) echo "ERROR: OUT_DIR must be under $ROOT/tests/e2e/ or /tmp/: $OUT_DIR" >&2; exit 2 ;;
esac
case "$SAVE_DIR" in
  "$ROOT/tests/verifier/"*|/tmp/*) ;;
  *) echo "ERROR: SAVE_DIR must be under $ROOT/tests/verifier/ or /tmp/: $SAVE_DIR" >&2; exit 2 ;;
esac

command -v Xvfb >/dev/null 2>&1 || { echo "ERROR: Xvfb not found" >&2; exit 2; }
command -v xfwm4 >/dev/null 2>&1 || { echo "ERROR: xfwm4 not found" >&2; exit 2; }
command -v xdotool >/dev/null 2>&1 || { echo "ERROR: xdotool not found" >&2; exit 2; }
command -v scrot >/dev/null 2>&1 || { echo "ERROR: scrot not found" >&2; exit 2; }
[ -x "$APPIMAGE" ] || { echo "ERROR: AppImage not executable: $APPIMAGE" >&2; exit 2; }
[ -f "$HELPER" ] || { echo "ERROR: helper missing: $HELPER" >&2; exit 2; }
APPIMAGE="$(readlink -f "$APPIMAGE")"

rm -rf "$OUT_DIR" "$SAVE_DIR"
mkdir -p "$OUT_DIR/work" "$SAVE_DIR"
RESULTS="$OUT_DIR/results.txt"
: > "$RESULTS"
SAVE_JSON="$SAVE_DIR/live-saveas.excalidraw"
SAVE_SVG="$SAVE_DIR/live-saveas.svg"
SAVE_PNG="$SAVE_DIR/live-saveas.png"
FIXTURE="$ROOT/tests/fixtures/sample.excalidraw"
QUEUED_FIXTURE="$ROOT/tests/e2e/fixtures/queued-red.excalidraw"
[ -f "$FIXTURE" ] || { echo "ERROR: missing fixture $FIXTURE" >&2; exit 2; }
FIXTURE_SHA_BEFORE="$(sha256sum "$FIXTURE" | awk '{print $1}')"
mkdir -p "$(dirname "$QUEUED_FIXTURE")"
if [ ! -f "$QUEUED_FIXTURE" ]; then
  cat > "$QUEUED_FIXTURE" <<'JSON'
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://excalidraw.com",
  "elements": [
    {
      "id": "red1", "type": "rectangle", "x": 160, "y": 140, "width": 220, "height": 130,
      "angle": 0, "strokeColor": "#c92a2a", "backgroundColor": "#ff8787", "fillStyle": "solid",
      "strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100,
      "groupIds": [], "frameId": null, "roundness": { "type": 3 }, "seed": 54321,
      "version": 1, "versionNonce": 2, "isDeleted": false, "boundElements": [],
      "updated": 1, "link": null, "locked": false
    }
  ],
  "appState": { "viewBackgroundColor": "#ffffff" },
  "files": {}
}
JSON
fi

if [ "${LIVE_UI_KEEP_DISPLAY:-0}" != "1" ] && xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
  echo "ERROR: display $DISPLAY is already in use; pick a free LIVE_UI_DISPLAY" >&2
  exit 2
fi

PASSES=0
FAILS=0
WID=""
APP_PID=""
CX=0; CY=0; CW=0; CH=0
TITLE=""
SESSION_DIR=""
XVFB_PID=""
WM_PID=""

helper() { python3 "$HELPER" "$@"; }
record_pass() { PASSES=$((PASSES + 1)); printf 'PASS  %-52s %s\n' "$1" "$2" | tee -a "$RESULTS"; }
record_fail() { FAILS=$((FAILS + 1)); printf 'FAIL  %-52s %s\n' "$1" "$2" | tee -a "$RESULTS"; }
record_info() { printf 'INFO  %-52s %s\n' "$1" "$2" | tee -a "$RESULTS"; }
shot() { scrot -o "$OUT_DIR/$1" 2>/dev/null || true; }   # $1 includes the .png extension
blue_px() { helper color-count "$1" blue 2>/dev/null | sed -n 's/^count=\([0-9]*\).*/\1/p'; }
red_px() { helper color-count "$1" red 2>/dev/null | sed -n 's/^count=\([0-9]*\).*/\1/p'; }
diff_px() { helper diff "$@" 2>/dev/null | sed -n 's/^changed=\([0-9]*\).*/\1/p'; }
current_title() { xdotool getwindowname "$WID" 2>/dev/null || true; }
is_dirty_title() { case "$(current_title)" in "● "*) return 0 ;; *) return 1 ;; esac; }

cleanup() {
  if [ -n "${APP_PID:-}" ] && kill -0 "$APP_PID" 2>/dev/null; then kill "$APP_PID" 2>/dev/null || true; fi
  if [ -n "${WM_PID:-}" ] && kill -0 "$WM_PID" 2>/dev/null; then kill "$WM_PID" 2>/dev/null || true; fi
  if [ -n "${XVFB_PID:-}" ] && kill -0 "$XVFB_PID" 2>/dev/null; then kill "$XVFB_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT

# --- private display + window manager --------------------------------------
if [ "${LIVE_UI_KEEP_DISPLAY:-0}" != "1" ]; then
  Xvfb "$DISPLAY" -screen 0 1600x1000x24 -nolisten tcp >"$OUT_DIR/xvfb.log" 2>&1 &
  XVFB_PID=$!
  for _ in $(seq 1 60); do xdpyinfo -display "$DISPLAY" >/dev/null 2>&1 && break; sleep 0.2; done
  if ! xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
    echo "ERROR: could not start Xvfb on $DISPLAY" >&2; exit 2
  fi
  xfwm4 --compositor=off >"$OUT_DIR/xfwm4.log" 2>&1 &
  WM_PID=$!
  for _ in $(seq 1 60); do xprop -root _NET_SUPPORTING_WM_CHECK 2>/dev/null | grep -q "window id" && break; sleep 0.2; done
  sleep 0.5
fi

# --- UI helpers (all coordinates are client-webview-relative) --------------
click_rel() { local x=$((CX + $1)) y=$((CY + $2)); xdotool mousemove "$x" "$y"; sleep 0.15; xdotool click 1; sleep 0.25; }
hclick_rel() { local x=$((CX + $1)) y=$((CY + $2)); xdotool mousemove "$x" "$y"; sleep 0.55; xdotool click 1; sleep 0.5; }

# Open the native File menu and prove it is up by measuring the popup against
# a just-taken baseline (retries when the window manager swallows the click).
open_file_menu() { # screenshot name; echoes popup changed-pixel count
  local name="$1" i d=0
  for i in 1 2 3; do
    shot tmp_before_menu.png
    xdotool windowactivate --sync "$WID" 2>/dev/null || true
    sleep 0.25
    click_rel 19 -15
    sleep 0.7
    shot "$name"
    d=$(diff_px "$OUT_DIR/tmp_before_menu.png" "$OUT_DIR/$name" $((CX - 2)) $((CY - 21)) $((CX + 257)) $((CY + 205)))
    d=${d:-0}
    if [ "$d" -gt 800 ]; then echo "$d"; return 0; fi
    xdotool key Escape 2>/dev/null || true
    sleep 0.3
  done
  echo "$d"; return 1
}
begin_rect() { click_rel 818 544; xdotool key r; sleep 0.3; }
draw_rect_rel() {
  local x1=$((CX + $1)) y1=$((CY + $2)) x2=$((CX + $3)) y2=$((CY + $4))
  xdotool mousemove "$x1" "$y1"; sleep 0.12
  xdotool mousedown 1; sleep 0.12
  xdotool mousemove $(((x1 + x2) / 2)) $(((y1 + y2) / 2)); sleep 0.08
  xdotool mousemove "$x2" "$y2"; sleep 0.12
  xdotool mouseup 1; sleep 0.15
}

find_main_window() {
  local w n
  for w in $(xdotool search --onlyvisible --name 'Excalidraw' 2>/dev/null || true); do
    n=$(xdotool getwindowname "$w" 2>/dev/null || true)
    case "$n" in
      *" — Excalidraw") printf '%s\n' "$w"; return 0 ;;
    esac
  done
  return 1
}

wait_title_exact() {
  local want="$1" tries="${2:-80}" i n=""
  for ((i = 0; i < tries; i++)); do
    n=$(xdotool getwindowname "$WID" 2>/dev/null || true)
    if [ "$n" = "$want" ]; then TITLE="$n"; return 0; fi
    sleep 0.25
  done
  TITLE="$n"; return 1
}

wait_window_named() {
  local want="$1" tries="${2:-60}" i w n
  for ((i = 0; i < tries; i++)); do
    for w in $(xdotool search --onlyvisible --name "$want" 2>/dev/null || true); do
      n=$(xdotool getwindowname "$w" 2>/dev/null || true)
      if [ "$n" = "$want" ]; then printf '%s\n' "$w"; return 0; fi
    done
    sleep 0.2
  done
  return 1
}

wait_file() {
  local p="$1" tries="${2:-60}" i
  for ((i = 0; i < tries; i++)); do [ -s "$p" ] && return 0; sleep 0.2; done
  return 1
}

wait_modal() { # exit 0 once the modal dim overlay is visible
  local tries="${1:-60}" i
  for ((i = 0; i < tries; i++)); do
    if [ -n "$WID" ] && xdotool getwindowname "$WID" >/dev/null 2>&1; then
      scrot -o "$OUT_DIR/tmp_probe.png" 2>/dev/null || true
      if helper dim "$OUT_DIR/tmp_probe.png" $((CX + 1218)) $((CY + 744)) >/dev/null 2>&1; then return 0; fi
    fi
    sleep 0.2
  done
  return 1
}

modal_in_shot() { helper dim "$1" $((CX + 1218)) $((CY + 744)) >/dev/null 2>&1; }

launch_session() { # name [app args...]
  local name="$1"; shift
  SESSION_DIR="$OUT_DIR/work/$name"
  mkdir -p "$SESSION_DIR/config" "$SESSION_DIR/data" "$SESSION_DIR/cache"
  setsid env DISPLAY="$DISPLAY" DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" \
    XDG_CONFIG_HOME="$SESSION_DIR/config" XDG_DATA_HOME="$SESSION_DIR/data" XDG_CACHE_HOME="$SESSION_DIR/cache" \
    APPIMAGE_EXTRACT_AND_RUN=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 \
    "$APPIMAGE" "$@" >"$SESSION_DIR/app.log" 2>&1 </dev/null &
  disown 2>/dev/null || true
  APP_PID=""; WID=""; TITLE=""
  local i t=""
  for ((i = 0; i < 240; i++)); do
    WID=$(find_main_window) && break
    sleep 0.25
  done
  if [ -z "${WID:-}" ]; then
    record_fail "launch:$name" "no main window appeared within 60s"
    return 1
  fi
  eval "$(xdotool getwindowgeometry --shell "$WID")"
  CX=$X; CY=$Y; CW=$WIDTH; CH=$HEIGHT
  if [ "$CW" -ne 1440 ] || [ "$CH" -ne 900 ]; then
    record_fail "launch:$name" "unexpected webview geometry ${CW}x${CH} at ${CX},${CY}; expected 1440x900 for this 1600x1000 script"
    return 1
  fi
  APP_PID=$(xdotool getwindowpid "$WID" 2>/dev/null || true)
  for ((i = 0; i < 200; i++)); do
    t=$(xdotool getwindowname "$WID" 2>/dev/null || true)
    [ "$t" = "Untitled — Excalidraw" ] && break
    sleep 0.2
  done
  for ((i = 0; i < 80; i++)); do
    scrot -o "$OUT_DIR/tmp_probe.png" 2>/dev/null || true
    if helper ui-visible "$OUT_DIR/tmp_probe.png" "$CX" "$CY" >/dev/null 2>&1; then break; fi
    sleep 0.25
  done
  sleep 0.7
  TITLE=$(xdotool getwindowname "$WID" 2>/dev/null || true)
  return 0
}

stop_app() {
  local i
  if [ -n "${APP_PID:-}" ] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null || true
    for ((i = 0; i < 50; i++)); do kill -0 "$APP_PID" 2>/dev/null || break; sleep 0.2; done
    if kill -0 "$APP_PID" 2>/dev/null; then kill -9 "$APP_PID" 2>/dev/null || true; fi
  fi
  for ((i = 0; i < 60; i++)); do
    WID=$(find_main_window) || break
    sleep 0.25
  done
  WID=""; APP_PID=""; TITLE=""
}

second_instance() { # scene path, log name
  local p="$1" log="$2"
  setsid env DISPLAY="$DISPLAY" DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" \
    XDG_CONFIG_HOME="$SESSION_DIR/config" XDG_DATA_HOME="$SESSION_DIR/data" XDG_CACHE_HOME="$SESSION_DIR/cache" \
    APPIMAGE_EXTRACT_AND_RUN=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 \
    "$APPIMAGE" "$p" >"$SESSION_DIR/$log" 2>&1 </dev/null &
  disown 2>/dev/null || true
}

do_export_dialog() { # dialog title, output path
  local dialog="$1" out="$2" dlg
  dlg=$(wait_window_named "$dialog" 80) || return 1
  sleep 0.5
  xdotool windowactivate --sync "$dlg" 2>/dev/null || true
  sleep 0.4
  xdotool mousemove 700 170; sleep 0.2; xdotool click 1; sleep 0.2
  xdotool key Return
  wait_file "$out" 80 || return 1
  sleep 0.5
  return 0
}

echo "=== Excalidraw Desktop live UI test ==="
echo "AppImage: $APPIMAGE ($(sha256sum "$APPIMAGE" | awk '{print $1}'))"
echo "OUT_DIR : $OUT_DIR"
echo "SAVE_DIR: $SAVE_DIR"
echo "Display : $DISPLAY"
echo "Started : $(date -u +%Y-%m-%dT%H:%M:%SZ)"

# ===========================================================================
# Session 1 — Case 1 (launch) and Case 2 (draw + property panel + undo)
# ===========================================================================
if launch_session session1; then
  shot 01_launch.png
  TITLE=$(current_title)
  ui_info=$(helper ui-visible "$OUT_DIR/01_launch.png" "$CX" "$CY" 2>&1) || true
  if [ "$TITLE" = "Untitled — Excalidraw" ] && helper ui-visible "$OUT_DIR/01_launch.png" "$CX" "$CY" >/dev/null 2>&1; then
    record_pass "1. Launch: title + Excalidraw UI visible" "title='$TITLE'; $ui_info"
  else
    record_fail "1. Launch: title + Excalidraw UI visible" "title='$TITLE'; $ui_info"
  fi

  begin_rect
  draw_rect_rel 518 294 678 394
  sleep 1.0
  shot 02_rect_drawn.png
  TITLE=$(current_title)
  pdiff=$(diff_px "$OUT_DIR/01_launch.png" "$OUT_DIR/02_rect_drawn.png" $((CX + 18)) $((CY + 64)) $((CX + 218)) $((CY + 594)))
  if [ "$TITLE" = "● Untitled — Excalidraw" ] && [ "${pdiff:-0}" -gt 3000 ]; then
    record_pass "2a. Draw rectangle: property panel appears" "title='$TITLE'; left-panel changed_px=$pdiff"
  else
    record_fail "2a. Draw rectangle: property panel appears" "title='$TITLE'; left-panel changed_px=$pdiff"
  fi

  xdotool key --delay 80 ctrl+z
  sleep 1.5
  shot 02_after_ctrlz.png
  TITLE=$(current_title)
  # After undo the canvas should match the pristine launch view (comparing
  # pre-undo to post-undo would flag the intended removal as a big change).
  cdiff=$(diff_px "$OUT_DIR/01_launch.png" "$OUT_DIR/02_after_ctrlz.png" $((CX + 238)) $((CY + 64)) $((CX + 1418)) $((CY + 794)))
  if [ "$TITLE" = "Untitled — Excalidraw" ] && [ "${cdiff:-999999}" -lt 200 ]; then
    record_pass "2b. Ctrl+Z removes the rectangle" "title clean; canvas changed_px=$cdiff"
  else
    record_fail "2b. Ctrl+Z removes the rectangle" "no-op: title='$TITLE'; canvas changed_px=$cdiff (rectangle still present)"
  fi

  click_rel 159 834   # in-app Undo button, diagnostic for 2b
  sleep 1.3
  shot 02_after_inapp_undo.png
  TITLE=$(current_title)
  cdiff=$(diff_px "$OUT_DIR/01_launch.png" "$OUT_DIR/02_after_inapp_undo.png" $((CX + 238)) $((CY + 64)) $((CX + 1418)) $((CY + 794)))
  if [ "$TITLE" = "Untitled — Excalidraw" ] && [ "${cdiff:-999999}" -lt 200 ]; then
    record_pass "2c. in-app Undo button removes rectangle (diag)" "title clean; canvas changed_px vs launch=$cdiff"
  else
    record_fail "2c. in-app Undo button removes rectangle (diag)" "title='$TITLE'; canvas changed_px vs launch=$cdiff"
  fi
  stop_app
fi

# ===========================================================================
# Session 2 — Case 3 (open via second instance), Case 4 (undo after open),
#             Case 5 (Save As), Case 7 (File menu + exports), Case 6 (close)
# ===========================================================================
if launch_session session2; then
  begin_rect
  draw_rect_rel 538 314 718 434
  sleep 1.0
  shot 03_before_open_dirty.png
  TITLE=$(current_title)

  second_instance "$FIXTURE" second_open.log
  if wait_modal 90; then
    shot 03_open_prompt.png
    record_info "3a. second instance while dirty shows prompt" "title='$(current_title)'"
    click_rel 785 469   # Don't Save
    if wait_title_exact "sample.excalidraw — Excalidraw" 80; then
      shot 03_sample_open.png
      bl=$(blue_px "$OUT_DIR/03_sample_open.png")
      if [ "${bl:-0}" -gt 5000 ]; then
        record_pass "3. Open fixture via second instance (Don't Save)" "title='$TITLE'; blue_px=$bl"
      else
        record_fail "3. Open fixture via second instance (Don't Save)" "title='$TITLE' but blue rectangle missing (blue_px=$bl)"
      fi
    else
      shot 03_sample_open.png
      record_fail "3. Open fixture via second instance (Don't Save)" "expected sample.excalidraw title, got '$TITLE'"
    fi

    # ---- Case 4a: Ctrl+Z once after drawing one new shape ----------------
    if [ -f "$OUT_DIR/03_sample_open.png" ]; then
      begin_rect
      draw_rect_rel 558 334 738 454
      sleep 1.0
      shot 04_before_ctrlz.png
      xdotool key --delay 80 ctrl+z
      sleep 1.5
      shot 04_after_ctrlz_once.png
      TITLE=$(current_title)
      d_before=$(diff_px "$OUT_DIR/04_before_ctrlz.png" "$OUT_DIR/04_after_ctrlz_once.png" $((CX + 238)) $((CY + 64)) $((CX + 1418)) $((CY + 794)))
      d_base=$(diff_px "$OUT_DIR/03_sample_open.png" "$OUT_DIR/04_after_ctrlz_once.png" $((CX + 238)) $((CY + 64)) $((CX + 1418)) $((CY + 794)))
      bl=$(blue_px "$OUT_DIR/04_after_ctrlz_once.png")
      record_info "4a-literal. blue after Ctrl+Z once" "blue_px=$bl (fixture blue present: $([ "${bl:-0}" -gt 5000 ] && echo yes || echo no))"
      if [ "$TITLE" = "sample.excalidraw — Excalidraw" ] && [ "${d_base:-999999}" -lt 200 ]; then
        record_pass "4a. Ctrl+Z once after open removes only new shape" "title clean; canvas diff vs sample=$d_base; blue_px=$bl"
      else
        record_fail "4a. Ctrl+Z once after open removes only new shape" "title='$TITLE'; diff vs before=$d_before; diff vs sample=$d_base; blue_px=$bl"
      fi

      # ---- Case 4b: one in-app Undo click ---------------------------------
      click_rel 159 834
      sleep 1.4
      shot 04_after_inapp_undo1.png
      TITLE=$(current_title)
      d_base=$(diff_px "$OUT_DIR/03_sample_open.png" "$OUT_DIR/04_after_inapp_undo1.png" $((CX + 238)) $((CY + 64)) $((CX + 1418)) $((CY + 794)))
      bl=$(blue_px "$OUT_DIR/04_after_inapp_undo1.png")
      if [ "$TITLE" = "sample.excalidraw — Excalidraw" ] && [ "${d_base:-999999}" -lt 200 ] && [ "${bl:-0}" -gt 5000 ]; then
        record_pass "4b. one effective Undo after open keeps loaded scene" "title clean; canvas diff vs sample=$d_base; blue_px=$bl"
      else
        record_fail "4b. one effective Undo after open keeps loaded scene" "title='$TITLE'; canvas diff vs sample=$d_base; blue_px=$bl"
      fi

      # ---- Case 5: Save As via Ctrl+Shift+S --------------------------------
      xdotool windowactivate --sync "$WID" 2>/dev/null || true
      sleep 0.3
      xdotool key --delay 80 ctrl+shift+s
      dlg=$(wait_window_named "Save Excalidraw scene" 80) || dlg=""
      if [ -n "$dlg" ]; then
        sleep 0.6
        xdotool windowactivate --sync "$dlg" 2>/dev/null || true
        sleep 0.4
        # Focus the Name entry of the centered GTK save dialog, then type an
        # absolute path outside tests/fixtures/.
        xdotool mousemove 700 170; sleep 0.2; xdotool click 1; sleep 0.25
        xdotool key ctrl+a; sleep 0.15
        xdotool type --delay 10 "$SAVE_JSON"; sleep 0.5
        shot 05_saveas_typed.png
        xdotool key Return
        wait_file "$SAVE_JSON" 80 || true
        wait_title_exact "live-saveas.excalidraw — Excalidraw" 60 || true
        sleep 0.5
        shot 05_after_saveas.png
        scene_info=""; scene_ok=0
        if [ -s "$SAVE_JSON" ]; then
          scene_info=$(helper scene "$SAVE_JSON" 2>&1) && scene_ok=1 || scene_ok=0
        fi
        fixture_sha_after="$(sha256sum "$FIXTURE" | awk '{print $1}')"
        if [ "$scene_ok" -eq 1 ] && [ "$TITLE" = "live-saveas.excalidraw — Excalidraw" ] && printf '%s' "$scene_info" | grep -q 'blue_bg=1' && [ "$fixture_sha_after" = "$FIXTURE_SHA_BEFORE" ]; then
          record_pass "5. Save As via Ctrl+Shift+S" "file valid ($scene_info); title='$TITLE'; fixture unchanged"
        else
          record_fail "5. Save As via Ctrl+Shift+S" "file_ok=$scene_ok [${scene_info:-missing file}]; title='$TITLE'; fixture_unchanged=$([ "$fixture_sha_after" = "$FIXTURE_SHA_BEFORE" ] && echo yes || echo no)"
        fi
      else
        shot 05_saveas_typed.png
        record_fail "5. Save As via Ctrl+Shift+S" "save dialog did not appear"
      fi

      # ---- Case 7: native File menu visibility + SVG/PNG export ------------
      xdotool windowactivate --sync "$WID" 2>/dev/null || true
      sleep 0.3
      mdiff=$(open_file_menu 07_file_menu_open); menu_rc=$?
      shot 07_file_menu_open.png
      if [ "$menu_rc" -eq 0 ] && [ "${mdiff:-0}" -gt 800 ]; then
        record_pass "7a. Native File menu opens" "menu-overlay changed_px=$mdiff"
      else
        record_fail "7a. Native File menu opens" "menu-overlay changed_px=$mdiff"
      fi
      hclick_rel 73 158   # Export as SVG…
      if do_export_dialog "Export as SVG" "$SAVE_SVG"; then
        svg_info=$(helper svg "$SAVE_SVG" 2>&1); svg_rc=$?
        if [ "$svg_rc" -eq 0 ] && grep -qi '#a5d8ff' "$SAVE_SVG"; then
          record_pass "7b. Export as SVG" "$svg_info; fixture blue fill present"
        else
          record_fail "7b. Export as SVG" "rc=$svg_rc [$svg_info]; blue fill=$(grep -ci '#a5d8ff' "$SAVE_SVG" 2>/dev/null || echo 0)"
        fi
      else
        record_fail "7b. Export as SVG" "export dialog did not save $SAVE_SVG"
      fi
      shot 07_after_svg_export.png
      sleep 0.8

      # Make sure the SVG dialog window is gone before reopening File.
      for _ in $(seq 1 20); do
        [ -z "$(wait_window_named "Export as SVG" 1 2>/dev/null || true)" ] && break
        sleep 0.2
      done
      pmdiff=$(open_file_menu 07b_file_menu_open); pmenu_rc=$?
      if [ "$pmenu_rc" -eq 0 ]; then
        hclick_rel 73 134   # Export as PNG…
      else
        record_info "7c-pre. File menu reopen before PNG" "menu did not open (changed_px=$pmdiff)"
      fi
      if do_export_dialog "Export as PNG" "$SAVE_PNG"; then
        png_info=$(helper png "$SAVE_PNG" 2>&1); png_rc=$?
        png_blue=$(blue_px "$SAVE_PNG")
        if [ "$png_rc" -eq 0 ] && [ "${png_blue:-0}" -gt 5000 ]; then
          record_pass "7c. Export as PNG" "$png_info; blue_px=$png_blue"
        else
          record_fail "7c. Export as PNG" "rc=$png_rc [$png_info]; blue_px=$png_blue"
        fi
      else
        record_fail "7c. Export as PNG" "export dialog did not save $SAVE_PNG"
      fi
      shot 07_after_png_export.png

      # ---- Case 4c: extra Undo after open/save must not corrupt scene -----
      xdotool windowactivate --sync "$WID" 2>/dev/null || true
      # Let the "Exported PNG…" toast auto-dismiss so it cannot leak into the
      # before/after crop and create a false failure.
      sleep 2.3
      shot 04c_before_extra_undo.png
      click_rel 159 834   # in-app Undo button
      sleep 1.5
      shot 04c_after_extra_undo.png
      TITLE=$(current_title)
      # Bottom crop stops above the toast/tooltip band so transient UI cannot
      # be mistaken for a scene change.
      d_extra=$(diff_px "$OUT_DIR/04c_before_extra_undo.png" "$OUT_DIR/04c_after_extra_undo.png" $((CX + 238)) $((CY + 64)) $((CX + 1418)) $((CY + 650)))
      bl=$(blue_px "$OUT_DIR/04c_after_extra_undo.png")
      if [ "$TITLE" = "live-saveas.excalidraw — Excalidraw" ] && [ "${d_extra:-999999}" -lt 200 ] && [ "${bl:-0}" -gt 5000 ]; then
        record_pass "4c. extra Undo after open/save cannot alter loaded scene" "no visible change; canvas diff=$d_extra; blue_px=$bl"
      else
        record_fail "4c. extra Undo after open/save cannot alter loaded scene" "stale history changed scene: title='$TITLE'; canvas diff=$d_extra; blue_px=$bl"
      fi

      # ---- Case 6: closing a saved document flushes autosave and closes -----
      xdotool windowactivate --sync "$WID" 2>/dev/null || true
      sleep 0.3
      scene_before=$(helper scene "$SAVE_JSON" 2>&1) || true
      if ! is_dirty_title; then
        begin_rect
        draw_rect_rel 568 374 728 474
        sleep 1.0
      fi
      shot 06_dirty_before_close.png
      TITLE=$(current_title)
      click_rel 11 -39   # xfwm4 title-bar close button
      sleep 2.5
      shot 06_after_close_autosave.png
      alive=0
      if [ -n "$WID" ] && xdotool getwindowname "$WID" >/dev/null 2>&1; then alive=1; fi
      scene_after=$(helper scene "$SAVE_JSON" 2>&1) || true
      if [ "$alive" -eq 0 ] && printf '%s' "$scene_after" | grep -q 'elements=2'; then
        record_pass "6. Close flushes autosave and closes saved document" "closed without prompt; before=[$scene_before]; after=[$scene_after]"
      else
        record_fail "6. Close flushes autosave and closes saved document" "alive=$alive; title='$(current_title)'; before=[$scene_before]; after=[$scene_after]"
      fi
    fi
  else
    shot 03_open_prompt.png
    record_fail "3. Open fixture via second instance (Don't Save)" "unsaved prompt did not appear within 18s; title='$(current_title)'"
  fi
  stop_app
fi

# ===========================================================================
# Session E1 — immediate edit then close (inside the dirty-debounce window)
# ===========================================================================
if launch_session session_e1; then
  xdotool windowactivate --sync "$WID" 2>/dev/null || true
  sleep 0.25
  click_rel 818 544
  xdotool key r
  sleep 0.3
  xdotool mousemove $((CX + 538)) $((CY + 314)) sleep 0.05 mousedown 1 sleep 0.08 \
    mousemove $((CX + 620)) $((CY + 370)) sleep 0.04 mousemove $((CX + 700)) $((CY + 424)) sleep 0.04 \
    mouseup 1 sleep 0.02 mousemove $((CX + 11)) $((CY - 39)) sleep 0.02 click 1
  sleep 1.3
  shot E1_immediate_close.png
  TITLE=$(current_title); alive=0
  if [ -n "$WID" ] && xdotool getwindowname "$WID" >/dev/null 2>&1; then alive=1; fi
  # xfwm occasionally drops the title-bar close click right after a drag.
  # Retry once only when the window is still alive and no dialog appeared.
  if [ "$alive" -eq 1 ] && ! modal_in_shot "$OUT_DIR/E1_immediate_close.png"; then
    xdotool mousemove $((CX + 11)) $((CY - 39)); sleep 0.1; xdotool click 1
    sleep 1.0
    shot E1_immediate_close.png
    TITLE=$(current_title)
    if [ -n "$WID" ] && xdotool getwindowname "$WID" >/dev/null 2>&1; then alive=1; else alive=0; fi
  fi
  if [ "$alive" -eq 1 ] && modal_in_shot "$OUT_DIR/E1_immediate_close.png"; then
    record_pass "E1. Immediate edit then close shows unsaved prompt" "dialog visible; title='$TITLE'"
    click_rel 683 482   # Cancel
    sleep 0.9
    shot E1_after_cancel.png
  elif [ "$alive" -eq 0 ]; then
    record_fail "E1. Immediate edit then close shows unsaved prompt" "window closed without any prompt (unsaved edit lost)"
  else
    record_fail "E1. Immediate edit then close shows unsaved prompt" "no dialog after immediate close; title='$TITLE'"
  fi
  stop_app
fi

# ===========================================================================
# Session E2 — immediate edit then Ctrl+N (File > New)
# ===========================================================================
if launch_session session_e2; then
  xdotool windowactivate --sync "$WID" 2>/dev/null || true
  sleep 0.25
  click_rel 818 544
  xdotool key r
  sleep 0.3
  xdotool mousemove $((CX + 538)) $((CY + 314)) sleep 0.05 mousedown 1 sleep 0.08 \
    mousemove $((CX + 620)) $((CY + 370)) sleep 0.04 mousemove $((CX + 700)) $((CY + 424)) sleep 0.04 \
    mouseup 1 sleep 0.02 key ctrl+n
  sleep 1.4
  shot E2_immediate_new.png
  TITLE=$(current_title); alive=0
  if [ -n "$WID" ] && xdotool getwindowname "$WID" >/dev/null 2>&1; then alive=1; fi
  if [ "$alive" -eq 1 ] && modal_in_shot "$OUT_DIR/E2_immediate_new.png"; then
    record_pass "E2. Immediate edit then Ctrl+N shows unsaved prompt" "dialog visible; title='$TITLE'"
    click_rel 683 482   # Cancel
    sleep 0.9
    shot E2_after_cancel.png
    TITLE2=$(current_title)
    record_info "E2-after-cancel" "title='$TITLE2' (shape should still be present)"
  else
    record_fail "E2. Immediate edit then Ctrl+N shows unsaved prompt" "no dialog; title='$TITLE' (New replaced the edited document?)"
  fi
  stop_app
fi

# ===========================================================================
# Session E3 — second open queued while an unsaved prompt is already up
# ===========================================================================
if launch_session session_e3; then
  begin_rect
  draw_rect_rel 538 314 718 434
  sleep 1.0
  TITLE=$(current_title)
  record_info "E3-setup" "dirty untitled doc: title='$TITLE'"
  second_instance "$FIXTURE" second_open_1.log
  if wait_modal 90; then
    shot E3_prompt_with_sample.png
    record_info "E3a. first queued open shows unsaved prompt" "title='$(current_title)'"
    second_instance "$QUEUED_FIXTURE" second_open_2.log
    sleep 3.2
    shot E3_while_queued.png
    record_info "E3b. second open requested while prompt is up" "title='$(current_title)'"
    click_rel 785 469   # Don't Save
    if wait_title_exact "queued-red.excalidraw — Excalidraw" 80; then
      sleep 0.6
      shot E3_after_discard.png
      bl=$(blue_px "$OUT_DIR/E3_after_discard.png"); rd=$(red_px "$OUT_DIR/E3_after_discard.png")
      if [ "${rd:-0}" -gt 5000 ] && [ "${bl:-0}" -lt 1000 ]; then
        record_pass "E3. Open queued during unsaved prompt (newest wins)" "Don't Save -> queued-red opened; red_px=$rd; blue_px=$bl"
      else
        record_fail "E3. Open queued during unsaved prompt (newest wins)" "title='$TITLE' but red_px=$rd blue_px=$bl"
      fi
    else
      shot E3_after_discard.png
      bl=$(blue_px "$OUT_DIR/E3_after_discard.png"); rd=$(red_px "$OUT_DIR/E3_after_discard.png")
      record_fail "E3. Open queued during unsaved prompt (newest wins)" "expected queued-red.excalidraw title, got '$TITLE'; red_px=$rd; blue_px=$bl"
    fi
  else
    shot E3_prompt_with_sample.png
    record_fail "E3. Open queued during unsaved prompt (newest wins)" "initial unsaved prompt did not appear"
  fi
  stop_app
fi

# ===========================================================================
# Session SAVE — plain Ctrl+S on a new document must use the native save path
# ===========================================================================
SAVE_CTRL_JSON="$SAVE_DIR/ctrl-save.excalidraw"
if launch_session session_save; then
  begin_rect
  draw_rect_rel 518 294 678 394
  sleep 1.0
  xdotool windowactivate --sync "$WID" 2>/dev/null || true
  sleep 0.3
  xdotool key --delay 80 ctrl+s
  dlg=$(wait_window_named "Save Excalidraw scene" 80) || dlg=""
  if [ -n "$dlg" ]; then
    sleep 0.6
    xdotool windowactivate --sync "$dlg" 2>/dev/null || true
    sleep 0.4
    xdotool mousemove 700 170; sleep 0.2; xdotool click 1; sleep 0.25
    xdotool key ctrl+a; sleep 0.15
    xdotool type --delay 10 "$SAVE_CTRL_JSON"; sleep 0.5
    xdotool key Return
    wait_file "$SAVE_CTRL_JSON" 80 || true
    wait_title_exact "ctrl-save.excalidraw — Excalidraw" 60 || true
    sleep 0.5
    shot 08_ctrl_s_saved.png
    TITLE=$(current_title)
    scene_info=""; scene_ok=0
    if [ -s "$SAVE_CTRL_JSON" ]; then
      scene_info=$(helper scene "$SAVE_CTRL_JSON" 2>&1) && scene_ok=1 || scene_ok=0
    fi
    if [ "$scene_ok" -eq 1 ] && [ "$TITLE" = "ctrl-save.excalidraw — Excalidraw" ]; then
      record_pass "8. Ctrl+S saves new document; title updates" "file valid ($scene_info); title='$TITLE'"
    else
      record_fail "8. Ctrl+S saves new document; title updates" "file_ok=$scene_ok [${scene_info:-missing file}]; title='$TITLE'"
    fi

    # ---- Case 9: autosave writes the saved file ~1.5 s after an edit -----
    if [ -f "$SAVE_CTRL_JSON" ]; then
      m_before=$(stat -c %Y "$SAVE_CTRL_JSON")
      bak_before=no; [ -e "$SAVE_CTRL_JSON.bak" ] && bak_before=yes
      xdotool windowactivate --sync "$WID" 2>/dev/null || true
      sleep 0.3
      begin_rect
      draw_rect_rel 560 500 760 630
      sleep 0.7
      title_dirty=$(current_title)
      sleep 4.0
      shot 09_autosaved.png
      TITLE_AUTO=$(current_title)
      info_auto=$(helper scene "$SAVE_CTRL_JSON" 2>&1) || true
      m_after=$(stat -c %Y "$SAVE_CTRL_JSON")
      bak_after=no; [ -e "$SAVE_CTRL_JSON.bak" ] && bak_after=yes
      if [ "$TITLE_AUTO" = "ctrl-save.excalidraw — Excalidraw" ] && printf '%s' "$info_auto" | grep -q 'elements=2' && [ "$m_after" -gt "$m_before" ] && [ "$bak_after" = "$bak_before" ]; then
        record_pass "9. Autosave writes saved file and clears dirty title" "title_after_draw='$title_dirty'; title_after_autosave='$TITLE_AUTO'; $info_auto; mtime $m_before->$m_after; bak=$bak_after"
      else
        record_fail "9. Autosave writes saved file and clears dirty title" "title_after_draw='$title_dirty'; title_after='$TITLE_AUTO'; $info_auto; mtime=$m_before->$m_after; bak=$bak_before->$bak_after"
      fi
    fi
  else
    shot 08_ctrl_s_no_dialog.png
    record_fail "8. Ctrl+S saves new document; title updates" "native Save dialog did not appear"
  fi
  stop_app
fi

# ---------------------------------------------------------------------------
fixture_sha_final="$(sha256sum "$FIXTURE" | awk '{print $1}')"
if [ "$fixture_sha_final" = "$FIXTURE_SHA_BEFORE" ]; then
  record_pass "Fixture integrity" "tests/fixtures/sample.excalidraw sha256 unchanged ($fixture_sha_final)"
else
  record_fail "Fixture integrity" "tests/fixtures/sample.excalidraw CHANGED: $FIXTURE_SHA_BEFORE -> $fixture_sha_final"
fi
rm -f "$OUT_DIR/tmp_probe.png"

echo
echo "=== SUMMARY: $PASSES passed, $FAILS failed ===" | tee -a "$RESULTS"
echo "AppImage SHA-256: $(sha256sum "$APPIMAGE" | awk '{print $1}')"
echo "Finished: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Screenshots/results: $OUT_DIR"
echo "Saved scene/exports: $SAVE_DIR"
[ "$FAILS" -eq 0 ]
