mod commands;
mod sidecar;
mod snapshots;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.maximize();
            }
            let has_updater_key = app
                .config()
                .plugins
                .0
                .get("updater")
                .and_then(|v| v.get("pubkey"))
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if has_updater_key {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_file,
            commands::save_file,
            commands::export_document,
            commands::compute_screenplay_reports,
            commands::compute_novel_reports,
            commands::list_snapshots,
            commands::create_snapshot,
            commands::restore_snapshot,
            commands::compare_snapshot,
            commands::load_sidecar,
            commands::save_sidecar,
            commands::open_project_folder,
            commands::save_binder_files,
            commands::get_recent_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Luminis Prosa");
}
