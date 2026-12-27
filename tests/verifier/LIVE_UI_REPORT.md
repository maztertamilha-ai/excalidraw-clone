# Live UI test report — Excalidraw Desktop 0.1.0

Final artifact: `dist/linux/Excalidraw_0.1.0_amd64.AppImage`
SHA-256: `5a41c8fc53cbf8e062b680ee13ec85a1da9fdd0014a8cacf35644a2f53e5039d`
Date: 2026-12-27 09:59 UTC
Harness: `tests/e2e/live-ui.sh` (private Xvfb 1600x1000 + xfwm4 + D-Bus per run)

## Result: 17 passed, 0 failed

| Check | Result |
| --- | --- |
| 1. Launch: title + Excalidraw UI | PASS |
| 2a. Draw rectangle: property panel | PASS |
| 2b. Ctrl+Z removes rectangle | PASS |
| 2c. In-app Undo button | PASS |
| 3. Open fixture via second instance + unsaved prompt | PASS |
| 4a. Ctrl+Z after open removes only new shape | PASS |
| 4b. Undo after open keeps loaded scene | PASS |
| 4c. Extra Undo after save cannot alter scene | PASS |
| 5. Save As (valid .excalidraw, fixture untouched) | PASS |
| 6. Unsaved close prompts; Cancel keeps document | PASS |
| 7a. Native File menu opens | PASS |
| 7b. Export SVG | PASS |
| 7c. Export PNG | PASS |
| E1. Immediate edit + close prompts | PASS |
| E2. Immediate edit + Ctrl+N prompts | PASS |
| E3. Open queued during unsaved prompt (newest wins) | PASS |
| Fixture integrity (sha256 unchanged) | PASS |

Full output: `tests/e2e/artifacts/live-ui-final3/results.txt`
Screenshots: `tests/e2e/artifacts/live-ui-final3/`
Saved scene/exports: `tests/verifier/live-ui-final3/`

## Pre-fix baseline (for comparison)

`tests/e2e/artifacts/live-ui-pre-fix/results.txt` showed failures for:
Ctrl+Z (Edit-menu interception / stale undo), undo-after-open (stale history),
immediate close and immediate Ctrl+N prompts (dirty-debounce gap), and extra Undo
after save. These drove the fixes listed in `memory/STATUS.md`.

## Notes

- The tester subagent (`excal-tester`) built the harness and ran the pre-fix baseline;
  its 30-minute limit expired before the fixed-build report. Main completed the
  fixed-build reruns and corrected two test assertions (2b comparison target and
  Case 6 Cancel via Escape) that were testing-harness issues, not product behavior.
- Not covered by this live harness: recovery-dialog gating (couldn't seed an autosave
  without touching real profile state), zoom-to-fit animation, Windows installer run.
- Manual check after the final build: View → Zoom In changed zoom from 100% to 110%.
