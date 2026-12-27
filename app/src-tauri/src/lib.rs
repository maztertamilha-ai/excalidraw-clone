mod commands;
mod menu;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};

/// File passed on the command line (or by a second app instance) that the
/// frontend has not consumed yet. The frontend calls `take_pending_open` on
/// startup and whenever it receives the `open-file` event. Storing the request
/// here means a file can never be lost just because the event arrived before the
/// webview was listening.
#[derive(Default)]
pub struct PendingOpen(Mutex<Option<String>>);

#[tauri::command]
fn take_pending_open(state: State<'_, PendingOpen>) -> Option<String> {
    state.0.lock().ok().and_then(|mut pending| pending.take())
}

#[tauri::command]
fn set_window_title(window: tauri::WebviewWindow, title: String) -> Result<(), String> {
    window
        .set_title(&title)
        .map_err(|error| format!("Could not set the window title: {error}"))
}

/// Resolve the first `.excalidraw` file argument against `cwd`.
///
/// Every argument is inspected (flags starting with `-` and arguments for other
/// file types are skipped). Scanning all of them, rather than assuming argv[0]
/// is the executable, keeps this correct for both `std::env::args()` and the
/// single-instance plugin, whose argument list differs between platforms. An
/// executable path never ends in `.excalidraw`, so it is naturally ignored.
pub fn resolve_scene_arg(args: &[String], cwd: &Path) -> Option<String> {
    let candidate = args.iter().find(|arg| {
        if arg.as_str().starts_with('-') {
            return false;
        }
        Path::new(arg.as_str())
            .extension()
            .and_then(|extension| extension.to_str())
            .map(|extension| extension.eq_ignore_ascii_case("excalidraw"))
            .unwrap_or(false)
    })?;

    let path = PathBuf::from(candidate.as_str());
    let resolved = if path.is_absolute() {
        path
    } else {
        cwd.join(path)
    };
    Some(resolved.to_string_lossy().into_owned())
}

fn store_pending_open(app: &AppHandle, path: Option<String>) {
    if let Some(path) = path {
        if let Some(state) = app.try_state::<PendingOpen>() {
            if let Ok(mut pending) = state.0.lock() {
                *pending = Some(path);
            }
        }
    }
}

fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Called by the single-instance plugin when another instance is launched.
/// Remember the requested file (if any), bring the existing window forward, and
/// nudge the frontend to consume the request.
fn accept_second_instance(app: &AppHandle, args: &[String], cwd: &Path) {
    let path = resolve_scene_arg(args, cwd);
    store_pending_open(app, path);
    focus_main_window(app);
    let _ = app.emit("open-file", ());
}

pub fn run() {
    tauri::Builder::default()
        // The single-instance plugin must be registered first so the second
        // process exits before any other plugin or window is created.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            accept_second_instance(app, &args, Path::new(&cwd));
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(PendingOpen::default())
        .invoke_handler(tauri::generate_handler![
            take_pending_open,
            set_window_title,
            commands::scene::read_scene,
            commands::scene::write_scene,
            commands::scene::autosave_scene,
            commands::scene::autosave_read,
            commands::scene::autosave_write,
            commands::scene::autosave_clear,
            commands::recent::recent_list,
            commands::recent::recent_add,
            commands::recent::recent_clear,
            commands::export::write_export,
        ])
        .setup(|app| {
            // A scene path passed directly on the command line (file association
            // or "Open with") is picked up by the frontend on startup.
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
            let args: Vec<String> = std::env::args().collect();
            store_pending_open(app.handle(), resolve_scene_arg(&args, &cwd));

            let menu = menu::build_menu(app.handle())?;
            app.set_menu(menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            menu::handle_menu_event(app, &event);
        })
        .run(tauri::generate_context!())
        .expect("error while running Excalidraw");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn argv(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn resolves_an_absolute_scene_argument_and_skips_flags() {
        let cwd = if cfg!(windows) {
            Path::new(r"C:\work")
        } else {
            Path::new("/work")
        };
        let file = if cfg!(windows) {
            r"C:\diagrams\flow.excalidraw"
        } else {
            "/diagrams/flow.excalidraw"
        };
        let args = argv(&["excalidraw", "--some-flag", file]);

        assert_eq!(resolve_scene_arg(&args, cwd).as_deref(), Some(file));
    }

    #[test]
    fn resolves_a_relative_scene_argument_against_cwd() {
        let cwd = if cfg!(windows) {
            Path::new(r"C:\work")
        } else {
            Path::new("/work")
        };
        let args = argv(&["excalidraw", "scenes/flow.excalidraw"]);
        let expected = cwd.join("scenes/flow.excalidraw");

        let resolved = resolve_scene_arg(&args, cwd).expect("scene arg");
        assert_eq!(Path::new(&resolved), expected.as_path());
    }

    #[test]
    fn ignores_the_executable_and_unrelated_arguments() {
        let cwd = Path::new("/work");
        assert_eq!(resolve_scene_arg(&argv(&["excalidraw"]), cwd), None);
        assert_eq!(
            resolve_scene_arg(
                &argv(&["excalidraw", "notes.txt", "--output=out.excalidraw"]),
                cwd
            ),
            None
        );
        assert_eq!(
            resolve_scene_arg(&argv(&["excalidraw", "--import=file.excalidraw"]), cwd),
            None
        );
    }

    #[test]
    fn extension_matching_is_case_insensitive() {
        let cwd = Path::new("/work");
        assert!(resolve_scene_arg(&argv(&["excalidraw", "/tmp/Flow.EXCALIDRAW"]), cwd).is_some());
    }

    #[test]
    fn picks_the_first_scene_when_several_arguments_are_given() {
        let cwd = if cfg!(windows) {
            Path::new(r"C:\work")
        } else {
            Path::new("/work")
        };
        let first = if cfg!(windows) {
            r"C:\diagrams\one.excalidraw"
        } else {
            "/diagrams/one.excalidraw"
        };
        let second = if cfg!(windows) {
            r"C:\diagrams\two.excalidraw"
        } else {
            "/diagrams/two.excalidraw"
        };
        let args = argv(&["excalidraw", first, second]);

        assert_eq!(resolve_scene_arg(&args, cwd).as_deref(), Some(first));
    }

    #[test]
    fn pending_open_is_consumed_only_once() {
        let state = PendingOpen::default();
        *state.0.lock().unwrap() = Some("/tmp/flow.excalidraw".to_string());
        let mut pending = state.0.lock().unwrap();
        assert_eq!(pending.take().as_deref(), Some("/tmp/flow.excalidraw"));
        assert_eq!(pending.take(), None);
    }
}
