//! Native application menu with three submenus: File, View, Help.
//!
//! Every item has a stable id (`file.save`, `view.zoom-in`, ...).
//! `handle_menu_event` forwards that id to the frontend via the `menu-action`
//! event; the React app owns the behaviour.
//!
//! There is deliberately **no Edit submenu**: a native Undo/Redo item with a
//! `CmdOrCtrl+Z` accelerator intercepts the keystroke before the webview sees it,
//! which breaks Excalidraw's own undo/redo (and text-editing undo). Without an
//! Edit menu, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y and every other editing shortcut
//! reach Excalidraw natively.
//!
//! File items use standard accelerators (New/Open/Save/Exit). View items have no
//! accelerator — Excalidraw's own zoom shortcuts keep working — and clicking one
//! calls Excalidraw's imperative API directly (see `runZoom` in App.tsx) instead
//! of synthesising a key event.

use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Runtime};

pub fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    // --- File -------------------------------------------------------------
    let file_new = MenuItem::with_id(app, "file.new", "New", true, Some("CmdOrCtrl+N"))?;
    let file_open = MenuItem::with_id(app, "file.open", "Open…", true, Some("CmdOrCtrl+O"))?;
    let file_recent = MenuItem::with_id(
        app,
        "file.recent",
        "Open Recent…",
        true,
        Some("CmdOrCtrl+Shift+O"),
    )?;
    let file_save = MenuItem::with_id(app, "file.save", "Save", true, Some("CmdOrCtrl+S"))?;
    let file_save_as = MenuItem::with_id(
        app,
        "file.save-as",
        "Save As…",
        true,
        Some("CmdOrCtrl+Shift+S"),
    )?;
    let file_export_png =
        MenuItem::with_id(app, "file.export-png", "Export as PNG…", true, None::<&str>)?;
    let file_export_svg =
        MenuItem::with_id(app, "file.export-svg", "Export as SVG…", true, None::<&str>)?;
    let file_exit = MenuItem::with_id(app, "file.exit", "Exit", true, Some("CmdOrCtrl+Q"))?;

    let file_sep_a = PredefinedMenuItem::separator(app)?;
    let file_sep_b = PredefinedMenuItem::separator(app)?;
    let file_sep_c = PredefinedMenuItem::separator(app)?;

    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &file_new,
            &file_open,
            &file_recent,
            &file_sep_a,
            &file_save,
            &file_save_as,
            &file_sep_b,
            &file_export_png,
            &file_export_svg,
            &file_sep_c,
            &file_exit,
        ],
    )?;

    // --- View -------------------------------------------------------------
    // No Edit submenu lives here on purpose (see the module docs): Undo/Redo and
    // other editing keys must reach Excalidraw's own keyboard handler untouched.
    let view_zoom_in = MenuItem::with_id(app, "view.zoom-in", "Zoom In", true, None::<&str>)?;
    let view_zoom_out = MenuItem::with_id(app, "view.zoom-out", "Zoom Out", true, None::<&str>)?;
    let view_zoom_fit = MenuItem::with_id(app, "view.zoom-fit", "Zoom to Fit", true, None::<&str>)?;
    let view_zoom_reset = MenuItem::with_id(
        app,
        "view.zoom-reset",
        "Reset Zoom (100%)",
        true,
        None::<&str>,
    )?;
    let view_sep = PredefinedMenuItem::separator(app)?;
    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &view_zoom_in,
            &view_zoom_out,
            &view_zoom_fit,
            &view_sep,
            &view_zoom_reset,
        ],
    )?;

    // --- Help -------------------------------------------------------------
    let help_github = MenuItem::with_id(
        app,
        "help.github",
        "Excalidraw on GitHub",
        true,
        None::<&str>,
    )?;
    let help_about = MenuItem::with_id(
        app,
        "help.about",
        "About Excalidraw Desktop",
        true,
        None::<&str>,
    )?;
    let help_sep = PredefinedMenuItem::separator(app)?;
    let help_menu =
        Submenu::with_items(app, "Help", true, &[&help_github, &help_sep, &help_about])?;

    Menu::with_items(app, &[&file_menu, &view_menu, &help_menu])
}

/// Forward a native menu event to the frontend. `MenuEvent::id()` returns the
/// item id configured in `build_menu` (for example `file.save-as` or
/// `view.zoom-in`).
pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, event: &MenuEvent) {
    let id = event.id().as_ref();
    let _ = app.emit("menu-action", id.to_string());
}
