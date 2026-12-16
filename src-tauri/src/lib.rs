mod commands;
mod models;
mod python_bridge;
mod state;

use commands::{
    file_finder::{
        get_finder_presets, move_to_trash, quick_look_file, reveal_in_finder, search_files,
    },
    image::{save_watermarked_image, scan_image_paths},
    system::{get_settings, open_path, system_status, update_settings},
    text_diff::{read_text_file, write_text_file},
    tools::{get_job, invoke_tool_sync, run_tool_job},
};
use state::AppState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            system_status,
            get_settings,
            update_settings,
            open_path,
            invoke_tool_sync,
            run_tool_job,
            get_job,
            scan_image_paths,
            save_watermarked_image,
            get_finder_presets,
            search_files,
            reveal_in_finder,
            quick_look_file,
            move_to_trash,
            read_text_file,
            write_text_file,
        ])
        .setup(|app| {
            python_bridge::set_app_handle(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running mtototools");
}
