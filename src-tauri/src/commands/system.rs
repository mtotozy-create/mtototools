use std::path::Path;
use std::process::Command;

use serde_json::{json, Value};

use crate::python_bridge::run_worker;

#[tauri::command]
pub fn system_status() -> Result<Value, String> {
    run_worker("system_status", json!({}), |_| {})
}

#[tauri::command]
pub fn get_settings() -> Result<Value, String> {
    run_worker("get_settings", json!({}), |_| {})
}

#[tauri::command]
pub fn update_settings(settings: Value) -> Result<Value, String> {
    run_worker("update_settings", json!({ "settings": settings }), |_| {})
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("Path does not exist: {path}"));
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &path])
            .spawn()
            .map_err(|error| format!("Failed to open path: {error}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|error| format!("Failed to open path: {error}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|error| format!("Failed to open path: {error}"))?;
    }

    Ok(())
}
