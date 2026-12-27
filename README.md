# Excalidraw Desktop

A desktop clone of [excalidraw.com](https://excalidraw.com), built as a Tauri 2
(Rust) shell around the official `@excalidraw/excalidraw` 0.18.1 editor
(React 19 + Vite). Windows-focused; Linux is used for the local build and
verification.

## Status (2026-12-27)

- Source: complete v0.1.2 source in `app/`.
- Tests: 22 Vitest tests, 44 Rust unit tests, and 19/19 live UI checks pass.
- Autosave: saved documents are rewritten atomically ~1.5 s after an edit, the
  dirty dot clears, and the previous manual-save `.bak` is left untouched.
  Untitled documents keep the AppData recovery autosave + recovery prompt.
- Save flow: Ctrl+S / Ctrl+Shift+S use native dialogs; the window title updates
  to the chosen filename; a second Ctrl+S saves in place.
- Linux release: AppImage + `.deb` built and smoke-tested.
- Windows installers: built by GitHub Actions (MSI, NSIS setup, portable zip)
  and published in [Releases v0.1.2](https://github.com/maztertamilha-ai/excalidraw-clone/releases/tag/v0.1.2).
  Installation steps: [`WINDOWS_INSTALL.md`](WINDOWS_INSTALL.md).
- Project memory: [`memory/`](memory/) — local only, excluded from Git.

## Downloads

All installers are attached to [Releases v0.1.2](https://github.com/maztertamilha-ai/excalidraw-clone/releases/tag/v0.1.2)
(Windows MSI/NSIS/portable zip, Linux AppImage/.deb).

## Run the Linux build

```bash
chmod +x dist/linux/Excalidraw_0.1.2_amd64.AppImage
./dist/linux/Excalidraw_0.1.2_amd64.AppImage

# or
sudo apt install ./dist/linux/Excalidraw_0.1.2_amd64.deb
```

## Build from source

Linux build prerequisites: `libwebkit2gtk-4.1-dev build-essential curl wget file
libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxkbcommon-dev
libxkbcommon-x11-0 libwayland-dev libx11-dev libxrandr-dev libxi-dev
libgl1-mesa-dev libgtk-3-dev patchelf`.

```bash
cd app
pnpm install
pnpm test
pnpm build
pnpm tauri build
```

Keep Cargo's project-local caches when running Cargo directly:

```bash
cd app/src-tauri
CARGO_HOME="$PWD/../../.cache/cargo-home" cargo test
```

See [`app/README.md`](app/README.md) for architecture, command reference, and
limitations.

## Layout

```
app/          Tauri 2 + React/TypeScript source
memory/       project plan, status, decisions, session log (not for Git)
craft/        Craft Anything study captures (not for Git)
dist/linux/   Linux AppImage + .deb installers (not for Git)
scripts/      font-copy helper
.github/      Windows CI workflow
.cache/       pnpm store, Cargo home/target (not for Git)
```

## Scope

Local, offline, single-user Excalidraw editor: shapes, arrows, freehand, text,
images, undo/redo, `.excalidraw` open/save, recent files, autosave/recovery,
PNG/SVG export, native menus, drag-drop and file association. Live
collaboration, share links and Excalidraw+ cloud features are not included.

## Attribution

The editor is [Excalidraw](https://github.com/excalidraw/excalidraw), MIT
licensed, © 2020 Excalidraw. See [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
