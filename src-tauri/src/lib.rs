mod commands;
mod models;
mod python_bridge;
mod state;

use commands::{
    file_finder::{
        get_finder_presets, move_to_trash, quick_look_file, reveal_in_finder, search_files,
    },
    folder_bookmarks::{
        cancel_folder_backup, export_folder_bookmarks, import_folder_bookmarks,
        list_available_terminals, load_folder_bookmarks, open_in_terminal, save_folder_bookmarks,
        start_folder_backup, validate_folder_paths,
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
            load_folder_bookmarks,
            save_folder_bookmarks,
            validate_folder_paths,
            list_available_terminals,
            open_in_terminal,
            export_folder_bookmarks,
            import_folder_bookmarks,
            start_folder_backup,
            cancel_folder_backup,
        ])
        .setup(|app| {
            python_bridge::set_app_handle(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running mtototools");
}
