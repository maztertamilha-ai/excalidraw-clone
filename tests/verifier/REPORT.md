# Independent Verification Report — Excalidraw Desktop

- Verified: 2026-12-27 08:52–08:58 UTC
- Verifier: independent subagent (read-only; only `tests/verifier/` written)
- Environment: Linux x86_64; Node v24.24.0; pnpm 12.15.0; cargo 1.99.0
- Scope: `app/` source, `dist/linux/` artifacts, `.github/workflows/windows.yml`

## Verdict

Local checks and Linux artifacts **pass**. Source review found **1 high-severity
data-integrity bug** (Excalidraw undo history is never reset when a scene is
loaded/replaced) and **3 medium flow bugs**. The Windows build was reviewed
statically only — it was not executed (no network/CI run from this verifier).

## 1. Executed checks

| Check | Command | Result |
| --- | --- | --- |
| Unit tests | `cd app && pnpm test` | **PASS** — exit 0. `Test Files  1 passed (1)`; `Tests  20 passed (20)`; duration 492 ms (Vitest 3.2.7). |
| Frontend build | `cd app && pnpm build` | **PASS** — exit 0. `[fonts] Copied 234 font files … to app/public/fonts`; both `tsc --noEmit` passes clean; Vite 6.4.6 `✓ 1836 modules transformed`, `✓ built in 13.97s`. Only warning: chunks >500 kB. |
| Rust tests | `cd app/src-tauri && CARGO_HOME="$PWD/../../.cache/cargo-home" CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0 cargo test` | **PASS** — exit 0. `Finished test profile … in 58.77s`; `test result: ok. 39 passed; 0 failed; 0 ignored` (+ 0 main tests, 0 doc-tests). |
| Lockfile (static) | inspect `app/pnpm-lock.yaml` vs `app/package.json` | **PASS (static only)** — 3963 lines; `.` importer lists all 6 deps + 7 devDeps with specifiers matching `package.json`; `@excalidraw/excalidraw@0.18.1` resolved. `--frozen-lockfile` was **not** executed (no installs allowed). |
| Artifact freshness | `find app/src app/src-tauri/src … -newer dist/linux/*.deb` | **PASS** — no source/config newer than the artifacts (artifacts 08:50:30; `App.tsx` 08:14, `lib.rs` 08:06, lockfile 08:40, workflow 08:02). |

## 2. Artifacts (`dist/linux/`)

| File | Size | SHA-256 |
| --- | --- | --- |
| `Excalidraw_0.1.0_amd64.AppImage` | 110,766,584 bytes | `8adde8275a535d08e8c3a736791c9a8f90b098fdf5cc8666dd3a5b80f04e0a8e` |
| `Excalidraw_0.1.0_amd64.deb` | 19,685,426 bytes | `67d8b2295a2900071982f9d27a40c28e436110818e9313c62f4b6eb80ffc953d` |

- AppImage: ELF 64-bit LSB pie executable, x86-64, executable bit set.
  `--appimage-version` → `AppImage runtime version: https://github.com/AppImage/type2-runtime/commit/fedfad5` (exit 0).
- `.deb` control (`dpkg-deb -I`): `Package: excalidraw`, `Version: 0.1.0`,
  `Architecture: amd64`, `Installed-Size: 26231`,
  `Depends: libwebkit2gtk-4.1-0, libgtk-3-0`.
- `.deb` contents: `/usr/bin/excalidraw-desktop` (26,594,208 bytes), icons, and
  `/usr/share/applications/Excalidraw.desktop`; `Exec=excalidraw-desktop %F`,
  `MimeType=application/x-excalidraw` (file association present).
- Offline assets in the build: `app/dist/fonts/` contains all 234 font files;
  built index sets `EXCALIDRAW_ASSET_PATH=new URL("./",window.location.href).href`;
  no `unpkg` reference in built JS.

## 3. Issues (ranked)

### HIGH

1. **Undo history is not reset when a scene is loaded or created — first undo can wipe the loaded document.**
   `app/src/App.tsx:361-376` (`applyScene` calls `api.updateScene({elements, files, appState})`
   with no `captureUpdate`, and `api.history.clear()` is never called).
   In the installed `@excalidraw/excalidraw@0.18.1` source
   (`app/node_modules/@excalidraw/excalidraw/dist/dev/index.js`, `updateScene` ~847501; also
   minified `dist/prod/index.js`), `store.captureIncrement` / `store.updateSnapshot` run only
   when `captureUpdate` is supplied; `ExcalidrawImperativeAPI.history` exposes only
   `{ clear }` (`dist/types/excalidraw/types.d.ts:608-609`). Consequence: after
   `applyScene`, Excalidraw's history store snapshot and undo stack still describe the
   previous document. Example: open file B (snapshot still empty/previous file), draw one
   shape, press Ctrl+Z → undo removes the whole loaded file (reverts to prior snapshot),
   not just the last shape; after later edits undo can re-inject elements from the
   previously open file. Saving after such an undo overwrites the file (a `.bak` is kept).
   Fix direction: call `api.history.clear()` and pass
   `captureUpdate: CaptureUpdateAction.NEVER` (`CaptureUpdateAction` is exported from the
   package, `dist/types/excalidraw/index.d.ts:23`) so the loaded scene becomes the new
   baseline. Established by source inspection; not reproduced in a live window.

### MEDIUM

2. **Unsaved-changes prompt can be skipped for edits made in the last 250 ms before close/new/open.**
   Dirty state is only set by the debounced check in `app/src/App.tsx:297-310`
   (`DIRTY_CHECK_DELAY_MS = 250`), while close/open/new guards read `dirtyRef` directly
   (`App.tsx:422-423`, `732`, `917-918`). Scenario: clean document, draw/move something,
   then immediately click X / Alt+F4 / Ctrl+O / Ctrl+N within 250 ms → `dirtyRef` is still
   false, so the window closes or the scene is replaced with no prompt. Autosave has not
   run either (250 + 1200 ms). Fix direction: compute the fingerprint synchronously inside
   the close/new/open guards (and before saving after such edits).

3. **Second-instance / drag-drop open requests are ignored when another action is in flight, with no retry.**
   `openPendingFile` (`App.tsx:772-776`) returns while `actionRef.current` is true without
   consuming the request; the Rust side emits `open-file` only once per second launch
   (`src-tauri/src/lib.rs:78-82`), and `PendingOpen` holds a single slot that a newer
   request overwrites (`lib.rs:57-66`). The drop handler (`App.tsx:907-915`) similarly calls
   `openPath`, which bails out at `App.tsx:532` when busy. Scenario: double-click an
   associated `.excalidraw` file in Explorer (or drop one) while an unsaved-changes prompt
   or open/save dialog is showing → the file is never opened after the prompt resolves.
   Startup ordering (pending consumed at bootstrap) is handled; the busy-state retry is not.

4. **Recovery prompt does not gate native menu actions or open events.**
   While the recovery dialog is visible (`App.tsx:993-1012`), `File > New/Open/Recent` and
   `open-file` events still run (menu handler `App.tsx:842-899` checks only `apiRef`), and
   `openPendingFile` is not gated by `recoveryOpen` (`App.tsx:772-776`). An opened file is
   applied underneath the still-visible dialog; when the user then picks **Restore**
   (`App.tsx:815-828`, which applies `pendingRecoveryRef` regardless of the newer document)
   or **Discard** (blank scene), the just-opened document is replaced and its autosave was
   already cleared. No on-disk data is touched, but the session state is wrong/confusing.

### LOW

5. **Portable zip listed in the plan is not produced.** `memory/PLAN.md` phase 5 asks for
   "Windows `.msi` / NSIS `.exe` + portable zip"; `.github/workflows/windows.yml:43-54`
   uploads only MSI + NSIS. (`app/README.md` matches the workflow, so plan/implementation
   disagree.)
6. **CI pnpm is not pinned to the lockfile producer.** `windows.yml:21-25` sets
   `version: 12`; `package.json` is under `app/`, so `pnpm/action-setup` cannot read
   `packageManager: pnpm@12.15.0` unless `package_json_file: app/package.json` is added
   (and then the `version` input must be removed to avoid its "multiple versions" error).
   Installs latest 12.x instead of 12.15.0 — low drift risk.
7. **Autosave failures are only logged.** `flushAutosave` catches and `console.warn`s
   (`App.tsx:276-277`); a scene over the 50 MB cap (`scene.rs:20`, checked at
   `scene.rs:68-80`) cannot autosave, and there is no user-facing warning (Save does show
   a toast). Large embedded-image scenes can reach this cap.
8. **Scene structure validation is shallow.** Rust accepts any JSON array for `elements`
   (`scene.rs:78`); the frontend only requires each element to be an object
   (`scene.ts:58-77`). An element `{}` passes and is handed to Excalidraw's `restoreElement`;
   behavior on such malformed-but-valid files is not tested. Corrupt JSON and wrong
   envelope are handled correctly.
9. **Windows-only logic is never tested in CI.** The workflow runs neither `cargo test` nor
   `pnpm test`; `#[cfg(windows)]` tests in `recent.rs` and Windows branches of
   `resolve_scene_arg` only execute on a Windows runner.
10. **Unmodified editor menu still exposes browser flows.** The Excalidraw hamburger still
    offers its own Open/Save/Export and "Live collaboration". CSP (`default-src 'self'`)
    blocks external collaboration/network requests (no leak), but the collaboration UI can
    fail visibly; built-in Open/Save bypass the native dialogs. Documented as a
    design choice ("editor is unmodified"); noted as a v1 scope/UX gap.
11. **Docs/packaging polish:** root `README.md` still says the scaffold has not been
    created; the generated `.desktop` entry has `Categories=` empty; `.deb` filename
    timestamp vs source is fresh; AppImage does not register the `.excalidraw` MIME type by
    itself (Windows-focused, so acceptable).

## 4. Code review coverage (no issues found in these areas)

- **Atomic writes:** `commands/mod.rs:30-84` — same-directory temp file, `create_new`,
  `write_all`, `sync_all`, rename, temp cleanup on failure; backup `<file>.bak` made before
  the rename; rejected payloads leave file + backup untouched. Only nits: no parent-dir
  fsync, `.bak` copy is not itself atomic, and symlink targets are replaced by the rename.
- **Dirty tracking/autosave:** fingerprint covers elements/files/viewBackgroundColor;
  UI-only changes excluded; serialized autosave is valid-scene-checked; clear-on-clean,
  clear-on-save, recovery restore/discard paths are coherent (apart from items 2 and 7).
- **Save/open/new flows:** parse-before-prompt avoids discarding work on an invalid file;
  edits during a save dialog keep the title dirty; cancelled/failed saves abort close/open.
- **Recent files:** 10-entry cap, dedupe/move-to-front, missing-file pruning, Windows
  case-insensitive + verbatim-prefix normalization, atomic store, corrupt file tolerated.
- **PNG/SVG export:** uses Excalidraw's `exportToBlob`/`exportToSvg`, rejects empty
  canvases, theme-aware dark export flag, base64 with 200 MB decoded cap, atomic write;
  export paths get the right extension. (Not exercised in a live window.)
- **Single instance/file association/paths:** plugin registered first; pending-open state
  survives early events; case-insensitive `.excalidraw` matching; Windows separators and
  verbatim paths handled; `.deb` association verified.
- **CSP/offline:** `script-src 'self'`; local fonts via `EXCALIDRAW_ASSET_PATH`; font/files
  copied into `dist`; no unpkg in bundle; opener capability (`opener:default`) includes
  `allow-open-url`; dialog default includes open/save; `core:window:allow-close` and
  `allow-destroy` present.
- **Windows workflow (static):** workflow_dispatch only; `windows-latest`; working dir
  `app`; lockfile present; fonts postinstall path `../scripts/...` resolves when the
  project folder is the repo root; icon generation before build; Cargo target dir
  `../../.cache/cargo-target` matches the primary artifact glob; Tauri platform config
  `targets: ["nsis","msi"]`. Repo-root assumption is required and documented.

## 5. Not verified

- Windows build/installers (MSI/NSIS), icon generation on Windows, file-association
  registration, WebView2 behavior, real Windows path handling, and GitHub Actions run —
  no network/git/CI execution here.
- Live-window re-test of: undo/redo after opening (finding 1), PNG/SVG export end-to-end,
  autosave crash recovery UI, second-instance/drag-drop flows (findings 3–4),
  window-state restore, theme switching, HiDPI, and an OS-level network audit (only
  static bundle/CSP inspection was possible).
- `pnpm install --frozen-lockfile` on a clean checkout (no installs allowed).
