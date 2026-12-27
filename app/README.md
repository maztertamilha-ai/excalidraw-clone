# Excalidraw Desktop — app

A Tauri 2 desktop shell around the official open-source
[`@excalidraw/excalidraw`](https://github.com/excalidraw/excalidraw) **0.18.1** editor
(React 19 + Vite + TypeScript). Windows is the primary target; Linux is used for local
development, testing, and packaging.

The editor UI is the unmodified Excalidraw component, filling the whole window. The
desktop features live in a native menu, native dialogs, and small app-owned overlays
(unsaved-changes prompt, recovery prompt, recent files, about, toasts).

## Requirements

- Node.js 24 (22+ should work) and pnpm 12 (`packageManager` is pinned to `pnpm@12.15.0`)
- Rust stable (Tauri 2 MSRV 1.77.2+) with `cargo`
- **Windows:** WebView2 runtime (preinstalled on Windows 10/11) and the MSVC build tools
  (provided by `windows-latest` in CI)
- **Linux (dev/test):** Tauri 2 system dependencies — on Debian/Ubuntu:
  `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
  (AppImage/deb bundling also needs the usual Tauri bundler tools)

## First-time setup (after dependencies are allowed to be installed)

Run from `app/`:

```bash
pnpm install                              # also copies Excalidraw fonts into public/fonts
pnpm tauri icon src-tauri/icons/icon.svg  # REQUIRED once: generates binary icons (not committed)
pnpm test                                 # Vitest unit tests for pure helpers
```

`pnpm tauri icon` writes `src-tauri/icons/{32x32.png,128x128.png,128x128@2x.png,icon.icns,icon.ico,...}`.
`tauri build` (and `cargo test` in `src-tauri`) compile `tauri::generate_context!()`, which
embeds these icons, so the build fails until they exist. `icon.svg` is the source of truth.

`pnpm-lock.yaml` is committed and the Windows workflow installs with
`pnpm install --frozen-lockfile` using pnpm 12.15.0. Regenerate the lockfile with
`pnpm install` whenever `package.json` changes, and keep the workflow's pnpm version
(`12.15.0`) in sync with `packageManager` in `package.json`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Copies fonts, starts Vite on `http://localhost:1420` (plain-browser preview of the editor). |
| `pnpm tauri dev` | Launches the real desktop window with hot reload. |
| `pnpm build` | Copies fonts, type-checks (`tsc --noEmit` for `src` and for the config files), builds `dist/`. |
| `pnpm tauri build` | Runs `pnpm build` then bundles the app (Windows: NSIS + MSI; Linux: AppImage + deb). |
| `pnpm test` | Runs Vitest (`src/**/*.test.ts`). |
| `pnpm fonts` | Re-copies Excalidraw fonts into `public/fonts` (fails loudly if missing). |
| `pnpm icon` | Regenerates the binary icon set from `src-tauri/icons/icon.svg`. |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Runs Rust unit tests (scene/recent/export/atomic-write/argument logic). |

### Offline guarantees

- **Fonts:** Excalidraw 0.18 fetches fonts from `${window.EXCALIDRAW_ASSET_PATH}fonts/...`.
  `src/main.tsx` sets that global to the local asset root before dynamically importing the
  editor, and `scripts/copy-excalidraw-fonts.mjs` copies the package's font files to
  `public/fonts` on install/dev/build. No unpkg/CDN requests are made.
- **No telemetry or network code.** The only outbound action is opening
  `https://github.com/excalidraw/excalidraw` in the user's browser when Help → Excalidraw on
  GitHub is clicked.
- **CSP** in `tauri.conf.json` allows only `'self'`, `data:`/`blob:` images, local fonts,
  inline styles (needed by Excalidraw), and Tauri IPC (`ipc:` / `http://ipc.localhost`).
- **Browser dev fallback:** in a plain browser (`pnpm dev`) the Excalidraw editor works with
  its own UI, but file management, recent files, autosave, exports, and the native menu are
  desktop-only and simply no-op/alert.

## Features → where they live

| Feature | Files |
| --- | --- |
| Full-window Excalidraw 0.18.1 host, theme prop, API/type re-exports | `src/ExcalidrawHost.tsx`, `src/styles.css` |
| Asset base for local fonts + app mount | `src/main.tsx`, `src/vite-env.d.ts` |
| Boot flow, dirty tracking, autosave, recovery, save/open/new, recent, exports, close prompt, title | `src/App.tsx` |
| Pure helpers (scene parsing/sanitizing, titles, paths, base64) + tests | `src/desktop/scene.ts`, `src/desktop/scene.test.ts` |
| Tauri IPC, dialogs, events, opener, drag-drop, close request | `src/desktop/bridge.ts` |
| Overlays (Save / Don't Save / Cancel, recovery, recent, about, toast) | `src/overlays.tsx` |
| Native menu (File/View/Help); no Edit menu, so Excalidraw keeps Ctrl+Z/Ctrl+Y natively; View commands call the Excalidraw API | `src-tauri/src/menu.rs`, `src/App.tsx` |
| Single instance + startup `.excalidraw` argument + `open-file` event + window title command | `src-tauri/src/lib.rs` |
| Scene read/write (atomic + `.bak`, 50 MB / JSON validation) and autosave read/write/clear | `src-tauri/src/commands/scene.rs` |
| Recent files (`recent.json` in app config dir, cap 10, dedupe, skip missing) | `src-tauri/src/commands/recent.rs` |
| PNG/SVG base64 export writer (200 MB decoded cap, atomic) | `src-tauri/src/commands/export.rs` |
| Shared atomic write helper, timestamps, Rust test temp dirs | `src-tauri/src/commands/mod.rs` |
| Native config (window, CSP, file associations, icons), capabilities, bundle targets | `src-tauri/tauri.conf.json`, `src-tauri/tauri.windows.conf.json`, `src-tauri/tauri.linux.conf.json`, `src-tauri/capabilities/default.json` |
| Project-local Cargo target dir | `src-tauri/.cargo/config.toml` (`../../.cache/cargo-target`) |
| App icon source (SVG) | `src-tauri/icons/icon.svg` |
| Offline font copy step | `../scripts/copy-excalidraw-fonts.mjs`, `public/README.md` |
| Windows CI (manual trigger; MSI, NSIS and portable zip artifacts) | `../.github/workflows/windows.yml` |

## Behaviour notes

- **Window title:** `Untitled — Excalidraw`, or `<file name> — Excalidraw` once a file is
  open/saved; a leading `● ` is added while the document has unsaved changes.
- **Dirty tracking** compares a fingerprint of the document **content** (elements, embedded
  files, canvas background). Panning, zooming, selecting, or changing the active colour do
  not mark the document dirty. The prompt appears on New, Open, window close, and File → Exit.
  The guards (close/new/open/beforeunload) also run a synchronous fingerprint check in
  addition to the 250 ms debounced dirty flag, so an edit made immediately before closing or
  opening still triggers the prompt.
- **Undo history** starts fresh for every loaded, new, or recovered scene: `history.clear()`
  runs and the scene is applied with `captureUpdate: NEVER`, making the loaded document the
  undo baseline. After opening file B, the first undo only reverts the edit made since
  opening B.
- **Save** writes atomically (temp file in the same folder → fsync → rename) and keeps the
  previous version as `<file>.bak`. `read_scene` / `write_scene` reject files over 50 MB,
  invalid JSON, JSON that is not an Excalidraw scene, and elements that are not objects with
  non-empty string `id` and `type` (unknown element type names are allowed). Oversized files
  are rejected from metadata before they are read; every payload is validated before writing.
- **Autosave** debounces 1.2 s after content changes and writes
  `<app data dir>/autosave.json` with the scene, its document path, and a timestamp. It is
  cleared after a successful save, a clean load, or when the user discards. If it exists at
  startup, a recovery prompt offers **Restore changes** (scene becomes dirty and keeps the
  original document path) or **Discard**. A file passed on the command line afterwards still
  opens, with the usual unsaved-changes prompt. A failing autosave (for example a scene above
  the 50 MB limit) shows one error toast per failure streak until an autosave succeeds again.
- **Theme** follows `prefers-color-scheme` live via `matchMedia`; new blank scenes use
  `#ffffff` / `#121212` as their background.
- **Exports** use Excalidraw's `exportToBlob` (PNG) and `exportToSvg` (SVG) with
  `exportBackground: true` and dark mode matching the current theme, then `write_export`.
  Empty canvases are refused before the save dialog opens.
- **Drag-and-drop:** the OS drop is handled natively (`onDragDropEvent`) so the real file
  path is available; dropped `.excalidraw` files open with the unsaved-changes prompt (or wait
  in the queued-open slot while a prompt/dialog is open). Because native drag-drop is enabled,
  HTML5 file drops (e.g. dragging an image file onto the canvas) are not delivered to
  Excalidraw on Windows — use the image tool's file picker.
- **Single instance:** a second launch (including double-clicking an associated
  `.excalidraw` file) forwards its file argument to the running window via `PendingOpen`
  state plus the `open-file` event. Startup arguments are read from `std::env::args()`.
- **Queued opens and recovery gating:** second-instance files and dropped scenes are never
  discarded while the app is busy (open/new/save/export action, unsaved-changes prompt,
  native dialog, saving, or the recovery prompt). They are kept in a single-slot queue (the
  newest request wins) and processed through one drain path as soon as the blocking
  action/dialog finishes. While the recovery prompt is open, document menu commands (New,
  Open, Recent, Save, Save As, Export, Exit, View) are ignored; Help → About/GitHub
  still work. Pending and queued opens run only after Restore or Discard resolves, so the
  recovery prompt is never overwritten by an incoming scene.
- **Window state** is restored automatically by `tauri-plugin-window-state`.

Native menu: **File**, **View**, **Help** (there is no Edit menu). File accelerators:
New `Ctrl+N`, Open `Ctrl+O`, Open Recent `Ctrl+Shift+O`, Save `Ctrl+S`, Save As
`Ctrl+Shift+S`, Exit `Ctrl+Q`. Undo/Redo (`Ctrl+Z`, `Ctrl+Shift+Z`; `Ctrl+Y` on Windows),
Cut/Copy/Paste, and every other editing shortcut are handled natively by Excalidraw inside
the webview — nothing on the native side intercepts them. View items have no accelerator, so
Excalidraw's own `Ctrl+=`/`Ctrl+-`/`Ctrl+0`/`Shift+1` keep working; clicking a View item
calls the imperative API directly: Zoom In/Out add or subtract 10% (clamped to 10%–3000%,
applied with `captureUpdate: NEVER` so it is not undoable), Reset Zoom sets 100%, and Zoom
to Fit calls `scrollToContent(elements, { fitToContent: true, animate: true })` (a harmless
no-op on an empty canvas).

Unsaved autosave/recent data locations (Tauri defaults, per-user):

- autosave: `<app data dir>/autosave.json`
- recent files: `<app config dir>/recent.json`

## Packaging

- `tauri.windows.conf.json` → `["nsis", "msi"]`; `tauri.linux.conf.json` → `["appimage", "deb"]`
  (merged automatically by the Tauri CLI; the base config uses `"all"`).
- File association: `.excalidraw` (`application/x-excalidraw`).
- No signing is configured. `../.github/workflows/windows.yml` is `workflow_dispatch` only
  and runs on `windows-latest` with pnpm **12.15.0** (exact; read by
  `pnpm/action-setup@v4` from `packageManager` in `app/package.json` via
  `package_json_file`), Node 24, `pnpm install --frozen-lockfile`, `pnpm test`, icon
  generation, `cargo test` in `app/src-tauri`, `pnpm tauri build`, and then a PowerShell step
  that zips the release `excalidraw-desktop.exe` with a short `README.txt` into
  `.cache/portable/Excalidraw_<version>_x64-portable.zip`. The uploaded artifact contains the
  `.msi`, the NSIS `.exe`, and the portable zip. Because those primary outputs sit under the
  hidden `.cache/` directory, the upload step sets `include-hidden-files: true`
  (`upload-artifact@v4` skips hidden paths by default).
- Cargo output goes to the project-root `.cache/cargo-target` (outside `app/`, inside the
  project folder); bundle uploads therefore read from `.cache/cargo-target/release/bundle/`.
- The workflow assumes this `app/` folder sits at the repository root (so `.github/` and
  `.cache/` are at the checkout root). If the project is pushed as a subfolder of a larger
  repository, move the workflow and adjust its paths.

## Attribution

The editor is [Excalidraw](https://github.com/excalidraw/excalidraw), MIT licensed,
© Excalidraw authors. `@excalidraw/excalidraw` is used unmodified via npm. This project's
Rust/React shell adds only desktop integration.
