use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use luminis_board_core::project::BoardProject;
use luminis_board_core::script_import::new_default_project;
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

const MAX_RECENT_PROJECTS: usize = 30;

#[tauri::command]
pub fn board_create_default_project(title: String) -> BoardProject {
    new_default_project(title)
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn decode_percent_utf8(input: &str) -> Result<String, String> {
    let raw = input.as_bytes();
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' {
            if i + 2 >= raw.len() {
                return Err("Invalid percent-encoded path header.".into());
            }
            let hi = hex_nibble(raw[i + 1])
                .ok_or_else(|| "Invalid percent-encoded path header.".to_string())?;
            let lo = hex_nibble(raw[i + 2])
                .ok_or_else(|| "Invalid percent-encoded path header.".to_string())?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(raw[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "Invalid UTF-8 in path header.".into())
}

fn ensure_no_symlink_escape(root: &Path, target: &Path) -> Result<(), String> {
    let canonical_root = match fs::canonicalize(root) {
        Ok(c) => c,
        Err(_) => return Ok(()),
    };
    let rel = target
        .strip_prefix(root)
        .map_err(|_| "Resolved path escaped project root.".to_string())?;

    let mut cursor = root.to_path_buf();
    for comp in rel.components() {
        cursor.push(comp);
        if let Ok(meta) = fs::symlink_metadata(&cursor) {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Refusing to traverse symbolic link inside project: {}",
                    cursor.display()
                ));
            }
            if let Ok(canon) = fs::canonicalize(&cursor) {
                if !canon.starts_with(&canonical_root) {
                    return Err("Resolved path escaped project root.".to_string());
                }
            }
        }
    }
    Ok(())
}

fn resolve_safe_rel_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut target = root.to_path_buf();
    let mut pushed = false;
    for segment in rel.split(['/', '\\']) {
        if segment.is_empty() || segment == "." {
            continue;
        }
        let seg_path = Path::new(segment);
        let mut comps = seg_path.components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(part)), None) => {
                target.push(part);
                pushed = true;
            }
            _ => {
                return Err(format!("Unsafe relative path segment: {rel}"));
            }
        }
    }
    if !pushed {
        return Err("Relative path must not be empty.".into());
    }
    ensure_no_symlink_escape(root, &target)?;
    Ok(target)
}

fn recent_projects_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;
    Ok(dir.join("recent_projects.json"))
}

fn load_recent_project_paths(app: &AppHandle) -> Vec<String> {
    let Ok(path) = recent_projects_path(app) else {
        return Vec::new();
    };
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

fn record_recent_project_path(app: &AppHandle, path: &Path) {
    let Ok(store_path) = recent_projects_path(app) else {
        return;
    };
    let path_str = path.to_string_lossy().into_owned();
    let mut list = load_recent_project_paths(app);
    list.retain(|existing| !existing.eq_ignore_ascii_case(&path_str));
    list.insert(0, path_str);
    list.truncate(MAX_RECENT_PROJECTS);
    if let Ok(json) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(&store_path, json);
    }
}

fn path_matches_or_within(base: &Path, candidate: &Path) -> bool {
    if base == candidate {
        return true;
    }
    if let (Ok(cb), Ok(cc)) = (fs::canonicalize(base), fs::canonicalize(candidate)) {
        if cc == cb || cc.starts_with(&cb) {
            return true;
        }
    }
    #[cfg(windows)]
    {
        if base
            .to_string_lossy()
            .eq_ignore_ascii_case(&candidate.to_string_lossy())
        {
            return true;
        }
    }
    false
}

fn ensure_authorized_path(app: &AppHandle, path: &Path) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err("Path must not be empty.".to_string());
    }
    let scope = app.fs_scope();
    if scope.is_allowed(path) {
        return Ok(());
    }
    // Allow `.lboard` extension appended by pickSaveBoardFilePath when base path was dialog-selected
    if path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("lboard"))
        .unwrap_or(false)
        && scope.is_allowed(path.with_extension(""))
    {
        return Ok(());
    }
    for recent in load_recent_project_paths(app) {
        if path_matches_or_within(Path::new(&recent), path) {
            return Ok(());
        }
    }
    Err(format!(
        "Access denied: path is outside user-authorized scope ({})",
        path.display()
    ))
}

fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Err("Refusing to write through a symbolic link.".to_string());
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;
        }
    }
    let mut tmp_os = path.as_os_str().to_os_string();
    tmp_os.push(".luminis.tmp");
    let tmp = PathBuf::from(tmp_os);
    fs::write(&tmp, bytes)
        .map_err(|e| format!("Failed to write temp file {}: {e}", tmp.display()))?;
    if let Err(rename_err) = fs::rename(&tmp, path) {
        // Fallback on Windows when replacing an existing destination file
        fs::write(path, bytes)
            .map_err(|e| format!("Failed to write {} ({rename_err}): {e}", path.display()))?;
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

#[tauri::command]
pub fn board_read_file_bytes(
    app: AppHandle,
    path: String,
    rel_path: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let base = Path::new(&path);
    ensure_authorized_path(&app, base)?;
    let target = match rel_path {
        Some(rel) if !rel.is_empty() => resolve_safe_rel_path(base, &rel)?,
        _ => base.to_path_buf(),
    };
    match fs::read(&target) {
        Ok(bytes) => {
            record_recent_project_path(&app, base);
            Ok(tauri::ipc::Response::new(bytes))
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            Err(format!("NOT_FOUND:{}", target.display()))
        }
        Err(err) => Err(format!("Failed to read {}: {err}", target.display())),
    }
}

#[tauri::command]
pub fn board_write_file_bytes(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let encoded_path = request
        .headers()
        .get("x-file-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-file-path header.".to_string())?;
    let file_path = decode_percent_utf8(encoded_path)?;

    let rel_path = match request.headers().get("x-rel-path") {
        Some(val) => {
            let encoded = val
                .to_str()
                .map_err(|_| "Invalid x-rel-path header.".to_string())?;
            let decoded = decode_percent_utf8(encoded)?;
            if decoded.is_empty() {
                None
            } else {
                Some(decoded)
            }
        }
        None => None,
    };

    let base = Path::new(&file_path);
    ensure_authorized_path(&app, base)?;
    let target = match rel_path {
        Some(rel) => resolve_safe_rel_path(base, &rel)?,
        None => base.to_path_buf(),
    };

    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected raw binary payload.".into());
    };

    atomic_write_bytes(&target, bytes)?;
    record_recent_project_path(&app, base);
    Ok(())
}

fn resolve_project_dir_inner(path: String) -> Result<String, String> {
    let root = Path::new(&path);
    if !root.exists() {
        return Err(format!("NOT_FOUND:{path}"));
    }
    if !root.is_dir() {
        return Err(format!("Selected path is not a folder: {path}"));
    }
    if root.join("project.json").is_file() {
        return Ok(path);
    }
    let entries = fs::read_dir(root)
        .map_err(|e| format!("Failed to inspect folder {}: {e}", root.display()))?;
    for entry in entries.flatten() {
        let candidate = entry.path();
        if candidate.is_dir() {
            let ends_lboard = candidate
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.to_ascii_lowercase().ends_with(".lboard"))
                .unwrap_or(false);
            if ends_lboard && candidate.join("project.json").is_file() {
                return Ok(candidate.to_string_lossy().into_owned());
            }
        }
    }
    Err("Selected folder does not contain a Luminis Board project.json file.".into())
}

#[tauri::command]
pub fn board_resolve_project_dir(app: AppHandle, path: String) -> Result<String, String> {
    ensure_authorized_path(&app, Path::new(&path))?;
    let resolved = resolve_project_dir_inner(path)?;
    record_recent_project_path(&app, Path::new(&resolved));
    Ok(resolved)
}

fn prepare_save_dir_inner(path: String, folder_name: String) -> Result<String, String> {
    let root = Path::new(&path);
    let ends_lboard = root
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase().ends_with(".lboard"))
        .unwrap_or(false);
    let target = if ends_lboard || root.join("project.json").is_file() {
        root.to_path_buf()
    } else {
        resolve_safe_rel_path(root, &folder_name)?
    };
    fs::create_dir_all(&target)
        .map_err(|e| format!("Failed to create project folder {}: {e}", target.display()))?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn board_prepare_save_dir(
    app: AppHandle,
    path: String,
    folder_name: String,
) -> Result<String, String> {
    ensure_authorized_path(&app, Path::new(&path))?;
    let created = prepare_save_dir_inner(path, folder_name)?;
    record_recent_project_path(&app, Path::new(&created));
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_percent_utf8_handles_windows_and_unicode_paths() {
        let encoded = "C%3A%5CUsers%5CTest%20User%5C%E6%97%A5%E6%9C%AC%E8%AA%9E.lboard";
        let decoded = decode_percent_utf8(encoded).expect("valid utf-8 percent encoding");
        assert_eq!(decoded, "C:\\Users\\Test User\\日本語.lboard");
    }

    #[test]
    fn decode_percent_utf8_rejects_malformed_escape() {
        assert!(decode_percent_utf8("bad%2").is_err());
        assert!(decode_percent_utf8("bad%ZZ").is_err());
    }

    #[test]
    fn resolve_safe_rel_path_blocks_traversal() {
        let root = Path::new("/tmp/project");
        assert!(resolve_safe_rel_path(root, "../escape.txt").is_err());
        assert!(resolve_safe_rel_path(root, "panels/../../escape.txt").is_err());
        assert!(resolve_safe_rel_path(root, "").is_err());

        let ok = resolve_safe_rel_path(root, "panels/SC01_P01/panel.svg").unwrap();
        assert_eq!(ok, root.join("panels").join("SC01_P01").join("panel.svg"));
    }

    #[test]
    fn prepare_and_resolve_project_dir_round_trip() {
        let base = std::env::temp_dir().join(format!(
            "luminis_board_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();

        let created = prepare_save_dir_inner(
            base.to_string_lossy().into_owned(),
            "Demo.lboard".into(),
        )
        .unwrap();
        let proj_json = Path::new(&created).join("project.json");
        atomic_write_bytes(&proj_json, b"{\"id\":\"p1\"}").unwrap();

        // Resolving either parent dir or direct .lboard dir finds Demo.lboard
        let resolved_from_parent =
            resolve_project_dir_inner(base.to_string_lossy().into_owned()).unwrap();
        assert_eq!(Path::new(&resolved_from_parent), Path::new(&created));

        let resolved_direct = resolve_project_dir_inner(created.clone()).unwrap();
        assert_eq!(Path::new(&resolved_direct), Path::new(&created));

        // Preparing again on an existing project dir reuses it instead of nesting
        let reused =
            prepare_save_dir_inner(created.clone(), "Demo.lboard".into()).unwrap();
        assert_eq!(Path::new(&reused), Path::new(&created));

        let _ = fs::remove_dir_all(&base);
    }
}
