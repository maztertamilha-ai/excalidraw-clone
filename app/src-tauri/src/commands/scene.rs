//! Scene file reading/writing and autosave persistence.
//!
//! Rules enforced here (and mirrored by the frontend):
//! * Scenes larger than 50 MB are rejected before being read into memory.
//! * Only valid JSON objects with `"type": "excalidraw"` and an `elements` list
//!   are accepted, both on read and on write, so a bad payload can never replace
//!   a good file.
//! * Saves are atomic. Manual writes keep the previous version as `<file>.bak`;
//!   the autosave command never creates or modifies that backup.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use super::{atomic_write, now_ms};

/// Maximum accepted scene size (50 MB), applied to file bytes and write payloads.
pub const MAX_SCENE_BYTES: u64 = 50 * 1024 * 1024;

const AUTOSAVE_FILE: &str = "autosave.json";
const AUTOSAVE_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneFile {
    pub path: String,
    pub content: String,
    pub size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub path: String,
    pub bytes: usize,
    /// Path of the `.bak` copy of the previous file, or `None` for a first save.
    pub backup: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutosaveRecord {
    pub version: u32,
    pub document_path: Option<String>,
    pub saved_at: u64,
    /// The serialized `.excalidraw` scene as text (validated on write and read).
    pub scene: String,
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

pub(crate) fn check_scene_size(size: u64) -> Result<(), String> {
    if size > MAX_SCENE_BYTES {
        return Err(format!(
            "Scene is too large ({:.1} MB). The maximum supported size is {} MB.",
            size as f64 / (1024.0 * 1024.0),
            MAX_SCENE_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

/// Validate raw scene bytes: size limit, valid JSON, Excalidraw envelope shape,
/// and a minimal element shape (each element must be an object with a non-empty
/// string `id` and `type`, mirroring `src/desktop/scene.ts`). The set of element
/// `type` values is not restricted so newer Excalidraw element kinds still load.
pub(crate) fn validate_scene_bytes(bytes: &[u8]) -> Result<(), String> {
    check_scene_size(bytes.len() as u64)?;
    let value: Value =
        serde_json::from_slice(bytes).map_err(|error| format!("Invalid JSON: {error}"))?;
    let object = value
        .as_object()
        .ok_or_else(|| "Not an Excalidraw scene: expected a JSON object.".to_string())?;
    if object.get("type").and_then(Value::as_str) != Some("excalidraw") {
        return Err("Not an Excalidraw scene: missing \"type\": \"excalidraw\".".to_string());
    }
    let elements = match object.get("elements") {
        Some(Value::Array(elements)) => elements,
        _ => return Err("Not an Excalidraw scene: missing the \"elements\" list.".to_string()),
    };
    for (index, element) in elements.iter().enumerate() {
        let Some(element) = element.as_object() else {
            return Err(format!(
                "Not an Excalidraw scene: element {index} is not an object."
            ));
        };
        for key in ["id", "type"] {
            match element.get(key).and_then(Value::as_str) {
                Some(value) if !value.is_empty() => {}
                _ => {
                    return Err(format!(
                        "Not an Excalidraw scene: element {index} is missing a non-empty \"{key}\"."
                    ));
                }
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Scene files
// ---------------------------------------------------------------------------

pub(crate) fn read_scene_file(path: &Path) -> Result<SceneFile, String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    if !metadata.is_file() {
        return Err(format!("{} is not a file.", path.display()));
    }
    // Reject oversized files from metadata before allocating a buffer for them.
    check_scene_size(metadata.len())?;

    let bytes =
        fs::read(path).map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    check_scene_size(bytes.len() as u64)?;
    validate_scene_bytes(&bytes)?;

    let size = bytes.len();
    let content = String::from_utf8(bytes)
        .map_err(|_| "The scene file is not valid UTF-8 text.".to_string())?;
    Ok(SceneFile {
        path: path.to_string_lossy().into_owned(),
        content,
        size,
    })
}

/// Path of the backup copy for a scene: `<file>.bak` (appended to the full name).
pub(crate) fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(".bak");
    PathBuf::from(name)
}

fn backup_existing(path: &Path) -> Result<Option<PathBuf>, String> {
    if path.is_dir() {
        return Err(format!("{} is a folder, not a file.", path.display()));
    }
    if !path.exists() {
        return Ok(None);
    }
    let backup = backup_path(path);
    fs::copy(path, &backup)
        .map_err(|error| format!("Could not create backup {}: {error}", backup.display()))?;
    Ok(Some(backup))
}

/// Validate and atomically replace a scene file. `keep_backup` controls whether
/// the previous file is copied to `<file>.bak` before the write (manual Save)
/// or left untouched (autosave).
fn write_scene_contents(
    path: &Path,
    content: &str,
    keep_backup: bool,
) -> Result<Option<PathBuf>, String> {
    // Validate before touching the filesystem so a rejected payload leaves the
    // existing scene and its backup untouched.
    validate_scene_bytes(content.as_bytes())?;
    if path.file_name().is_none() {
        return Err(format!("Invalid file path: {}", path.display()));
    }

    let backup = if keep_backup {
        backup_existing(path)?
    } else {
        None
    };
    atomic_write(path, content.as_bytes())?;
    Ok(backup)
}

pub(crate) fn write_scene_file(path: &Path, content: &str) -> Result<WriteResult, String> {
    let backup = write_scene_contents(path, content, true)?;
    Ok(WriteResult {
        path: path.to_string_lossy().into_owned(),
        bytes: content.len(),
        backup: backup.map(|backup| backup.to_string_lossy().into_owned()),
    })
}

/// Autosave variant of [`write_scene_file`]: identical validation, size cap and
/// atomic replacement, but never creates or modifies the `<file>.bak` backup.
/// Unlike a manual save it also refuses to recreate a folder that disappeared,
/// so a deleted/unmounted directory fails instead of being silently resurrected.
pub(crate) fn autosave_scene_file(path: &Path, content: &str) -> Result<WriteResult, String> {
    if path.file_name().is_none() {
        return Err(format!("Invalid file path: {}", path.display()));
    }
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    if !parent.is_dir() {
        return Err(format!(
            "Could not save: the folder {} no longer exists.",
            parent.display()
        ));
    }

    write_scene_contents(path, content, false)?;
    Ok(WriteResult {
        path: path.to_string_lossy().into_owned(),
        bytes: content.len(),
        backup: None,
    })
}

#[tauri::command]
pub fn read_scene(path: String) -> Result<SceneFile, String> {
    if path.trim().is_empty() {
        return Err("No file path was provided.".to_string());
    }
    read_scene_file(Path::new(&path))
}

#[tauri::command]
pub fn write_scene(path: String, content: String) -> Result<WriteResult, String> {
    if path.trim().is_empty() {
        return Err("No file path was provided.".to_string());
    }
    write_scene_file(Path::new(&path), &content)
}

#[tauri::command]
pub fn autosave_scene(path: String, content: String) -> Result<WriteResult, String> {
    if path.trim().is_empty() {
        return Err("No file path was provided.".to_string());
    }
    autosave_scene_file(Path::new(&path), &content)
}

// ---------------------------------------------------------------------------
// Autosave (app data dir/autosave.json)
// ---------------------------------------------------------------------------

fn autosave_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not resolve the app data folder: {error}"))?;
    Ok(dir.join(AUTOSAVE_FILE))
}

pub(crate) fn read_autosave_file(path: &Path) -> Result<Option<AutosaveRecord>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(path).map_err(|error| format!("Could not read autosave: {error}"))?;
    let record: AutosaveRecord = serde_json::from_slice(&bytes)
        .map_err(|_| "The autosave file is corrupt and could not be read.".to_string())?;
    if record.version != AUTOSAVE_VERSION {
        return Err("The autosave file has an unsupported format.".to_string());
    }
    validate_scene_bytes(record.scene.as_bytes())
        .map_err(|error| format!("The autosave does not contain a valid scene: {error}"))?;
    Ok(Some(record))
}

pub(crate) fn write_autosave_file(
    path: &Path,
    document_path: Option<String>,
    scene: &str,
) -> Result<AutosaveRecord, String> {
    validate_scene_bytes(scene.as_bytes())?;
    let record = AutosaveRecord {
        version: AUTOSAVE_VERSION,
        document_path,
        saved_at: now_ms(),
        scene: scene.to_string(),
    };
    let bytes = serde_json::to_vec(&record)
        .map_err(|error| format!("Could not encode autosave: {error}"))?;
    atomic_write(path, &bytes)?;
    Ok(record)
}

pub(crate) fn clear_autosave_file(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Could not clear autosave: {error}")),
    }
}

#[tauri::command]
pub fn autosave_read(app: AppHandle) -> Result<Option<AutosaveRecord>, String> {
    read_autosave_file(&autosave_file_path(&app)?)
}

#[tauri::command]
pub fn autosave_write(
    app: AppHandle,
    document_path: Option<String>,
    scene: String,
) -> Result<AutosaveRecord, String> {
    write_autosave_file(&autosave_file_path(&app)?, document_path, &scene)
}

#[tauri::command]
pub fn autosave_clear(app: AppHandle) -> Result<(), String> {
    clear_autosave_file(&autosave_file_path(&app)?)
}

#[cfg(test)]
mod tests {
    use super::super::testutil::TempDir;
    use super::*;

    const VALID_SCENE: &str =
        r#"{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}"#;
    const VALID_SCENE_WITH_TEXT: &str = r#"{"type":"excalidraw","version":2,"elements":[{"id":"a","type":"text","x":0,"y":0,"text":"hello"}],"appState":{},"files":{}}"#;

    #[test]
    fn accepts_a_minimal_scene() {
        assert!(validate_scene_bytes(VALID_SCENE.as_bytes()).is_ok());
    }

    #[test]
    fn rejects_invalid_json() {
        let error = validate_scene_bytes(b"{ not json").unwrap_err();
        assert!(error.contains("Invalid JSON"), "unexpected error: {error}");
    }

    #[test]
    fn rejects_json_that_is_not_a_scene() {
        assert!(validate_scene_bytes(b"[]").is_err());
        assert!(validate_scene_bytes(b"null").is_err());
        assert!(validate_scene_bytes(br#"{"type":"other","elements":[]}"#)
            .unwrap_err()
            .contains("Not an Excalidraw scene"));
        assert!(validate_scene_bytes(br#"{"type":"excalidraw"}"#)
            .unwrap_err()
            .contains("Not an Excalidraw scene"));
        assert!(
            validate_scene_bytes(br#"{"type":"excalidraw","elements":{}}"#)
                .unwrap_err()
                .contains("Not an Excalidraw scene")
        );
    }

    #[test]
    fn rejects_elements_without_a_non_empty_id_and_type() {
        for bad in [
            r#"{"type":"excalidraw","elements":[{}]}"#,
            r#"{"type":"excalidraw","elements":[{"id":"a"}]}"#,
            r#"{"type":"excalidraw","elements":[{"type":"rectangle"}]}"#,
            r#"{"type":"excalidraw","elements":[{"id":"","type":"rectangle"}]}"#,
            r#"{"type":"excalidraw","elements":[{"id":"a","type":""}]}"#,
            r#"{"type":"excalidraw","elements":[{"id":"a","type":7}]}"#,
            r#"{"type":"excalidraw","elements":["nope"]}"#,
        ] {
            let error = validate_scene_bytes(bad.as_bytes()).unwrap_err();
            assert!(
                error.contains("Not an Excalidraw scene"),
                "unexpected error for {bad}: {error}"
            );
        }

        // Minimal valid elements, including element kinds added in future versions.
        let valid = r#"{"type":"excalidraw","elements":[{"id":"a","type":"rectangle"},{"id":"b","type":"future-element"}]}"#;
        assert!(validate_scene_bytes(valid.as_bytes()).is_ok());
    }

    #[test]
    fn enforces_the_size_limit() {
        assert!(check_scene_size(MAX_SCENE_BYTES).is_ok());
        let error = check_scene_size(MAX_SCENE_BYTES + 1).unwrap_err();
        assert!(error.contains("too large"), "unexpected error: {error}");
        // A >50MB payload is rejected by length before JSON parsing is attempted.
        let big = vec![b' '; (MAX_SCENE_BYTES as usize) + 1];
        assert!(validate_scene_bytes(&big)
            .unwrap_err()
            .contains("too large"));
    }

    #[test]
    fn writes_a_new_scene_without_a_backup() {
        let dir = TempDir::new("scene-new");
        let target = dir.path().join("diagram.excalidraw");

        let result = write_scene_file(&target, VALID_SCENE).expect("write scene");
        assert_eq!(result.bytes, VALID_SCENE.len());
        assert_eq!(result.backup, None);
        assert_eq!(fs::read_to_string(&target).unwrap(), VALID_SCENE);
        assert!(!backup_path(&target).exists());
    }

    #[test]
    fn overwriting_keeps_the_previous_version_as_bak() {
        let dir = TempDir::new("scene-bak");
        let target = dir.path().join("diagram.excalidraw");

        write_scene_file(&target, VALID_SCENE).expect("first write");
        let result = write_scene_file(&target, VALID_SCENE_WITH_TEXT).expect("second write");

        let expected_backup = dir.path().join("diagram.excalidraw.bak");
        assert_eq!(
            result.backup.as_deref(),
            Some(expected_backup.to_string_lossy().as_ref())
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), VALID_SCENE_WITH_TEXT);
        assert_eq!(fs::read_to_string(&expected_backup).unwrap(), VALID_SCENE);
    }

    #[test]
    fn a_rejected_payload_leaves_the_existing_file_and_backup_untouched() {
        let dir = TempDir::new("scene-reject");
        let target = dir.path().join("diagram.excalidraw");
        write_scene_file(&target, VALID_SCENE).expect("first write");
        write_scene_file(&target, VALID_SCENE_WITH_TEXT).expect("second write");
        let backup = backup_path(&target);
        let backup_before = fs::read_to_string(&backup).unwrap();

        let error = write_scene_file(&target, "{ broken").unwrap_err();
        assert!(error.contains("Invalid JSON"));
        assert_eq!(fs::read_to_string(&target).unwrap(), VALID_SCENE_WITH_TEXT);
        assert_eq!(fs::read_to_string(&backup).unwrap(), backup_before);

        let error = write_scene_file(&target, r#"{"type":"other","elements":[]}"#).unwrap_err();
        assert!(error.contains("Not an Excalidraw scene"));
        assert_eq!(fs::read_to_string(&target).unwrap(), VALID_SCENE_WITH_TEXT);
    }

    #[test]
    fn autosave_writes_a_scene_without_creating_a_backup() {
        let dir = TempDir::new("autosave-scene-new");
        let target = dir.path().join("diagram.excalidraw");

        let result = autosave_scene_file(&target, VALID_SCENE).expect("autosave scene");
        assert_eq!(result.bytes, VALID_SCENE.len());
        assert_eq!(result.backup, None);
        assert_eq!(fs::read_to_string(&target).unwrap(), VALID_SCENE);
        assert!(!backup_path(&target).exists());
    }

    #[test]
    fn autosave_overwrites_without_creating_or_touching_bak() {
        let dir = TempDir::new("autosave-scene-bak");
        let target = dir.path().join("diagram.excalidraw");

        // Overwriting a file that has no `.bak` must not create one.
        autosave_scene_file(&target, VALID_SCENE).expect("first autosave");
        autosave_scene_file(&target, VALID_SCENE_WITH_TEXT).expect("second autosave");
        assert_eq!(fs::read_to_string(&target).unwrap(), VALID_SCENE_WITH_TEXT);
        assert!(!backup_path(&target).exists());

        // A `.bak` created by an earlier manual save stays byte-for-byte intact.
        write_scene_file(&target, VALID_SCENE).expect("manual save");
        let backup = backup_path(&target);
        let backup_before = fs::read(&backup).unwrap();
        assert_eq!(fs::read_to_string(&backup).unwrap(), VALID_SCENE_WITH_TEXT);

        let third = r#"{"type":"excalidraw","elements":[{"id":"c","type":"ellipse"}]}"#;
        let result = autosave_scene_file(&target, third).expect("autosave over backup");
        assert_eq!(result.backup, None);
        assert_eq!(fs::read_to_string(&target).unwrap(), third);
        assert_eq!(fs::read(&backup).unwrap(), backup_before);
    }

    #[test]
    fn autosave_rejects_invalid_scenes_without_touching_the_file_or_backup() {
        let dir = TempDir::new("autosave-scene-reject");
        let target = dir.path().join("diagram.excalidraw");
        write_scene_file(&target, VALID_SCENE).expect("first write");
        write_scene_file(&target, VALID_SCENE_WITH_TEXT).expect("manual save");
        let backup = backup_path(&target);
        let backup_before = fs::read(&backup).unwrap();

        for (bad, expected) in [
            ("{ broken", "Invalid JSON"),
            (r#"{"type":"other","elements":[]}"#, "Not an Excalidraw scene"),
            (
                r#"{"type":"excalidraw","elements":[{"id":"","type":"rectangle"}]}"#,
                "Not an Excalidraw scene",
            ),
        ] {
            let error = autosave_scene_file(&target, bad).unwrap_err();
            assert!(error.contains(expected), "unexpected error: {error}");
        }
        assert_eq!(fs::read_to_string(&target).unwrap(), VALID_SCENE_WITH_TEXT);
        assert_eq!(fs::read(&backup).unwrap(), backup_before);

        assert!(autosave_scene("   ".to_string(), VALID_SCENE.to_string())
            .unwrap_err()
            .contains("No file path"));
    }

    #[test]
    fn autosave_refuses_a_missing_folder_without_creating_it() {
        let dir = TempDir::new("autosave-scene-missing-dir");
        let missing = dir.path().join("removed");
        let target = missing.join("diagram.excalidraw");

        let error = autosave_scene_file(&target, VALID_SCENE).unwrap_err();
        assert!(error.contains("no longer exists"), "unexpected error: {error}");
        assert!(!missing.exists(), "autosave must not recreate the folder");
    }

    #[test]
    fn reads_scene_files_and_reports_errors() {
        let dir = TempDir::new("scene-read");
        let target = dir.path().join("diagram.excalidraw");
        write_scene_file(&target, VALID_SCENE).expect("write scene");

        let file = read_scene_file(&target).expect("read scene");
        assert_eq!(file.content, VALID_SCENE);
        assert_eq!(file.size, VALID_SCENE.len());
        assert_eq!(Path::new(&file.path), target.as_path());

        let missing = read_scene_file(&dir.path().join("missing.excalidraw")).unwrap_err();
        assert!(
            missing.contains("Could not read"),
            "unexpected error: {missing}"
        );

        let not_a_scene = dir.path().join("notes.txt");
        fs::write(&not_a_scene, "hello").unwrap();
        assert!(read_scene_file(&not_a_scene)
            .unwrap_err()
            .contains("Invalid JSON"));

        let folder = dir.path().join("folder.excalidraw");
        fs::create_dir(&folder).unwrap();
        assert!(read_scene_file(&folder).unwrap_err().contains("not a file"));

        // A directory read via `metadata` is rejected; also make sure read_scene
        // itself rejects blank paths without touching the filesystem.
        assert!(read_scene("   ".to_string())
            .unwrap_err()
            .contains("No file path"));
    }

    #[test]
    fn write_scene_command_rejects_blank_paths() {
        let error = write_scene("".to_string(), VALID_SCENE.to_string()).unwrap_err();
        assert!(error.contains("No file path"));
    }

    #[test]
    fn autosave_roundtrip_write_read_clear() {
        let dir = TempDir::new("autosave");
        let path = dir.path().join("autosave.json");

        assert_eq!(read_autosave_file(&path).unwrap(), None);

        let record = write_autosave_file(
            &path,
            Some("/tmp/diagram.excalidraw".to_string()),
            VALID_SCENE_WITH_TEXT,
        )
        .expect("write autosave");
        assert_eq!(record.version, AUTOSAVE_VERSION);
        assert_eq!(
            record.document_path.as_deref(),
            Some("/tmp/diagram.excalidraw")
        );
        assert!(record.saved_at > 0);

        let loaded = read_autosave_file(&path)
            .unwrap()
            .expect("autosave present");
        assert_eq!(loaded, record);

        clear_autosave_file(&path).expect("clear autosave");
        assert!(!path.exists());
        assert_eq!(read_autosave_file(&path).unwrap(), None);
        // Clearing twice is fine.
        clear_autosave_file(&path).expect("clear autosave again");
    }

    #[test]
    fn autosave_supports_untitled_documents() {
        let dir = TempDir::new("autosave-untitled");
        let path = dir.path().join("autosave.json");
        let record = write_autosave_file(&path, None, VALID_SCENE).expect("write autosave");
        assert_eq!(record.document_path, None);
        assert_eq!(
            read_autosave_file(&path).unwrap().unwrap().document_path,
            None
        );
    }

    #[test]
    fn autosave_rejects_invalid_scenes_and_corrupt_files() {
        let dir = TempDir::new("autosave-invalid");
        let path = dir.path().join("autosave.json");

        let error = write_autosave_file(&path, None, "{ not json").unwrap_err();
        assert!(error.contains("Invalid JSON"));
        assert!(!path.exists(), "invalid autosave must not create a file");

        fs::write(&path, "not-json-at-all").unwrap();
        assert!(read_autosave_file(&path).unwrap_err().contains("corrupt"));

        // A valid record wrapping an invalid scene is also rejected on read.
        let record = AutosaveRecord {
            version: AUTOSAVE_VERSION,
            document_path: None,
            saved_at: 1,
            scene: "{}".to_string(),
        };
        fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        assert!(read_autosave_file(&path)
            .unwrap_err()
            .contains("valid scene"));
    }
}
