# Windows install guide — Excalidraw Desktop

## Requirements

- Windows 10 (64-bit, version 1809 or newer) or Windows 11
- x64 processor
- Microsoft Edge WebView2 Runtime — already present on Windows 11 and most
  updated Windows 10 systems. If the app opens a blank window or won't start,
  install the Evergreen WebView2 Runtime from Microsoft:
  https://developer.microsoft.com/microsoft-edge/webview2/

## Installers

The Windows build produces three files, published on the
[Releases page](https://github.com/maztertamilha-ai/excalidraw-clone/releases/tag/v0.1.0)
(and as the `excalidraw-windows-installers` artifact of the GitHub Actions run):

- **`Excalidraw_<version>_x64_en-US.msi`** — Windows Installer package
- **`Excalidraw_<version>_x64-setup.exe`** — NSIS interactive installer
- **`Excalidraw_<version>_x64-portable.zip`** — portable build (no install)

The installers are currently **unsigned**, so Windows SmartScreen may show
"Windows protected your PC". Choose **More info → Run anyway** only if you
downloaded the file from this project's own GitHub Actions run.

## Install with the MSI (recommended)

1. Download the `.msi` file from the Releases page.
2. Double-click it and follow the installer prompts.
3. Launch **Excalidraw** from the Start menu.
4. Optionally, double-click any `.excalidraw` file to open it in the app.

## Install with the NSIS setup

1. Download `Excalidraw_<version>_x64-setup.exe`.
2. Run it and follow the prompts.
3. Launch **Excalidraw** from the Start menu.

## Portable zip (no install)

1. Download `Excalidraw_<version>_x64-portable.zip` and extract it to a folder
   you can write to.
2. Run `excalidraw-desktop.exe`.
3. Keep the `.excalidraw` save files anywhere you like. The portable build does
   not register file associations unless the installer was used.

## First run

- The app opens with the Excalidraw editor, ready to draw immediately.
- **New / Open / Save / Save As / Export** are in the **File** menu, with the
  usual keyboard shortcuts (`Ctrl+N`, `Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S`).
- **Undo / Redo** use Excalidraw's native shortcuts (`Ctrl+Z`, `Ctrl+Shift+Z`,
  `Ctrl+Y`) — there is no separate Edit menu.
- **View** has Zoom In / Zoom Out / Zoom to Fit / Reset Zoom.
- Files are saved as standard `.excalidraw` JSON. Images embedded in a scene
  are stored inside that file.
- Saving keeps the previous version as `<name>.excalidraw.bak`.
- Autosave/recovery files stay in the app's Windows AppData folder.

## Uninstall

- MSI / NSIS: **Settings → Apps → Installed apps → Excalidraw → Uninstall**.
- Portable: delete the extracted folder.
- Your `.excalidraw` files are not removed by uninstalling.

## Notes and limits

- Local, offline, single-user app. Live collaboration, share links and
  Excalidraw+ cloud features are not included.
- No telemetry or analytics.
- Excalidraw is MIT licensed; see `THIRD-PARTY-NOTICES.md`.
- If Windows blocks the installer, it is because builds are not code-signed
  yet. Verify the SHA-256 shown in the workflow/release report before running.
