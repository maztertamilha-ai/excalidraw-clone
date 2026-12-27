//! Writing PNG/SVG exports produced by Excalidraw's own exporters.
//!
//! The frontend sends base64 because Tauri IPC arguments are JSON; keeping the
//! encoding explicit avoids large JSON number arrays for binary PNG data.

use std::path::Path;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde::Serialize;

use super::atomic_write;

/// Upper bound for decoded export payloads (200 MB), to bound memory use.
pub const MAX_EXPORT_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub bytes: usize,
}

pub(crate) fn decode_export(data_base64: &str) -> Result<Vec<u8>, String> {
    let trimmed = data_base64.trim();
    if trimmed.is_empty() {
        return Err("No export data was provided.".to_string());
    }

    // Cheap upper-bound check (4 base64 chars decode to at most 3 bytes) before
    // allocating, so an oversized payload is rejected early.
    let estimated_decoded = (trimmed.len() as u64).saturating_mul(3) / 4;
    let limit_mb = MAX_EXPORT_BYTES / (1024 * 1024);
    if estimated_decoded > MAX_EXPORT_BYTES + 2 {
        return Err(format!(
            "Export is too large. The maximum supported size is {limit_mb} MB."
        ));
    }

    let bytes = STANDARD
        .decode(trimmed)
        .map_err(|error| format!("Export data is not valid base64: {error}"))?;
    if bytes.is_empty() {
        return Err("No export data was provided.".to_string());
    }
    if bytes.len() as u64 > MAX_EXPORT_BYTES {
        return Err(format!(
            "Export is too large ({:.1} MB). The maximum supported size is {limit_mb} MB.",
            bytes.len() as f64 / (1024.0 * 1024.0)
        ));
    }
    Ok(bytes)
}

#[tauri::command]
pub fn write_export(path: String, data_base64: String) -> Result<ExportResult, String> {
    if path.trim().is_empty() {
        return Err("No export path was provided.".to_string());
    }
    let target = Path::new(&path);
    if target.file_name().is_none() {
        return Err(format!("Invalid export path: {path}"));
    }

    let bytes = decode_export(&data_base64)?;
    atomic_write(target, &bytes)?;
    Ok(ExportResult {
        path,
        bytes: bytes.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::super::testutil::TempDir;
    use super::*;
    use std::fs;

    #[test]
    fn decodes_valid_base64() {
        assert_eq!(decode_export("aGVsbG8=").unwrap(), b"hello");
        // Base64 with surrounding whitespace is accepted.
        assert_eq!(decode_export("  aGVsbG8= \n").unwrap(), b"hello");
    }

    #[test]
    fn rejects_empty_and_invalid_payloads() {
        assert!(decode_export("   ").unwrap_err().contains("No export data"));
        assert!(decode_export("not base64 !!")
            .unwrap_err()
            .contains("valid base64"));
        // Malformed padding is rejected as well.
        assert!(decode_export("====").is_err());
    }

    #[test]
    fn write_export_creates_the_file_and_reports_its_size() {
        let dir = TempDir::new("export-write");
        let target = dir.path().join("nested").join("diagram.png");
        let result = write_export(
            target.to_string_lossy().into_owned(),
            "aGVsbG8=".to_string(),
        )
        .expect("write export");

        assert_eq!(result.bytes, 5);
        assert_eq!(Path::new(&result.path), target.as_path());
        assert_eq!(fs::read(&target).unwrap(), b"hello");
    }

    #[test]
    fn write_export_overwrites_existing_files_without_a_backup() {
        let dir = TempDir::new("export-overwrite");
        let target = dir.path().join("diagram.svg");
        let path = target.to_string_lossy().into_owned();

        write_export(path.clone(), "b25l".to_string()).expect("first export"); // "one"
        write_export(path, "dHdv".to_string()).expect("second export"); // "two"

        assert_eq!(fs::read_to_string(&target).unwrap(), "two");
        assert!(!dir.path().join("diagram.svg.bak").exists());
    }

    #[test]
    fn write_export_rejects_blank_paths_and_bad_data_without_writing() {
        let dir = TempDir::new("export-reject");
        let target = dir.path().join("diagram.png");

        assert!(write_export("  ".to_string(), "aGVsbG8=".to_string())
            .unwrap_err()
            .contains("No export path"));
        assert!(
            write_export(target.to_string_lossy().into_owned(), "!!!".to_string())
                .unwrap_err()
                .contains("valid base64")
        );
        assert!(!target.exists());
    }
}
