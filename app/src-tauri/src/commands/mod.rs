//! Tauri commands and shared filesystem helpers.

pub mod export;
pub mod recent;
pub mod scene;

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_TMP_ID: AtomicU64 = AtomicU64::new(0);

/// Milliseconds since the Unix epoch (0 if the system clock is set before 1970).
pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// Write `bytes` to a uniquely named temporary file next to `path`, flush it to
/// disk, then rename it over `path`. An interrupted write therefore leaves either
/// the previous file or the complete new file, never a truncated one.
///
/// Missing parent directories are created. On Windows `fs::rename` replaces an
/// existing destination file; if the destination is a directory the rename fails
/// and the temporary file is removed.
pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)
        .map_err(|error| format!("Could not create folder {}: {error}", parent.display()))?;

    let file_name = path
        .file_name()
        .ok_or_else(|| format!("Invalid file path: {}", path.display()))?;
    let tmp_path = parent.join(format!(
        ".{}.{}.{}.tmp",
        file_name.to_string_lossy(),
        std::process::id(),
        NEXT_TMP_ID.fetch_add(1, Ordering::Relaxed)
    ));

    let write_result = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(error) = write_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Could not write a temporary file for {}: {error}",
            path.display()
        ));
    }

    if let Err(error) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Could not replace {}: {error}", path.display()));
    }

    Ok(())
}

#[cfg(test)]
pub(crate) mod testutil {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_DIR_ID: AtomicU64 = AtomicU64::new(0);

    /// Self-cleaning unique directory for filesystem tests.
    pub(crate) struct TempDir(PathBuf);

    impl TempDir {
        pub(crate) fn new(label: &str) -> Self {
            let id = NEXT_DIR_ID.fetch_add(1, Ordering::SeqCst);
            let dir = std::env::temp_dir().join(format!(
                "excalidraw-desktop-test-{label}-{}-{id}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }

        pub(crate) fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testutil::TempDir;
    use super::*;

    #[test]
    fn atomic_write_creates_parent_directories() {
        let dir = TempDir::new("atomic-create");
        let target = dir.path().join("nested").join("deeper").join("file.json");
        atomic_write(&target, b"hello").expect("write should succeed");
        assert_eq!(fs::read(&target).expect("read target"), b"hello");
    }

    #[test]
    fn atomic_write_replaces_existing_file_and_cleans_up_temp_files() {
        let dir = TempDir::new("atomic-replace");
        let target = dir.path().join("data.bin");
        atomic_write(&target, b"first").expect("first write");
        atomic_write(&target, b"second").expect("second write");
        assert_eq!(fs::read(&target).expect("read target"), b"second");

        let names: Vec<String> = fs::read_dir(dir.path())
            .expect("read dir")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(names, vec!["data.bin".to_string()]);
    }

    #[test]
    fn atomic_write_fails_cleanly_when_target_is_a_directory() {
        let dir = TempDir::new("atomic-dir");
        let target = dir.path().join("folder");
        fs::create_dir(&target).expect("create target dir");
        assert!(atomic_write(&target, b"payload").is_err());
        assert!(target.is_dir());
        let names: Vec<String> = fs::read_dir(dir.path())
            .expect("read dir")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(
            names,
            vec!["folder".to_string()],
            "temp file must be removed"
        );
    }

    #[test]
    fn atomic_write_requires_a_file_name() {
        let dir = TempDir::new("atomic-noname");
        // A path ending in `..` has no file_name.
        let target = dir.path().join("sub").join("..");
        assert!(atomic_write(&target, b"payload").is_err());
    }

    #[test]
    fn now_ms_is_a_recent_unix_timestamp() {
        assert!(now_ms() > 1_600_000_000_000);
    }
}
