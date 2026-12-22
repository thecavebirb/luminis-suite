use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use luminis_core::DocumentKind;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

const MAX_SNAPSHOTS_PER_FILE: usize = 30;
const MAX_RECENT_FILES: usize = 15;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotInfo {
    pub id: String,
    pub created_at: String,
    pub label: Option<String>,
    pub bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentFileEntry {
    pub path: String,
    pub title: String,
    pub kind: DocumentKind,
    pub opened_at: String,
}

fn app_data_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;
    Ok(dir)
}

fn path_hash(path: &str) -> String {
    let normalized = path.trim().to_ascii_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    hex::encode(hasher.finalize())
}

fn snapshots_dir_for(app: &AppHandle, doc_key: &str) -> Result<PathBuf, String> {
    let dir = app_data_root(app)?
        .join("snapshots")
        .join(path_hash(doc_key));
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create snapshot dir: {e}"))?;
    Ok(dir)
}

/// Resolves the snapshot directory key: prefers a stable `doc_id` (from `.luminis.json`)
/// so renaming or moving a file preserves its snapshot history, falling back to `doc_path`.
pub fn resolve_snapshot_key(doc_path: &str, doc_id: Option<&str>) -> String {
    if let Some(id) = doc_id {
        let trimmed = id.trim();
        if !trimmed.is_empty() {
            return format!("docid::{trimmed}");
        }
    }
    doc_path.to_string()
}

pub fn list_snapshots(app: &AppHandle, doc_path: &str) -> Result<Vec<SnapshotInfo>, String> {
    let dir = snapshots_dir_for(app, doc_path)?;
    let meta_path = dir.join("meta.json");
    if !meta_path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&meta_path)
        .map_err(|e| format!("Failed to read snapshot index: {e}"))?;
    let mut entries: Vec<SnapshotInfo> = serde_json::from_str(&raw).unwrap_or_default();
    entries.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(entries)
}

pub fn save_snapshot(
    app: &AppHandle,
    doc_path: &str,
    content: &str,
    label: Option<String>,
    only_if_stale_or_changed: bool,
) -> Result<Option<SnapshotInfo>, String> {
    let dir = snapshots_dir_for(app, doc_path)?;
    let mut entries = list_snapshots(app, doc_path)?;

    if only_if_stale_or_changed {
        if let Some(latest) = entries.first() {
            let latest_file = dir.join(format!("{}.snap", latest.id));
            if let Ok(prev_text) = fs::read_to_string(&latest_file) {
                if prev_text == content {
                    return Ok(None);
                }
            }
            if let Ok(prev_ts) = chrono::DateTime::parse_from_rfc3339(&latest.created_at) {
                let elapsed = Utc::now().signed_duration_since(prev_ts.with_timezone(&Utc));
                if elapsed.num_seconds() < 300 && label.is_none() {
                    return Ok(None);
                }
            }
        }
    }

    let now = Utc::now();
    let id = format!("{}", now.format("%Y%m%dT%H%M%S%.3fZ"));
    let snap_file = dir.join(format!("{id}.snap"));
    fs::write(&snap_file, content.as_bytes())
        .map_err(|e| format!("Failed to write snapshot: {e}"))?;

    let info = SnapshotInfo {
        id: id.clone(),
        created_at: now.to_rfc3339(),
        label,
        bytes: content.len(),
    };
    entries.insert(0, info.clone());

    while entries.len() > MAX_SNAPSHOTS_PER_FILE {
        if let Some(removed) = entries.pop() {
            let _ = fs::remove_file(dir.join(format!("{}.snap", removed.id)));
        }
    }

    let meta_json = serde_json::to_string_pretty(&entries)
        .map_err(|e| format!("Failed to serialize snapshot meta: {e}"))?;
    fs::write(dir.join("meta.json"), meta_json)
        .map_err(|e| format!("Failed to write snapshot index: {e}"))?;

    Ok(Some(info))
}

pub fn is_valid_snapshot_id(snapshot_id: &str) -> bool {
    !snapshot_id.is_empty()
        && !snapshot_id.contains("..")
        && snapshot_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

pub fn read_snapshot(app: &AppHandle, doc_path: &str, snapshot_id: &str) -> Result<String, String> {
    if !is_valid_snapshot_id(snapshot_id) {
        return Err("Invalid snapshot id".to_string());
    }
    let dir = snapshots_dir_for(app, doc_path)?;
    let snap_file = dir.join(format!("{snapshot_id}.snap"));
    fs::read_to_string(&snap_file).map_err(|e| format!("Failed to read snapshot: {e}"))
}

pub fn record_recent_file(
    app: &AppHandle,
    path: &str,
    title: &str,
    kind: DocumentKind,
) -> Result<(), String> {
    let root = app_data_root(app)?;
    let recent_path = root.join("recent.json");
    let mut list: Vec<RecentFileEntry> = if recent_path.exists() {
        fs::read_to_string(&recent_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    list.retain(|e| !e.path.eq_ignore_ascii_case(path));
    list.insert(
        0,
        RecentFileEntry {
            path: path.to_string(),
            title: title.to_string(),
            kind,
            opened_at: Utc::now().to_rfc3339(),
        },
    );
    list.truncate(MAX_RECENT_FILES);

    let serialized = serde_json::to_string_pretty(&list)
        .map_err(|e| format!("Failed to serialize recent files: {e}"))?;
    fs::write(&recent_path, serialized)
        .map_err(|e| format!("Failed to write recent files: {e}"))?;
    Ok(())
}

pub fn get_recent_files(app: &AppHandle) -> Result<Vec<RecentFileEntry>, String> {
    let root = app_data_root(app)?;
    let recent_path = root.join("recent.json");
    if !recent_path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&recent_path)
        .map_err(|e| format!("Failed to read recent files: {e}"))?;
    let list: Vec<RecentFileEntry> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(list
        .into_iter()
        .filter(|e| Path::new(&e.path).exists())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_id_validation_blocks_traversal_and_drive_prefixes() {
        assert!(is_valid_snapshot_id("20260401T120000.123Z"));
        assert!(!is_valid_snapshot_id(""));
        assert!(!is_valid_snapshot_id("../escape"));
        assert!(!is_valid_snapshot_id("a/b"));
        assert!(!is_valid_snapshot_id("a\\b"));
        assert!(!is_valid_snapshot_id("C:escape"));
    }
}
