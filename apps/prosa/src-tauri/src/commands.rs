use std::fs;
use std::path::Path;

use chrono::Utc;
use luminis_core::diff::{diff_text_redline, RedlineDiff};
use luminis_core::docx::import_docx;
use luminis_core::export::{
    export_novel_docx, export_novel_epub, export_novel_pdf_with_options,
    export_panel_pdf_with_options, export_screenplay_docx, export_screenplay_pdf_with_options,
    NovelPdfOptions, PanelPdfOptions, ScreenplayPdfOptions,
};
use luminis_core::fdx::{export_fdx, import_fdx};
use luminis_core::fountain::{parse_fountain, serialize_fountain};
use luminis_core::markdown::{parse_novel_markdown, serialize_novel_markdown};
use luminis_core::pagination::paginate_screenplay;
use luminis_core::panel::{
    is_panel_script_markdown, parse_panel_markdown, serialize_panel_markdown,
    serialize_panel_plain_script,
};
use luminis_core::reports::{
    build_novel_reports, build_screenplay_reports, NovelReports, ScreenplayReports,
};
use luminis_core::sidecar::LuminisSidecar;
use luminis_core::{
    DocumentKind, DocumentPayload, InlineRun, NovelBlock, NovelDoc, NovelLayout, PanelScriptDoc,
    PaperSize, ScreenplayBlock, ScreenplayDoc,
};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_fs::FsExt;

use crate::sidecar;
use crate::snapshots::{self, RecentFileEntry, SnapshotInfo};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileResult {
    pub path: Option<String>,
    pub kind: DocumentKind,
    pub title: String,
    pub document: DocumentPayload,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub kind: DocumentKind,
    pub format: String,
    pub output_path: String,
    pub document: DocumentPayload,
    pub paper_size: PaperSize,
    pub novel_layout: NovelLayout,
    pub show_scene_numbers: bool,
    pub auto_contd: bool,
    #[serde(default = "default_true")]
    pub show_more_contd: bool,
    #[serde(default = "default_true")]
    pub include_title_page: bool,
    #[serde(default = "default_true")]
    pub page_break_per_comic_page: bool,
    #[serde(default)]
    pub watermark: Option<String>,
    #[serde(default)]
    pub excluded_scene_ids: Vec<String>,
    #[serde(default)]
    pub omitted_scene_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BinderFileEntry {
    pub path: String,
    pub name: String,
    pub kind: DocumentKind,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFolderResult {
    pub folder_path: String,
    pub folder_name: String,
    pub kind: DocumentKind,
    pub files: Vec<BinderFileEntry>,
}

fn infer_title(path: &str, payload: &DocumentPayload) -> String {
    match payload {
        DocumentPayload::Screenplay(doc) => {
            for entry in &doc.title_page {
                if entry.key.eq_ignore_ascii_case("title") {
                    if let Some(first) = entry.values.first() {
                        if !first.trim().is_empty() {
                            return first.trim().to_string();
                        }
                    }
                }
            }
        }
        DocumentPayload::Novel(doc) => {
            if !doc.metadata.title.trim().is_empty() {
                return doc.metadata.title.trim().to_string();
            }
        }
        DocumentPayload::Panel(doc) => {
            if !doc.title.trim().is_empty() {
                return doc.title.trim().to_string();
            }
        }
    }
    Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled")
        .to_string()
}

fn serialize_payload(document: &DocumentPayload) -> String {
    match document {
        DocumentPayload::Screenplay(doc) => serialize_fountain(doc),
        DocumentPayload::Novel(doc) => serialize_novel_markdown(doc),
        DocumentPayload::Panel(doc) => serialize_panel_markdown(doc),
    }
}

fn paths_match(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    if let (Ok(ca), Ok(cb)) = (fs::canonicalize(a), fs::canonicalize(b)) {
        if ca == cb {
            return true;
        }
    }
    #[cfg(windows)]
    {
        if a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()) {
            return true;
        }
    }
    false
}

fn ensure_authorized_path(
    app: &AppHandle,
    path: &Path,
    allow_recent: bool,
) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err("Path must not be empty.".to_string());
    }
    if app.fs_scope().is_allowed(path) {
        return Ok(());
    }
    if allow_recent {
        if let Ok(recents) = snapshots::get_recent_files(app) {
            if recents.iter().any(|r| paths_match(Path::new(&r.path), path)) {
                return Ok(());
            }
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
                .map_err(|e| format!("Failed to create directory: {e}"))?;
        }
    }
    let tmp = path.with_extension("luminis.tmp");
    fs::write(&tmp, bytes).map_err(|e| format!("Failed to write temp file: {e}"))?;
    if let Err(rename_err) = fs::rename(&tmp, path) {
        // Fallback on Windows if target exists and rename collides
        fs::write(path, bytes).map_err(|e| format!("Failed to write file ({rename_err}): {e}"))?;
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

#[tauri::command]
pub fn open_file(app: AppHandle, path: String) -> Result<OpenFileResult, String> {
    ensure_authorized_path(&app, Path::new(&path), true)?;
    let ext = Path::new(&path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ext == "docx" {
        let bytes = fs::read(&path).map_err(|e| format!("Failed to read .docx file: {e}"))?;
        let (kind, payload) = import_docx(&bytes)?;
        let title = infer_title(&path, &payload);
        // Imported DOCX has path: None so saving prompts for a .md or .fountain target instead of overwriting .docx
        return Ok(OpenFileResult {
            path: None,
            kind,
            title,
            document: payload,
        });
    }

    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {e}"))?;

    if ext == "fdx" {
        let doc = import_fdx(&raw)?;
        let payload = DocumentPayload::Screenplay(doc);
        let title = infer_title(&path, &payload);
        // Imported FDX has path: None so saving prompts for a .fountain target instead of overwriting .fdx
        return Ok(OpenFileResult {
            path: None,
            kind: DocumentKind::Screenplay,
            title,
            document: payload,
        });
    }

    let (kind, payload) = if ext == "md" || ext == "markdown" {
        if is_panel_script_markdown(&raw) {
            (
                DocumentKind::Panel,
                DocumentPayload::Panel(parse_panel_markdown(&raw)),
            )
        } else {
            (
                DocumentKind::Novel,
                DocumentPayload::Novel(parse_novel_markdown(&raw)),
            )
        }
    } else {
        (
            DocumentKind::Screenplay,
            DocumentPayload::Screenplay(parse_fountain(&raw)),
        )
    };

    let title = infer_title(&path, &payload);
    let _ = snapshots::record_recent_file(&app, &path, &title, kind);
    let snap_doc_id = sidecar::load_sidecar(&path)
        .ok()
        .flatten()
        .map(|s| s.doc_id);
    let snap_key = snapshots::resolve_snapshot_key(&path, snap_doc_id.as_deref());
    let _ = snapshots::save_snapshot(&app, &snap_key, &raw, Some("Opened".to_string()), true);

    Ok(OpenFileResult {
        path: Some(path),
        kind,
        title,
        document: payload,
    })
}

#[tauri::command]
pub fn save_file(
    app: AppHandle,
    path: String,
    kind: DocumentKind,
    document: DocumentPayload,
) -> Result<String, String> {
    ensure_authorized_path(&app, Path::new(&path), true)?;
    let text = serialize_payload(&document);
    atomic_write_bytes(Path::new(&path), text.as_bytes())?;

    let title = infer_title(&path, &document);
    let _ = snapshots::record_recent_file(&app, &path, &title, kind);
    let snap_doc_id = sidecar::load_sidecar(&path)
        .ok()
        .flatten()
        .map(|s| s.doc_id);
    let snap_key = snapshots::resolve_snapshot_key(&path, snap_doc_id.as_deref());
    let _ = snapshots::save_snapshot(&app, &snap_key, &text, None, true);

    Ok(Utc::now().to_rfc3339())
}

fn filter_screenplay_for_compile(
    doc: &ScreenplayDoc,
    excluded: &[String],
    omitted: &[String],
) -> ScreenplayDoc {
    if excluded.is_empty() && omitted.is_empty() {
        return doc.clone();
    }
    let mut blocks: Vec<ScreenplayBlock> = Vec::new();
    let mut skipping = false;

    for block in &doc.blocks {
        if let ScreenplayBlock::SceneHeading {
            id, scene_number, ..
        } = block
        {
            if excluded.iter().any(|x| x == id) {
                skipping = true;
                continue;
            }
            if omitted.iter().any(|x| x == id) {
                skipping = true;
                blocks.push(ScreenplayBlock::SceneHeading {
                    id: id.clone(),
                    runs: vec![InlineRun::plain("OMITTED")],
                    scene_number: scene_number.clone(),
                    forced: true,
                });
                continue;
            }
            skipping = false;
        }
        if !skipping {
            blocks.push(block.clone());
        }
    }

    ScreenplayDoc {
        title_page: doc.title_page.clone(),
        blocks,
    }
}

fn filter_novel_for_compile(doc: &NovelDoc, excluded: &[String]) -> NovelDoc {
    if excluded.is_empty() {
        return doc.clone();
    }
    let mut blocks: Vec<NovelBlock> = Vec::new();
    let mut skipping = false;

    for block in &doc.blocks {
        match block {
            NovelBlock::ChapterHeading { id, .. } | NovelBlock::SceneHeading { id, .. } => {
                skipping = excluded.iter().any(|x| x == id);
                if !skipping {
                    blocks.push(block.clone());
                }
            }
            _ => {
                if !skipping {
                    blocks.push(block.clone());
                }
            }
        }
    }

    NovelDoc {
        metadata: doc.metadata.clone(),
        blocks,
    }
}

fn filter_panel_for_compile(doc: &PanelScriptDoc, excluded: &[String]) -> PanelScriptDoc {
    if excluded.is_empty() {
        return doc.clone();
    }
    let containers = doc
        .containers
        .iter()
        .filter(|c| !excluded.iter().any(|x| x == &c.id))
        .cloned()
        .collect();
    PanelScriptDoc {
        format: doc.format,
        title: doc.title.clone(),
        author: doc.author.clone(),
        issue_or_episode: doc.issue_or_episode.clone(),
        containers,
    }
}

#[tauri::command]
pub fn export_document(app: AppHandle, req: ExportRequest) -> Result<String, String> {
    ensure_authorized_path(&app, Path::new(&req.output_path), false)?;
    let filtered_doc = match &req.document {
        DocumentPayload::Screenplay(doc) => DocumentPayload::Screenplay(
            filter_screenplay_for_compile(doc, &req.excluded_scene_ids, &req.omitted_scene_ids),
        ),
        DocumentPayload::Novel(doc) => {
            DocumentPayload::Novel(filter_novel_for_compile(doc, &req.excluded_scene_ids))
        }
        DocumentPayload::Panel(doc) => {
            DocumentPayload::Panel(filter_panel_for_compile(doc, &req.excluded_scene_ids))
        }
    };

    let bytes: Vec<u8> = match (req.kind, req.format.as_str(), &filtered_doc) {
        (DocumentKind::Screenplay, "pdf", DocumentPayload::Screenplay(doc)) => {
            export_screenplay_pdf_with_options(
                doc,
                &ScreenplayPdfOptions {
                    paper: req.paper_size,
                    show_scene_numbers: req.show_scene_numbers,
                    auto_contd: req.auto_contd,
                    show_more_contd: req.show_more_contd,
                    include_title_page: req.include_title_page,
                    watermark: req.watermark.clone(),
                },
            )?
        }
        (DocumentKind::Screenplay, "fdx", DocumentPayload::Screenplay(doc)) => {
            export_fdx(doc).into_bytes()
        }
        (DocumentKind::Screenplay, "docx", DocumentPayload::Screenplay(doc)) => {
            export_screenplay_docx(doc, req.paper_size)?
        }
        (DocumentKind::Screenplay, "fountain", DocumentPayload::Screenplay(doc)) => {
            serialize_fountain(doc).into_bytes()
        }
        (DocumentKind::Novel, "pdf", DocumentPayload::Novel(doc)) => {
            export_novel_pdf_with_options(
                doc,
                &NovelPdfOptions {
                    layout: req.novel_layout,
                    include_cover_page: req.include_title_page,
                    watermark: req.watermark.clone(),
                },
            )?
        }
        (DocumentKind::Novel, "epub", DocumentPayload::Novel(doc)) => export_novel_epub(doc)?,
        (DocumentKind::Novel, "docx", DocumentPayload::Novel(doc)) => {
            export_novel_docx(doc, req.novel_layout)?
        }
        (DocumentKind::Novel, "markdown", DocumentPayload::Novel(doc)) => {
            serialize_novel_markdown(doc).into_bytes()
        }
        (DocumentKind::Panel, "pdf", DocumentPayload::Panel(doc)) => {
            export_panel_pdf_with_options(
                doc,
                &PanelPdfOptions {
                    paper: req.paper_size,
                    include_title_page: req.include_title_page,
                    page_break_per_comic_page: req.page_break_per_comic_page,
                    watermark: req.watermark.clone(),
                },
            )?
        }
        (DocumentKind::Panel, "txt", DocumentPayload::Panel(doc)) => {
            serialize_panel_plain_script(doc).into_bytes()
        }
        (DocumentKind::Panel, "markdown", DocumentPayload::Panel(doc)) => {
            serialize_panel_markdown(doc).into_bytes()
        }
        _ => return Err("Unsupported document kind and export format combination".to_string()),
    };

    atomic_write_bytes(Path::new(&req.output_path), &bytes)?;
    Ok(req.output_path)
}

#[tauri::command]
pub fn compute_screenplay_reports(
    doc: ScreenplayDoc,
    paper_size: PaperSize,
    auto_contd: bool,
) -> ScreenplayReports {
    let paginated = paginate_screenplay(&doc, paper_size, auto_contd);
    build_screenplay_reports(&doc, &paginated)
}

#[tauri::command]
pub fn compute_novel_reports(doc: NovelDoc) -> NovelReports {
    build_novel_reports(&doc)
}

#[tauri::command]
pub fn list_snapshots(
    app: AppHandle,
    path: String,
    doc_id: Option<String>,
) -> Result<Vec<SnapshotInfo>, String> {
    let key = snapshots::resolve_snapshot_key(&path, doc_id.as_deref());
    let mut snaps = snapshots::list_snapshots(&app, &key)?;
    if snaps.is_empty() && key != path {
        snaps = snapshots::list_snapshots(&app, &path)?;
    }
    Ok(snaps)
}

#[tauri::command]
pub fn create_snapshot(
    app: AppHandle,
    path: String,
    kind: DocumentKind,
    document: DocumentPayload,
    label: Option<String>,
    doc_id: Option<String>,
) -> Result<Option<SnapshotInfo>, String> {
    let _ = kind;
    let text = serialize_payload(&document);
    let key = snapshots::resolve_snapshot_key(&path, doc_id.as_deref());
    snapshots::save_snapshot(&app, &key, &text, label, false)
}

#[tauri::command]
pub fn restore_snapshot(
    app: AppHandle,
    path: String,
    snapshot_id: String,
    kind: DocumentKind,
    doc_id: Option<String>,
) -> Result<DocumentPayload, String> {
    let key = snapshots::resolve_snapshot_key(&path, doc_id.as_deref());
    let raw = snapshots::read_snapshot(&app, &key, &snapshot_id)
        .or_else(|_| snapshots::read_snapshot(&app, &path, &snapshot_id))?;
    Ok(match kind {
        DocumentKind::Screenplay => DocumentPayload::Screenplay(parse_fountain(&raw)),
        DocumentKind::Novel => DocumentPayload::Novel(parse_novel_markdown(&raw)),
        DocumentKind::Panel => DocumentPayload::Panel(parse_panel_markdown(&raw)),
    })
}

#[tauri::command]
pub fn compare_snapshot(
    app: AppHandle,
    path: String,
    snapshot_id: String,
    document: DocumentPayload,
    doc_id: Option<String>,
) -> Result<RedlineDiff, String> {
    let key = snapshots::resolve_snapshot_key(&path, doc_id.as_deref());
    let old_text = snapshots::read_snapshot(&app, &key, &snapshot_id)
        .or_else(|_| snapshots::read_snapshot(&app, &path, &snapshot_id))?;
    let current_text = serialize_payload(&document);
    Ok(diff_text_redline(&old_text, &current_text))
}

#[tauri::command]
pub fn load_sidecar(app: AppHandle, path: String) -> Result<Option<LuminisSidecar>, String> {
    ensure_authorized_path(&app, Path::new(&path), true)?;
    sidecar::load_sidecar(&path)
}

#[tauri::command]
pub fn save_sidecar(
    app: AppHandle,
    path: String,
    data: LuminisSidecar,
) -> Result<Option<String>, String> {
    ensure_authorized_path(&app, Path::new(&path), true)?;
    sidecar::save_sidecar(&path, &data)
}

#[tauri::command]
pub fn open_project_folder(
    app: AppHandle,
    folder_path: String,
) -> Result<ProjectFolderResult, String> {
    ensure_authorized_path(&app, Path::new(&folder_path), false)?;
    let root = Path::new(&folder_path);
    if !root.is_dir() {
        return Err("Selected path is not a folder".to_string());
    }
    let mut entries: Vec<BinderFileEntry> = Vec::new();
    let rd = fs::read_dir(root).map_err(|e| format!("Failed to read folder: {e}"))?;
    let mut paths: Vec<std::path::PathBuf> = rd
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| p.is_file())
        .collect();
    paths.sort();

    let mut fountain_count = 0usize;
    let mut md_count = 0usize;

    for p in paths {
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let kind = if ext == "fountain" {
            fountain_count += 1;
            DocumentKind::Screenplay
        } else if ext == "md" || ext == "markdown" {
            md_count += 1;
            DocumentKind::Novel
        } else {
            continue;
        };
        if let Ok(content) = fs::read_to_string(&p) {
            let name = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("untitled")
                .to_string();
            entries.push(BinderFileEntry {
                path: p.to_string_lossy().to_string(),
                name,
                kind,
                content,
            });
        }
    }

    let project_kind = if fountain_count > md_count {
        DocumentKind::Screenplay
    } else {
        DocumentKind::Novel
    };
    let folder_name = root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Project")
        .to_string();

    Ok(ProjectFolderResult {
        folder_path,
        folder_name,
        kind: project_kind,
        files: entries,
    })
}

#[tauri::command]
pub fn save_binder_files(
    app: AppHandle,
    files: Vec<BinderFileEntry>,
) -> Result<String, String> {
    for f in &files {
        ensure_authorized_path(&app, Path::new(&f.path), true)?;
        atomic_write_bytes(Path::new(&f.path), f.content.as_bytes())?;
    }
    Ok(Utc::now().to_rfc3339())
}

#[tauri::command]
pub fn get_recent_files(app: AppHandle) -> Result<Vec<RecentFileEntry>, String> {
    snapshots::get_recent_files(&app)
}
