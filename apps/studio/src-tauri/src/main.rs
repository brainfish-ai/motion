// Hides the extra console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod export;
mod film;
mod mcp;
mod session;

use tauri::Manager;

/// WebKitGTK paints a blank window when its DMA-BUF renderer has no GPU render
/// node to use, as in most virtual machines and remote desktops.
#[cfg(target_os = "linux")]
fn use_software_rendering_without_a_gpu() {
    const FLAG: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    let has_render_node = std::fs::read_dir("/dev/dri").is_ok_and(|entries| {
        entries
            .flatten()
            .any(|e| e.file_name().to_string_lossy().starts_with("renderD"))
    });
    if !has_render_node && std::env::var_os(FLAG).is_none() {
        // SAFETY: runs first thing in `main`, before any other thread exists.
        unsafe { std::env::set_var(FLAG, "1") };
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    use_software_rendering_without_a_gpu();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let config = app.path().app_config_dir()?;
            app.manage(session::Session::new(&config)?);
            app.manage(commands::Spend::default());
            app.manage(commands::Renders::default());
            app.manage(commands::Running::default());
            app.manage(film::Films::default());
            app.manage(mcp::Mcp::default());

            let handle = app.handle().clone();
            let enabled = session::lock(&app.state::<session::Session>().routing)?
                .permissions
                .mcp_http;
            if enabled {
                tauri::async_runtime::spawn(async move {
                    // A busy port leaves the app usable; the status pill shows the server as off.
                    if let Err(error) = handle.state::<mcp::Mcp>().set(&handle, true).await {
                        eprintln!("{error}");
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_snapshot,
            commands::open_sample,
            commands::open_folder,
            commands::pick_folder,
            commands::create_project,
            commands::dispatch,
            commands::undo,
            commands::redo,
            commands::create_thread,
            commands::propose_turn,
            commands::cancel_turn,
            commands::steer_turn,
            commands::asset_preview,
            commands::apply_turn,
            commands::get_routing,
            commands::save_routing,
            commands::set_api_key,
            commands::delete_api_key,
            commands::key_status,
            commands::test_connection,
            commands::mcp_info,
            commands::mcp_set_enabled,
            commands::export_bundle,
            commands::export_still,
            commands::export_video_frame,
            commands::export_video,
            commands::pick_audio_file,
            film::render_film_frame,
            film::cancel_film_render,
            commands::list_assets,
            commands::submit_render,
        ])
        .run(tauri::generate_context!())
        .expect("Motion Studio failed to start");
}
