use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::models::WorkerEvent;

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

pub fn set_app_handle(handle: AppHandle) {
    let _ = APP_HANDLE.set(handle);
}

fn python_executable(root: &Path) -> Result<String, String> {
    let mut candidates = Vec::new();
    if let Ok(value) = std::env::var("MTOTOTOOLS_PYTHON") {
        if !value.trim().is_empty() {
            candidates.push(value);
        }
    }

    // 优先检查项目根目录下的虚拟环境
    let venv_unix = root.join(".venv").join("bin").join("python3");
    if venv_unix.exists() {
        candidates.push(venv_unix.to_string_lossy().to_string());
    }
    let venv_win = root.join(".venv").join("Scripts").join("python.exe");
    if venv_win.exists() {
        candidates.push(venv_win.to_string_lossy().to_string());
    }

    candidates.extend(
        [
            "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3",
            "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3",
            "/Library/Frameworks/Python.framework/Versions/3.10/bin/python3",
            "/opt/homebrew/bin/python3",
            "/usr/local/bin/python3",
            "python3",
            "python",
            "/usr/bin/python3",
        ]
        .iter()
        .map(|value| value.to_string()),
    );

    let mut checked = Vec::new();
    for candidate in candidates {
        if checked.iter().any(|item: &String| item == &candidate) {
            continue;
        }
        checked.push(candidate.clone());
        if python_meets_version(&candidate) {
            return Ok(candidate);
        }
    }

    Err(format!(
        "No usable Python 3.10+ environment found. Please install Python 3.10+ or set the MTOTOTOOLS_PYTHON environment variable. Checked: {}",
        checked.join(", ")
    ))
}

fn python_meets_version(candidate: &str) -> bool {
    Command::new(candidate)
        .arg("-c")
        .arg("import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

/// 启动 Python Worker 并通过 stdin 发送 JSON 请求、stdout 逐行接收 WorkerEvent
pub fn run_worker<F>(command: &str, mut payload: Value, mut on_event: F) -> Result<Value, String>
where
    F: FnMut(WorkerEvent),
{
    let (root, worker) = resolve_worker_paths()?;
    if !worker.exists() {
        return Err(format!("Python worker not found: {}", worker.display()));
    }

    if let Value::Object(ref mut object) = payload {
        object.insert("command".to_string(), json!(command));
    } else {
        payload = json!({ "command": command });
    }

    let request_text = serde_json::to_string(&payload)
        .map_err(|error| format!("Failed to serialize worker request: {error}"))?;

    let python = python_executable(&root)?;
    let mut child = Command::new(python)
        .arg(worker)
        .arg("--stdin")
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Failed to spawn Python worker: {error}"))?;

    // 通过 stdin 传入 JSON 请求，避免大批量文件列表超过命令行参数长度上限
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(request_text.as_bytes())
            .map_err(|error| format!("Failed to write Python worker request: {error}"))?;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Unable to read Python worker stdout".to_string())?;
    let reader = BufReader::new(stdout);
    let mut final_result: Option<Result<Value, String>> = None;

    for line in reader.lines() {
        let line = line.map_err(|error| format!("Failed to read Python worker output: {error}"))?;
        if line.trim().is_empty() {
            continue;
        }
        let event: WorkerEvent = serde_json::from_str(&line)
            .map_err(|error| format!("Failed to parse Python worker output: {error}; line={line}"))?;
        if event.event_type == "result" {
            if event.ok == Some(true) {
                final_result = Some(Ok(event.result.clone().unwrap_or(Value::Null)));
            } else {
                final_result = Some(Err(
                    event
                        .error
                        .clone()
                        .unwrap_or_else(|| "Python worker execution failed".to_string()),
                ));
            }
        }
        on_event(event);
    }

    let output = child
        .wait_with_output()
        .map_err(|error| format!("Failed to wait for Python worker exit: {error}"))?;
    if !output.status.success() && final_result.is_none() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Python worker exited unexpectedly: {}", stderr.trim()));
    }

    match final_result {
        Some(Ok(result)) => Ok(result),
        Some(Err(error)) => Err(error),
        None => Err("Python worker returned no result".to_string()),
    }
}

fn resolve_worker_paths() -> Result<(PathBuf, PathBuf), String> {
    let cwd = std::env::current_dir().map_err(|error| format!("Unable to get current directory: {error}"))?;
    let cwd_worker = cwd.join("scripts").join("tauri_worker.py");
    if cwd_worker.exists() {
        return Ok((cwd, cwd_worker));
    }

    // tauri dev 启动时 cwd 可能是 src-tauri，向上查找项目根
    for root in candidate_roots(&cwd) {
        let worker = root.join("scripts").join("tauri_worker.py");
        if worker.exists() {
            return Ok((root, worker));
        }
    }

    if let Some(handle) = APP_HANDLE.get() {
        if let Ok(resource_dir) = handle.path().resource_dir() {
            for root in [resource_dir.clone(), resource_dir.join("_up_")] {
                let worker = root.join("scripts").join("tauri_worker.py");
                if worker.exists() {
                    return Ok((root, worker));
                }
            }
            for root in candidate_roots(&resource_dir) {
                let worker = root.join("scripts").join("tauri_worker.py");
                if worker.exists() {
                    return Ok((root, worker));
                }
            }
        }
    }

    let exe = std::env::current_exe().map_err(|error| format!("Unable to get current executable path: {error}"))?;
    let exe_dir = exe.parent().unwrap_or_else(|| Path::new("."));
    for root in candidate_roots(exe_dir) {
        let worker = root.join("scripts").join("tauri_worker.py");
        if worker.exists() {
            return Ok((root, worker));
        }
    }

    Ok((cwd, cwd_worker))
}

fn candidate_roots(base: &Path) -> Vec<PathBuf> {
    let mut roots = vec![base.to_path_buf()];
    let mut cursor = Some(base);
    for _ in 0..5 {
        if let Some(path) = cursor.and_then(Path::parent) {
            roots.push(path.to_path_buf());
            cursor = Some(path);
        }
    }
    roots
}
