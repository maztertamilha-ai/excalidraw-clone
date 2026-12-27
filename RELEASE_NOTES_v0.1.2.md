# Excalidraw Desktop v0.1.2

Autosave update for the local Excalidraw desktop app.

## What's new

- **Autosave to the current file:** after an edit settles (~1.5 s), a saved
  `.excalidraw` document is atomically written back to its path. The window
  title clears its dirty dot and a subtle `Autosaved HH:MM` notice appears.
- **No `.bak` churn:** autosave uses a dedicated atomic write path that does not
  touch the `.bak` created by manual Save. Manual Save / Save As still keep one
  previous version.
- **Close flushes autosave:** closing a saved document with a pending edit writes
  it first, then closes without an unnecessary prompt. Untitled documents keep
  the existing AppData recovery autosave + “Recover unsaved changes?” prompt.
- **Save-title fix:** File → Save / Save As (and Ctrl+S / Ctrl+Shift+S) always
  use native dialogs; the title updates to the chosen filename; a second Ctrl+S
  saves in place. Excalidraw's built-in JSON load/save paths are disabled.
- Version 0.1.2; 22 Vitest, 44 Rust tests, 19/19 live UI checks.

## Downloads

- Windows (x64): MSI installer, NSIS setup, portable zip
- Linux (x64): AppImage, `.deb`
- Install guide: `WINDOWS_INSTALL.md`
- Checksums: `SHA256SUMS.txt`

Installers are unsigned; Windows SmartScreen may ask for **More info → Run anyway**.
