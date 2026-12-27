# Excalidraw Desktop

A desktop clone of [excalidraw.com](https://excalidraw.com), built as a Tauri 2
(Rust) shell around the official `@excalidraw/excalidraw` 0.18.1 editor
(React 19 + Vite). Windows-focused; Linux is used for the local build and
verification.

## Status (2026-12-27)

- Source: complete first-pass scaffold in `app/` (36 files).
- Tests: 21 Vitest tests, 40 Rust unit tests, and 17/17 live UI checks pass.
- Linux release: AppImage + `.deb` built and the AppImage smoke-tested.
- Manual checks: Excalidraw UI renders; rectangle drawing and properties panel
  work; native File menu, unsaved-changes dialog, open-file via single-instance
  argument, undo-after-open, View → Zoom, and Save As checked in a real window.
- Windows installers: built by GitHub Actions (MSI, NSIS setup, portable zip),
  committed in [`windows/`](windows/), and published in
  [Releases v0.1.0](https://github.com/maztertamilha-ai/excalidraw-clone/releases/tag/v0.1.0).
  Installation steps: [`WINDOWS_INSTALL.md`](WINDOWS_INSTALL.md).
- Project memory: [`memory/`](memory/) — local only, excluded from Git.

## Downloads

All installers are attached to [Releases v0.1.0](https://github.com/maztertamilha-ai/excalidraw-clone/releases/tag/v0.1.0)
(Windows MSI/NSIS/portable zip, Linux AppImage/.deb).

Windows installers are also committed directly in this repository under
[`windows/`](windows/): `Excalidraw_0.1.0_x64-setup.exe` (NSIS setup),
`Excalidraw_0.1.0_x64_en-US.msi`, and `Excalidraw_0.1.0_x64-portable.zip`.
The Linux AppImage stays on the Releases page because it is larger than
GitHub's 100 MB git-file limit.

## Run the Linux build

```bash
chmod +x dist/linux/Excalidraw_0.1.0_amd64.AppImage
./dist/linux/Excalidraw_0.1.0_amd64.AppImage

# or
sudo apt install ./dist/linux/Excalidraw_0.1.0_amd64.deb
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
