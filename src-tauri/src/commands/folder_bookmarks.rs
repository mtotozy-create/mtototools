use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use chrono::Local;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;
use walkdir::WalkDir;

const STORE_FILE_NAME: &str = "folder_bookmarks.json";
const MAX_IMPORT_SIZE_BYTES: u64 = 5 * 1024 * 1024;
const BACKUP_PROGRESS_EVENT: &str = "folder-backup-progress";
const COPY_BUFFER_SIZE: usize = 64 * 1024;

/// 常见可忽略的依赖与缓存目录/文件名
const IGNORED_CACHE_NAMES: &[&str] = &[
    "node_modules",
    ".git",
    "target",
    "dist",
    "build",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
    ".nuxt",
    ".turbo",
    ".cache",
    ".pytest_cache",
    ".DS_Store",
    "Thumbs.db",
];

fn cancel_registry() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkCategory {
    pub id: String,
    pub name: String,
    pub color: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderBookmark {
    pub id: String,
    pub name: String,
    pub path: String,
    pub category_id: Option<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub icon_color: Option<String>,
    pub created_at: String,
    pub last_opened_at: Option<String>,
    #[serde(default)]
    pub backup_dir: Option<String>,
    #[serde(default)]
    pub last_backup_at: Option<String>,
    #[serde(default)]
    pub last_backup_output_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupHistoryEntry {
    pub bookmark_id: String,
    pub bookmark_name: String,
    pub source_path: String,
    pub output_path: String,
    pub files_copied: u64,
    pub bytes_copied: u64,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupHistoryRecord {
    pub id: String,
    pub created_at: String,
    pub mode: String,
    pub target_dir: String,
    pub skip_cache_dirs: bool,
    pub total_folders: usize,
    pub succeeded_folders: usize,
    pub total_files: u64,
    pub total_bytes: u64,
    pub duration_ms: u64,
    pub status: String,
    #[serde(default)]
    pub items: Vec<BackupHistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderBookmarksStore {
    #[serde(default = "default_store_version")]
    pub version: u32,
    pub default_terminal: Option<String>,
    #[serde(default)]
    pub default_backup_dir: Option<String>,
    #[serde(default)]
    pub skip_cache_dirs: bool,
    #[serde(default)]
    pub categories: Vec<BookmarkCategory>,
    #[serde(default)]
    pub bookmarks: Vec<FolderBookmark>,
    #[serde(default)]
    pub backup_history: Vec<BackupHistoryRecord>,
}

fn default_store_version() -> u32 {
    1
}

impl Default for FolderBookmarksStore {
    fn default() -> Self {
        Self {
            version: 1,
            default_terminal: None,
            default_backup_dir: None,
            skip_cache_dirs: false,
            categories: Vec::new(),
            bookmarks: Vec::new(),
            backup_history: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupTaskItem {
    pub bookmark_id: String,
    pub bookmark_name: String,
    pub source_path: String,
    pub target_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupProgressPayload {
    pub job_id: String,
    pub status: String,
    pub current_folder_name: String,
    pub current_folder_index: usize,
    pub total_folders: usize,
    pub copied_files: u64,
    pub total_files: u64,
    pub copied_bytes: u64,
    pub total_bytes: u64,
    pub current_file: String,
    pub record: Option<BackupHistoryRecord>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalApp {
    pub id: String,
    pub name: String,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathValidationItem {
    pub path: String,
    pub exists: bool,
    pub is_dir: bool,
    pub resolved_name: String,
}

fn resolve_store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to get app data directory: {err}"))?;
    fs::create_dir_all(&dir).map_err(|err| format!("Failed to create app data directory: {err}"))?;
    Ok(dir.join(STORE_FILE_NAME))
}

fn extract_dir_name(path: &Path) -> String {
    if let Some(name) = path.file_name().and_then(|value| value.to_str()) {
        if !name.trim().is_empty() {
            return name.to_string();
        }
    }
    path.to_string_lossy().to_string()
}

/// 读取本地收藏数据；若尚无配置文件则返回默认空结构
#[tauri::command]
pub fn load_folder_bookmarks(app: AppHandle) -> Result<FolderBookmarksStore, String> {
    let path = resolve_store_path(&app)?;
    if !path.exists() {
        return Ok(FolderBookmarksStore::default());
    }

    let raw = fs::read_to_string(&path).map_err(|err| format!("Failed to read bookmarks store: {err}"))?;
    if raw.trim().is_empty() {
        return Ok(FolderBookmarksStore::default());
    }

    serde_json::from_str::<FolderBookmarksStore>(&raw)
        .map_err(|err| format!("Failed to parse bookmarks store: {err}"))
}

/// 原子写入收藏数据到本地 JSON 文件，避免写入中断造成数据损坏
#[tauri::command]
pub fn save_folder_bookmarks(
    app: AppHandle,
    store: FolderBookmarksStore,
) -> Result<FolderBookmarksStore, String> {
    let path = resolve_store_path(&app)?;
    let tmp_path = path.with_extension("json.tmp");
    let content = serde_json::to_string_pretty(&store)
        .map_err(|err| format!("Failed to serialize bookmarks store: {err}"))?;

    fs::write(&tmp_path, content).map_err(|err| format!("Failed to write temporary bookmarks file: {err}"))?;
    fs::rename(&tmp_path, &path).map_err(|err| format!("Failed to update bookmarks store file: {err}"))?;

    Ok(store)
}

/// 批量校验路径是否存在且为文件夹，同时提取目录名供默认别名使用
#[tauri::command]
pub fn validate_folder_paths(paths: Vec<String>) -> Result<Vec<PathValidationItem>, String> {
    let mut results = Vec::with_capacity(paths.len());
    for raw_path in paths {
        let trimmed = raw_path.trim();
        let target = Path::new(trimmed);
        let exists = !trimmed.is_empty() && target.exists();
        let is_dir = exists && target.is_dir();
        let resolved_name = if trimmed.is_empty() {
            String::new()
        } else {
            extract_dir_name(target)
        };
        results.push(PathValidationItem {
            path: trimmed.to_string(),
            exists,
            is_dir,
            resolved_name,
        });
    }
    Ok(results)
}

#[cfg(target_os = "macos")]
fn macos_app_exists(bundle_name: &str) -> bool {
    let system_app = PathBuf::from("/Applications").join(bundle_name);
    if system_app.exists() {
        return true;
    }
    let system_util = PathBuf::from("/System/Applications/Utilities").join(bundle_name);
    if system_util.exists() {
        return true;
    }
    if let Ok(home) = std::env::var("HOME") {
        let user_app = PathBuf::from(home).join("Applications").join(bundle_name);
        if user_app.exists() {
            return true;
        }
    }
    false
}

#[cfg(any(target_os = "windows", all(unix, not(target_os = "macos"))))]
fn command_exists(bin_name: &str) -> bool {
    #[cfg(target_os = "windows")]
    let probe = Command::new("where").arg(bin_name).output();

    #[cfg(not(target_os = "windows"))]
    let probe = Command::new("which").arg(bin_name).output();

    matches!(probe, Ok(output) if output.status.success())
}

/// 自动探测本机已安装的常见终端工具
#[tauri::command]
pub fn list_available_terminals() -> Result<Vec<TerminalApp>, String> {
    #[cfg(target_os = "macos")]
    {
        let candidates = [
            ("terminal", "Terminal (System)", "Terminal.app", true),
            ("iterm2", "iTerm2", "iTerm.app", false),
            ("warp", "Warp", "Warp.app", false),
            ("ghostty", "Ghostty", "Ghostty.app", false),
            ("alacritty", "Alacritty", "Alacritty.app", false),
            ("kitty", "Kitty", "kitty.app", false),
            ("wezterm", "WezTerm", "WezTerm.app", false),
            ("hyper", "Hyper", "Hyper.app", false),
        ];

        let list = candidates
            .iter()
            .filter_map(|(id, name, bundle, always)| {
                let available = *always || macos_app_exists(bundle);
                if available {
                    Some(TerminalApp {
                        id: (*id).to_string(),
                        name: (*name).to_string(),
                        available: true,
                    })
                } else {
                    None
                }
            })
            .collect();

        return Ok(list);
    }

    #[cfg(target_os = "windows")]
    {
        let mut list = Vec::new();
        if command_exists("wt") {
            list.push(TerminalApp {
                id: "wt".to_string(),
                name: "Windows Terminal".to_string(),
                available: true,
            });
        }
        list.push(TerminalApp {
            id: "powershell".to_string(),
            name: "PowerShell".to_string(),
            available: true,
        });
        list.push(TerminalApp {
            id: "cmd".to_string(),
            name: "Command Prompt (CMD)".to_string(),
            available: true,
        });
        return Ok(list);
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let candidates = [
            ("gnome-terminal", "GNOME Terminal"),
            ("konsole", "Konsole"),
            ("xfce4-terminal", "XFCE Terminal"),
            ("alacritty", "Alacritty"),
            ("kitty", "Kitty"),
            ("wezterm", "WezTerm"),
            ("x-terminal-emulator", "System Default Terminal"),
            ("xterm", "XTerm"),
        ];

        let list = candidates
            .iter()
            .filter(|(bin, _)| command_exists(bin))
            .map(|(bin, name)| TerminalApp {
                id: (*bin).to_string(),
                name: (*name).to_string(),
                available: true,
            })
            .collect();

        return Ok(list);
    }
}

/// 在指定命令行工具中打开目标文件夹（路径通过参数列表传递，防止命令注入）
#[tauri::command]
pub fn open_in_terminal(path: String, terminal_id: Option<String>) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("Folder path does not exist: {path}"));
    }
    if !target.is_dir() {
        return Err(format!("Target path is not a folder: {path}"));
    }

    let selected = terminal_id.unwrap_or_default();

    #[cfg(target_os = "macos")]
    {
        let status = match selected.as_str() {
            "iterm2" => Command::new("open").args(["-a", "iTerm"]).arg(&path).spawn(),
            "warp" => Command::new("open").args(["-a", "Warp"]).arg(&path).spawn(),
            "ghostty" => Command::new("open").args(["-a", "Ghostty"]).arg(&path).spawn(),
            "alacritty" => Command::new("open")
                .args(["-a", "Alacritty", "--args", "--working-directory"])
                .arg(&path)
                .spawn(),
            "kitty" => Command::new("open")
                .args(["-a", "kitty", "--args", "--directory"])
                .arg(&path)
                .spawn(),
            "wezterm" => Command::new("open")
                .args(["-a", "WezTerm", "--args", "start", "--cwd"])
                .arg(&path)
                .spawn(),
            "hyper" => Command::new("open").args(["-a", "Hyper"]).arg(&path).spawn(),
            _ => Command::new("open")
                .args(["-a", "Terminal"])
                .arg(&path)
                .spawn(),
        };

        status.map_err(|err| format!("Failed to launch terminal: {err}"))?;
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        let status = match selected.as_str() {
            "wt" => Command::new("wt").args(["-d", &path]).spawn(),
            "cmd" => Command::new("cmd")
                .args(["/C", "start", "cmd", "/K"])
                .current_dir(&path)
                .spawn(),
            _ => Command::new("cmd")
                .args(["/C", "start", "powershell", "-NoExit"])
                .current_dir(&path)
                .spawn(),
        };
        status.map_err(|err| format!("Failed to launch terminal: {err}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let bin = if selected.is_empty() {
            "x-terminal-emulator"
        } else {
            selected.as_str()
        };
        let status = match bin {
            "gnome-terminal" => Command::new("gnome-terminal")
                .arg("--working-directory")
                .arg(&path)
                .spawn(),
            "konsole" => Command::new("konsole").arg("--workdir").arg(&path).spawn(),
            "xfce4-terminal" => Command::new("xfce4-terminal")
                .arg("--working-directory")
                .arg(&path)
                .spawn(),
            "alacritty" => Command::new("alacritty")
                .arg("--working-directory")
                .arg(&path)
                .spawn(),
            "kitty" => Command::new("kitty").arg("--directory").arg(&path).spawn(),
            "wezterm" => Command::new("wezterm")
                .args(["start", "--cwd"])
                .arg(&path)
                .spawn(),
            other => Command::new(other).current_dir(&path).spawn(),
        };
        status.map_err(|err| format!("Failed to launch terminal: {err}"))?;
        return Ok(());
    }
}

/// 将收藏配置导出到指定 JSON 文件
#[tauri::command]
pub fn export_folder_bookmarks(
    store: FolderBookmarksStore,
    target_path: String,
) -> Result<(), String> {
    let trimmed = target_path.trim();
    if trimmed.is_empty() {
        return Err("Export file path cannot be empty".to_string());
    }
    let content = serde_json::to_string_pretty(&store)
        .map_err(|err| format!("Failed to serialize export data: {err}"))?;
    fs::write(trimmed, content).map_err(|err| format!("Failed to export bookmarks file: {err}"))?;
    Ok(())
}

/// 从指定 JSON 备份文件读取并校验收藏配置
#[tauri::command]
pub fn import_folder_bookmarks(source_path: String) -> Result<FolderBookmarksStore, String> {
    let target = Path::new(source_path.trim());
    if !target.exists() || !target.is_file() {
        return Err("Import file does not exist".to_string());
    }

    let meta = fs::metadata(target).map_err(|err| format!("Failed to read file metadata: {err}"))?;
    if meta.len() > MAX_IMPORT_SIZE_BYTES {
        return Err("Import file exceeds the 5MB size limit".to_string());
    }

    let raw = fs::read_to_string(target).map_err(|err| format!("Failed to read import file: {err}"))?;
    serde_json::from_str::<FolderBookmarksStore>(&raw)
        .map_err(|err| format!("Invalid import file format: {err}"))
}

fn should_ignore_entry(name: &str, skip_cache_dirs: bool) -> bool {
    if !skip_cache_dirs {
        return false;
    }
    IGNORED_CACHE_NAMES
        .iter()
        .any(|ignored| ignored.eq_ignore_ascii_case(name))
}

fn sanitize_folder_name(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|ch| match ch {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => ch,
        })
        .collect();
    if cleaned.is_empty() {
        "folder".to_string()
    } else {
        cleaned
    }
}

/// 生成带时间戳且不冲突的目标快照目录路径
fn resolve_snapshot_dir(target_dir: &Path, base_name: &str, timestamp: &str) -> PathBuf {
    let safe_name = sanitize_folder_name(base_name);
    let first_candidate = target_dir.join(format!("{safe_name}_{timestamp}"));
    if !first_candidate.exists() {
        return first_candidate;
    }
    for index in 1..1000 {
        let candidate = target_dir.join(format!("{safe_name}_{timestamp}_{index}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    target_dir.join(format!("{safe_name}_{timestamp}_{}", Uuid::new_v4()))
}

/// 检查目标目录是否位于源目录自身或其内部，防止无限递归拷贝
fn is_target_inside_source(source: &Path, target: &Path) -> bool {
    let Ok(canon_source) = fs::canonicalize(source) else {
        return false;
    };
    let canon_target = if target.exists() {
        fs::canonicalize(target).ok()
    } else {
        target.parent().and_then(|parent| {
            fs::canonicalize(parent)
                .ok()
                .map(|p| p.join(target.file_name().unwrap_or_default()))
        })
    };
    if let Some(resolved_target) = canon_target {
        return resolved_target == canon_source || resolved_target.starts_with(&canon_source);
    }
    false
}

/// 扫描源目录，收集所有需要复制的相对路径（文件和空目录）以及总字节数
fn collect_backup_plan(
    source_dir: &Path,
    skip_cache_dirs: bool,
    cancel_flag: &AtomicBool,
) -> Result<(Vec<PathBuf>, Vec<(PathBuf, u64)>, u64), String> {
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    let mut total_bytes: u64 = 0;

    let walker = WalkDir::new(source_dir).into_iter().filter_entry(|entry| {
        if entry.depth() == 0 {
            return true;
        }
        let name = entry.file_name().to_string_lossy();
        !should_ignore_entry(&name, skip_cache_dirs)
    });

    for entry_result in walker {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err("Backup cancelled".to_string());
        }
        let entry = match entry_result {
            Ok(item) => item,
            Err(err) => return Err(format!("Failed to scan directory: {err}")),
        };
        if entry.depth() == 0 {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(source_dir)
            .map_err(|err| format!("Failed to compute relative path: {err}"))?
            .to_path_buf();

        let file_type = entry.file_type();
        if file_type.is_dir() {
            dirs.push(rel);
        } else if file_type.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            total_bytes = total_bytes.saturating_add(size);
            files.push((rel, size));
        }
    }

    Ok((dirs, files, total_bytes))
}

fn emit_progress(app: &AppHandle, payload: &BackupProgressPayload) {
    let _ = app.emit(BACKUP_PROGRESS_EVENT, payload);
}

/// 启动后台异步文件夹备份任务，立即返回 jobId，进度通过 `folder-backup-progress` 事件推送
#[tauri::command]
pub fn start_folder_backup(
    app: AppHandle,
    mode: String,
    items: Vec<BackupTaskItem>,
    skip_cache_dirs: bool,
) -> Result<String, String> {
    if items.is_empty() {
        return Err("No folders selected for backup".to_string());
    }

    let job_id = format!("backup_{}", Uuid::new_v4());
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut guard = cancel_registry()
            .lock()
            .map_err(|_| "Failed to initialize backup job registry".to_string())?;
        guard.insert(job_id.clone(), Arc::clone(&cancel_flag));
    }

    let job_id_for_thread = job_id.clone();
    std::thread::spawn(move || {
        let started_at = Instant::now();
        let created_at_iso = Local::now().to_rfc3339();
        let timestamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
        let total_folders = items.len();
        let primary_target_dir = items
            .first()
            .map(|item| item.target_dir.clone())
            .unwrap_or_default();

        emit_progress(
            &app,
            &BackupProgressPayload {
                job_id: job_id_for_thread.clone(),
                status: "scanning".to_string(),
                current_folder_name: items
                    .first()
                    .map(|item| item.bookmark_name.clone())
                    .unwrap_or_default(),
                current_folder_index: 0,
                total_folders,
                copied_files: 0,
                total_files: 0,
                copied_bytes: 0,
                total_bytes: 0,
                current_file: "Scanning files to back up...".to_string(),
                record: None,
                error: None,
            },
        );

        // 第一阶段：校验并预扫描所有任务，计算总文件数与总字节数
        struct PreparedTask {
            item: BackupTaskItem,
            dirs: Vec<PathBuf>,
            files: Vec<(PathBuf, u64)>,
            validation_error: Option<String>,
        }

        let mut prepared_tasks: Vec<PreparedTask> = Vec::with_capacity(total_folders);
        let mut total_files: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut cancelled = false;

        for item in items {
            if cancel_flag.load(Ordering::Relaxed) {
                cancelled = true;
                break;
            }
            let src = Path::new(&item.source_path);
            let dst = Path::new(&item.target_dir);

            if !src.exists() || !src.is_dir() {
                prepared_tasks.push(PreparedTask {
                    item,
                    dirs: Vec::new(),
                    files: Vec::new(),
                    validation_error: Some("Source folder does not exist or is invalid".to_string()),
                });
                continue;
            }
            if item.target_dir.trim().is_empty() {
                prepared_tasks.push(PreparedTask {
                    item,
                    dirs: Vec::new(),
                    files: Vec::new(),
                    validation_error: Some("Backup target directory is not specified".to_string()),
                });
                continue;
            }
            if is_target_inside_source(src, dst) {
                prepared_tasks.push(PreparedTask {
                    item,
                    dirs: Vec::new(),
                    files: Vec::new(),
                    validation_error: Some(
                        "Backup target cannot be the source folder itself or a subdirectory of it".to_string(),
                    ),
                });
                continue;
            }

            match collect_backup_plan(src, skip_cache_dirs, &cancel_flag) {
                Ok((dirs, files, bytes)) => {
                    total_files = total_files.saturating_add(files.len() as u64);
                    total_bytes = total_bytes.saturating_add(bytes);
                    prepared_tasks.push(PreparedTask {
                        item,
                        dirs,
                        files,
                        validation_error: None,
                    });
                }
                Err(err) => {
                    if cancel_flag.load(Ordering::Relaxed) {
                        cancelled = true;
                        break;
                    }
                    prepared_tasks.push(PreparedTask {
                        item,
                        dirs: Vec::new(),
                        files: Vec::new(),
                        validation_error: Some(err),
                    });
                }
            }
        }

        // 第二阶段：逐个文件夹执行流式拷贝
        let mut copied_files: u64 = 0;
        let mut copied_bytes: u64 = 0;
        let mut succeeded_folders: usize = 0;
        let mut history_entries: Vec<BackupHistoryEntry> = Vec::with_capacity(total_folders);
        let mut last_emit = Instant::now() - Duration::from_millis(200);
        let mut copy_buf = vec![0u8; COPY_BUFFER_SIZE];

        if !cancelled {
            for (folder_idx, task) in prepared_tasks.into_iter().enumerate() {
                if cancel_flag.load(Ordering::Relaxed) {
                    cancelled = true;
                    break;
                }

                if let Some(err_msg) = task.validation_error {
                    history_entries.push(BackupHistoryEntry {
                        bookmark_id: task.item.bookmark_id,
                        bookmark_name: task.item.bookmark_name,
                        source_path: task.item.source_path,
                        output_path: String::new(),
                        files_copied: 0,
                        bytes_copied: 0,
                        status: "failed".to_string(),
                        error: Some(err_msg),
                    });
                    continue;
                }

                let target_root = Path::new(&task.item.target_dir);
                if let Err(err) = fs::create_dir_all(target_root) {
                    history_entries.push(BackupHistoryEntry {
                        bookmark_id: task.item.bookmark_id,
                        bookmark_name: task.item.bookmark_name,
                        source_path: task.item.source_path,
                        output_path: String::new(),
                        files_copied: 0,
                        bytes_copied: 0,
                        status: "failed".to_string(),
                        error: Some(format!("Failed to create target directory: {err}")),
                    });
                    continue;
                }

                let source_root = Path::new(&task.item.source_path);
                let base_name = if task.item.bookmark_name.trim().is_empty() {
                    extract_dir_name(source_root)
                } else {
                    task.item.bookmark_name.clone()
                };
                let snapshot_dir = resolve_snapshot_dir(target_root, &base_name, &timestamp);
                if let Err(err) = fs::create_dir_all(&snapshot_dir) {
                    history_entries.push(BackupHistoryEntry {
                        bookmark_id: task.item.bookmark_id,
                        bookmark_name: task.item.bookmark_name,
                        source_path: task.item.source_path,
                        output_path: String::new(),
                        files_copied: 0,
                        bytes_copied: 0,
                        status: "failed".to_string(),
                        error: Some(format!("Failed to create snapshot directory: {err}")),
                    });
                    continue;
                }

                let mut folder_files_copied: u64 = 0;
                let mut folder_bytes_copied: u64 = 0;
                let mut folder_error: Option<String> = None;

                // 先创建所有子目录（保留空目录结构）
                for rel_dir in &task.dirs {
                    if let Err(err) = fs::create_dir_all(snapshot_dir.join(rel_dir)) {
                        folder_error = Some(format!("Failed to create subdirectory: {err}"));
                        break;
                    }
                }

                if folder_error.is_none() {
                    for (rel_file, _file_size) in &task.files {
                        if cancel_flag.load(Ordering::Relaxed) {
                            cancelled = true;
                            break;
                        }

                        let src_file = source_root.join(rel_file);
                        let dst_file = snapshot_dir.join(rel_file);
                        if let Some(parent) = dst_file.parent() {
                            if let Err(err) = fs::create_dir_all(parent) {
                                folder_error = Some(format!("Failed to create parent directory: {err}"));
                                break;
                            }
                        }

                        let copy_result: Result<(), String> = (|| {
                            let mut reader = File::open(&src_file)
                                .map_err(|err| format!("Failed to open source file: {err}"))?;
                            let mut writer = File::create(&dst_file)
                                .map_err(|err| format!("Failed to create target file: {err}"))?;

                            loop {
                                if cancel_flag.load(Ordering::Relaxed) {
                                    return Err("CANCELLED".to_string());
                                }
                                let n = reader
                                    .read(&mut copy_buf)
                                    .map_err(|err| format!("Failed to read file data: {err}"))?;
                                if n == 0 {
                                    break;
                                }
                                writer
                                    .write_all(&copy_buf[..n])
                                    .map_err(|err| format!("Failed to write file data: {err}"))?;

                                folder_bytes_copied =
                                    folder_bytes_copied.saturating_add(n as u64);
                                copied_bytes = copied_bytes.saturating_add(n as u64);

                                if last_emit.elapsed() >= Duration::from_millis(80) {
                                    last_emit = Instant::now();
                                    emit_progress(
                                        &app,
                                        &BackupProgressPayload {
                                            job_id: job_id_for_thread.clone(),
                                            status: "running".to_string(),
                                            current_folder_name: task.item.bookmark_name.clone(),
                                            current_folder_index: folder_idx + 1,
                                            total_folders,
                                            copied_files,
                                            total_files,
                                            copied_bytes,
                                            total_bytes,
                                            current_file: rel_file.to_string_lossy().to_string(),
                                            record: None,
                                            error: None,
                                        },
                                    );
                                }
                            }
                            Ok(())
                        })();

                        match copy_result {
                            Ok(()) => {
                                folder_files_copied = folder_files_copied.saturating_add(1);
                                copied_files = copied_files.saturating_add(1);
                            }
                            Err(err) if err == "CANCELLED" => {
                                cancelled = true;
                                break;
                            }
                            Err(err) => {
                                folder_error = Some(err);
                                break;
                            }
                        }

                        if last_emit.elapsed() >= Duration::from_millis(80) {
                            last_emit = Instant::now();
                            emit_progress(
                                &app,
                                &BackupProgressPayload {
                                    job_id: job_id_for_thread.clone(),
                                    status: "running".to_string(),
                                    current_folder_name: task.item.bookmark_name.clone(),
                                    current_folder_index: folder_idx + 1,
                                    total_folders,
                                    copied_files,
                                    total_files,
                                    copied_bytes,
                                    total_bytes,
                                    current_file: rel_file.to_string_lossy().to_string(),
                                    record: None,
                                    error: None,
                                },
                            );
                        }
                    }
                }

                if cancelled {
                    // 取消时尝试清理当前未完成的半成品快照目录
                    let _ = fs::remove_dir_all(&snapshot_dir);
                    history_entries.push(BackupHistoryEntry {
                        bookmark_id: task.item.bookmark_id,
                        bookmark_name: task.item.bookmark_name,
                        source_path: task.item.source_path,
                        output_path: String::new(),
                        files_copied: folder_files_copied,
                        bytes_copied: folder_bytes_copied,
                        status: "cancelled".to_string(),
                        error: Some("Backup cancelled by user".to_string()),
                    });
                    break;
                }

                if let Some(err_msg) = folder_error {
                    history_entries.push(BackupHistoryEntry {
                        bookmark_id: task.item.bookmark_id,
                        bookmark_name: task.item.bookmark_name,
                        source_path: task.item.source_path,
                        output_path: snapshot_dir.to_string_lossy().to_string(),
                        files_copied: folder_files_copied,
                        bytes_copied: folder_bytes_copied,
                        status: "failed".to_string(),
                        error: Some(err_msg),
                    });
                } else {
                    succeeded_folders += 1;
                    history_entries.push(BackupHistoryEntry {
                        bookmark_id: task.item.bookmark_id,
                        bookmark_name: task.item.bookmark_name,
                        source_path: task.item.source_path,
                        output_path: snapshot_dir.to_string_lossy().to_string(),
                        files_copied: folder_files_copied,
                        bytes_copied: folder_bytes_copied,
                        status: "succeeded".to_string(),
                        error: None,
                    });
                }
            }
        }

        // 清理取消注册表
        if let Ok(mut guard) = cancel_registry().lock() {
            guard.remove(&job_id_for_thread);
        }

        let final_status = if cancelled {
            "cancelled"
        } else if succeeded_folders == total_folders {
            "succeeded"
        } else if succeeded_folders > 0 {
            "partial"
        } else {
            "failed"
        };

        let record = BackupHistoryRecord {
            id: job_id_for_thread.clone(),
            created_at: created_at_iso,
            mode,
            target_dir: primary_target_dir,
            skip_cache_dirs,
            total_folders,
            succeeded_folders,
            total_files: copied_files,
            total_bytes: copied_bytes,
            duration_ms: started_at.elapsed().as_millis() as u64,
            status: final_status.to_string(),
            items: history_entries,
        };

        emit_progress(
            &app,
            &BackupProgressPayload {
                job_id: job_id_for_thread,
                status: final_status.to_string(),
                current_folder_name: String::new(),
                current_folder_index: total_folders,
                total_folders,
                copied_files,
                total_files,
                copied_bytes,
                total_bytes,
                current_file: String::new(),
                record: Some(record),
                error: if final_status == "failed" {
                    Some("Backup failed; check history details for more information".to_string())
                } else {
                    None
                },
            },
        );
    });

    Ok(job_id)
}

/// 取消正在执行的文件夹备份任务
#[tauri::command]
pub fn cancel_folder_backup(job_id: String) -> Result<(), String> {
    if let Ok(guard) = cancel_registry().lock() {
        if let Some(flag) = guard.get(&job_id) {
            flag.store(true, Ordering::Relaxed);
        }
    }
    Ok(())
}
