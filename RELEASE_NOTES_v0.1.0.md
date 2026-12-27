# Excalidraw Desktop v0.1.0

First public build of the Excalidraw desktop clone: a Tauri 2 (Rust) shell around
the official `@excalidraw/excalidraw` 0.18.1 editor. Local, offline, single-user.

## Downloads

### Windows (x64)

- **MSI installer:** `Excalidraw_0.1.0_x64_en-US.msi`
- **NSIS installer:** `Excalidraw_0.1.0_x64-setup.exe`
- **Portable zip:** `Excalidraw_0.1.0_x64-portable.zip`

Install notes: [`WINDOWS_INSTALL.md`](https://github.com/maztertamilha-ai/excalidraw-clone/blob/main/WINDOWS_INSTALL.md).
Installers are unsigned; SmartScreen may ask for **More info → Run anyway**.

### Linux (x64)

- **AppImage:** `Excalidraw_0.1.0_amd64.AppImage`
- **Debian package:** `Excalidraw_0.1.0_amd64.deb`

```bash
chmod +x Excalidraw_0.1.0_amd64.AppImage
./Excalidraw_0.1.0_amd64.AppImage
# or: sudo apt install ./Excalidraw_0.1.0_amd64.deb
```

## SHA-256 checksums

See `SHA256SUMS.txt` in this release.

## Verified

- 21/21 Vitest tests, 40/40 Rust tests, 17/17 live UI checks (Linux AppImage).
- Windows: GitHub Actions build + Windows test run succeeded on `windows-latest`.
- Fixes verified: undo history reset on open, Ctrl+Z/native shortcuts, View zoom,
  unsaved-change guard, queued open requests, recovery-dialog gating,
  element validation, autosave warning.

## Scope

Local `.excalidraw` editing: shapes, arrows, freehand, text, images, undo/redo,
open/save/recent, autosave/recovery, PNG/SVG export, native menu, drag-drop,
file association. No live collaboration, share links, or Excalidraw+ cloud
features. Excalidraw is MIT licensed — see `THIRD-PARTY-NOTICES.md`.

## Build

Windows workflow run: https://github.com/maztertamilha-ai/excalidraw-clone/actions/runs/52094476053
