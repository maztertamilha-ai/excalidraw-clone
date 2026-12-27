//! Recent-files list, stored at `<app config dir>/recent.json`.
//!
//! Rules: newest first, de-duplicated (case-insensitively on Windows because its
//! filesystem is case-insensitive), capped at 10 entries, and files that no
//! longer exist are skipped (and pruned from disk).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::{atomic_write, now_ms};

pub const MAX_RECENT: usize = 10;
const RECENT_FILE: &str = "recent.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub path: String,
    pub name: String,
    pub opened_at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct RecentFile {
    #[serde(default)]
    files: Vec<RecentEntry>,
}

// ---------------------------------------------------------------------------
// Pure list logic
// ---------------------------------------------------------------------------

fn same_path(left: &str, right: &str) -> bool {
    if cfg!(windows) {
        left.eq_ignore_ascii_case(right)
    } else {
        left == right
    }
}

/// Insert `entry` at the front, replacing any previous entry for the same path,
/// then cap the list at `limit`.
pub fn add_entry(entries: &mut Vec<RecentEntry>, entry: RecentEntry, limit: usize) {
    entries.retain(|existing| !same_path(&existing.path, &entry.path));
    entries.insert(0, entry);
    entries.truncate(limit);
}

/// Remove entries for which `exists` returns false. Returns true if anything was removed.
pub fn prune_missing(entries: &mut Vec<RecentEntry>, exists: impl Fn(&str) -> bool) -> bool {
    let before = entries.len();
    entries.retain(|entry| exists(&entry.path));
    before != entries.len()
}

pub fn name_from_path(path: &str) -> String {
    Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| path.to_string())
}

/// Trim whitespace and drop the Windows verbatim prefix (`\\?\C:\...` -> `C:\...`).
fn normalize_path(path: &str) -> String {
    let trimmed = path.trim();
    #[cfg(windows)]
    {
        if let Some(stripped) = trimmed.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    trimmed.to_string()
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

fn load_entries(path: &Path) -> Vec<RecentEntry> {
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    match serde_json::from_slice::<RecentFile>(&bytes) {
        Ok(file) => file
            .files
            .into_iter()
            .filter(|entry| !entry.path.trim().is_empty())
            .collect(),
        Err(error) => {
            // A damaged list is not worth failing startup over; it is replaced on
            // the next add/clear.
            eprintln!(
                "Ignoring unreadable recent-files list {}: {error}",
                path.display()
            );
            Vec::new()
        }
    }
}

fn store_entries(path: &Path, entries: &[RecentEntry]) -> Result<(), String> {
    let file = RecentFile {
        files: entries.to_vec(),
    };
    let bytes = serde_json::to_vec_pretty(&file)
        .map_err(|error| format!("Could not encode recent files: {error}"))?;
    atomic_write(path, &bytes)
}

fn recent_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("Could not resolve the app config folder: {error}"))?;
    Ok(dir.join(RECENT_FILE))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn recent_list(app: AppHandle) -> Result<Vec<RecentEntry>, String> {
    let path = recent_file_path(&app)?;
    let mut entries = load_entries(&path);
    entries.truncate(MAX_RECENT);
    if prune_missing(&mut entries, |candidate| Path::new(candidate).is_file()) {
        if let Err(error) = store_entries(&path, &entries) {
            eprintln!("Could not persist the pruned recent-files list: {error}");
        }
    }
    Ok(entries)
}

#[tauri::command]
pub fn recent_add(app: AppHandle, path: String) -> Result<Vec<RecentEntry>, String> {
    let normalized = normalize_path(&path);
    if normalized.is_empty() {
        return Err("No file path was provided.".to_string());
    }

    let file = recent_file_path(&app)?;
    let mut entries = load_entries(&file);
    prune_missing(&mut entries, |candidate| Path::new(candidate).is_file());
    let entry = RecentEntry {
        name: name_from_path(&normalized),
        path: normalized,
        opened_at: now_ms(),
    };
    add_entry(&mut entries, entry, MAX_RECENT);
    store_entries(&file, &entries)?;
    Ok(entries)
}

#[tauri::command]
pub fn recent_clear(app: AppHandle) -> Result<(), String> {
    store_entries(&recent_file_path(&app)?, &[])
}

#[cfg(test)]
mod tests {
    use super::super::testutil::TempDir;
    use super::*;
    use std::fs;

    fn entry(path: &str) -> RecentEntry {
        RecentEntry {
            name: name_from_path(path),
            path: path.to_string(),
            opened_at: 1,
        }
    }

    fn paths(entries: &[RecentEntry]) -> Vec<&str> {
        entries.iter().map(|entry| entry.path.as_str()).collect()
    }

    #[test]
    fn add_entry_puts_new_entries_first() {
        let mut entries = Vec::new();
        add_entry(&mut entries, entry("/docs/a.excalidraw"), MAX_RECENT);
        add_entry(&mut entries, entry("/docs/b.excalidraw"), MAX_RECENT);
        assert_eq!(
            paths(&entries),
            vec!["/docs/b.excalidraw", "/docs/a.excalidraw"]
        );
    }

    #[test]
    fn add_entry_deduplicates_and_moves_to_front() {
        let mut entries = Vec::new();
        add_entry(&mut entries, entry("/docs/a.excalidraw"), MAX_RECENT);
        add_entry(&mut entries, entry("/docs/b.excalidraw"), MAX_RECENT);
        add_entry(&mut entries, entry("/docs/a.excalidraw"), MAX_RECENT);
        assert_eq!(
            paths(&entries),
            vec!["/docs/a.excalidraw", "/docs/b.excalidraw"]
        );
    }

    #[test]
    fn add_entry_caps_the_list() {
        let mut entries = Vec::new();
        for index in 0..15 {
            add_entry(
                &mut entries,
                entry(&format!("/docs/{index}.excalidraw")),
                MAX_RECENT,
            );
        }
        assert_eq!(entries.len(), MAX_RECENT);
        assert_eq!(entries.first().unwrap().path, "/docs/14.excalidraw");
        assert_eq!(entries.last().unwrap().path, "/docs/5.excalidraw");
    }

    #[test]
    fn add_entry_respects_a_custom_limit() {
        let mut entries = Vec::new();
        add_entry(&mut entries, entry("/docs/a.excalidraw"), 2);
        add_entry(&mut entries, entry("/docs/b.excalidraw"), 2);
        add_entry(&mut entries, entry("/docs/c.excalidraw"), 2);
        assert_eq!(
            paths(&entries),
            vec!["/docs/c.excalidraw", "/docs/b.excalidraw"]
        );
    }

    #[test]
    fn prune_missing_removes_stale_entries_and_reports_changes() {
        let mut entries = vec![
            entry("/docs/a.excalidraw"),
            entry("/docs/b.excalidraw"),
            entry("/docs/c.excalidraw"),
        ];
        let changed = prune_missing(&mut entries, |path| path != "/docs/b.excalidraw");
        assert!(changed);
        assert_eq!(
            paths(&entries),
            vec!["/docs/a.excalidraw", "/docs/c.excalidraw"]
        );

        let changed_again = prune_missing(&mut entries, |_| true);
        assert!(!changed_again);
    }

    #[test]
    fn name_from_path_returns_the_file_name() {
        let path = std::env::temp_dir()
            .join("diagrams")
            .join("flow.excalidraw");
        let text = path.to_string_lossy();
        assert_eq!(name_from_path(&text), "flow.excalidraw");
        assert_eq!(name_from_path(""), "");
    }

    #[test]
    fn normalize_path_trims_whitespace() {
        assert_eq!(
            normalize_path("  /docs/a.excalidraw \n"),
            "/docs/a.excalidraw"
        );
    }

    #[cfg(windows)]
    #[test]
    fn normalize_path_strips_the_windows_verbatim_prefix() {
        assert_eq!(
            normalize_path(r"\\?\C:\docs\a.excalidraw"),
            r"C:\docs\a.excalidraw"
        );
    }

    #[cfg(windows)]
    #[test]
    fn add_entry_is_case_insensitive_on_windows() {
        let mut entries = Vec::new();
        add_entry(&mut entries, entry(r"C:\docs\Flow.excalidraw"), MAX_RECENT);
        add_entry(&mut entries, entry(r"c:\docs\flow.excalidraw"), MAX_RECENT);
        assert_eq!(entries.len(), 1);
    }

    #[cfg(not(windows))]
    #[test]
    fn add_entry_is_case_sensitive_on_unix() {
        let mut entries = Vec::new();
        add_entry(&mut entries, entry("/docs/Flow.excalidraw"), MAX_RECENT);
        add_entry(&mut entries, entry("/docs/flow.excalidraw"), MAX_RECENT);
        assert_eq!(entries.len(), 2);
    }

    #[test]
    fn store_and_load_roundtrip() {
        let dir = TempDir::new("recent-roundtrip");
        let path = dir.path().join("sub").join("recent.json");
        let entries = vec![entry("/docs/b.excalidraw"), entry("/docs/a.excalidraw")];

        store_entries(&path, &entries).expect("store recent");
        let loaded = load_entries(&path);
        assert_eq!(loaded, entries);
        assert!(
            path.exists(),
            "parent directories are created by atomic_write"
        );
    }

    #[test]
    fn load_returns_empty_for_missing_or_corrupt_files() {
        let dir = TempDir::new("recent-missing");
        let path = dir.path().join("recent.json");

        assert!(load_entries(&path).is_empty());

        fs::write(&path, "not json").unwrap();
        assert!(load_entries(&path).is_empty());

        // Empty paths inside a structurally valid file are ignored.
        let file = RecentFile {
            files: vec![entry("/docs/a.excalidraw"), entry("   ")],
        };
        fs::write(&path, serde_json::to_vec(&file).unwrap()).unwrap();
        assert_eq!(paths(&load_entries(&path)), vec!["/docs/a.excalidraw"]);
    }

    #[test]
    fn stored_file_is_plain_readable_json() {
        let dir = TempDir::new("recent-json");
        let path = dir.path().join("recent.json");
        store_entries(&path, &[entry("/docs/a.excalidraw")]).expect("store recent");

        let value: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let files = value
            .get("files")
            .and_then(|files| files.as_array())
            .unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0]["path"], "/docs/a.excalidraw");
        assert_eq!(files[0]["name"], "a.excalidraw");
        assert!(files[0].get("openedAt").is_some());
    }
}
