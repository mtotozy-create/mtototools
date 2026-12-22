use std::collections::HashSet;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering as AtomicOrdering;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use tauri::State;
use walkdir::WalkDir;

use crate::state::AppState;

const DEFAULT_RESULT_LIMIT: usize = 500;
const MAX_RESULT_LIMIT: usize = 2000;
/// 为了让排序与去重更准确，候选集最多收集目标上限的倍数，避免内存暴涨
const CANDIDATE_MULTIPLIER: usize = 4;
const MAX_CANDIDATE_CAP: usize = 5000;

/// 默认过滤的高频系统缓存与开发构建产物目录名
const NOISE_DIR_NAMES: &[&str] = &[
    "node_modules",
    ".git",
    ".svn",
    ".hg",
    ".venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".next",
    ".nuxt",
    ".npm-cache",
    ".cargo",
    ".rustup",
    "DerivedData",
    "Caches",
    "Cache",
    "CachedData",
    "GPUCache",
    "Code Cache",
    "Service Worker",
    ".Trash",
];

/// 默认过滤的路径片段（主要针对 macOS 系统缓存与 App 包内部文件）
const NOISE_PATH_SEGMENTS: &[&str] = &[
    "/Library/Caches/",
    "/Library/Logs/",
    "/Library/Application Support/Google/Chrome/",
    "/Library/Containers/",
    "/Library/Group Containers/",
    "/Library/Saved Application State/",
    ".app/Contents/",
    ".framework/Versions/",
    ".xcodeproj/project.xcworkspace/xcuserdata/",
];

const DOC_EXTENSIONS: &[&str] = &[
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "markdown", "rtf", "csv",
    "pages", "numbers", "key", "epub", "wps",
];
const IMAGE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "gif", "bmp", "svg", "heic", "heif", "tiff", "tif", "ico", "raw",
    "psd", "ai",
];
const MEDIA_EXTENSIONS: &[&str] = &[
    "mp3", "wav", "m4a", "flac", "aac", "ogg", "wma", "aiff", "mp4", "mov", "mkv", "avi", "webm",
    "flv", "wmv", "m4v", "ts",
];
const ARCHIVE_EXTENSIONS: &[&str] = &[
    "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "dmg", "iso", "pkg",
];
const CODE_EXTENSIONS: &[&str] = &[
    "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "kt", "swift", "c", "cpp",
    "cc", "h", "hpp", "cs", "rb", "php", "sh", "zsh", "bash", "sql", "html", "css", "scss", "less",
    "json", "yaml", "yml", "toml", "xml", "vue", "svelte", "env",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchRequest {
    pub query: String,
    pub scope: String,
    pub custom_dir: Option<String>,
    pub category: String,
    pub size_filter: String,
    pub modified_filter: String,
    pub use_regex: bool,
    pub include_hidden: bool,
    pub sort_by: String,
    pub sort_order: String,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchItem {
    pub path: String,
    pub name: String,
    pub parent_dir: String,
    pub extension: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub modified_ms: i64,
    pub score: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchResponse {
    pub items: Vec<FileSearchItem>,
    pub engine: String,
    pub root_path: String,
    pub total_matched: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
    pub cancelled: bool,
    pub notice: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FinderPresets {
    pub home_dir: String,
    pub desktop_dir: String,
    pub downloads_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashResult {
    pub trashed_count: usize,
    pub failed: Vec<String>,
}

/// 解析后的结构化查询条件
#[derive(Debug, Clone, Default)]
struct ParsedQuery {
    terms: Vec<String>,
    excludes: Vec<String>,
    extensions: HashSet<String>,
    min_size: Option<u64>,
    max_size: Option<u64>,
    modified_after_secs: Option<u64>,
}

impl ParsedQuery {
    fn is_empty_search(&self, category: &str) -> bool {
        self.terms.is_empty()
            && self.excludes.is_empty()
            && self.extensions.is_empty()
            && self.min_size.is_none()
            && self.max_size.is_none()
            && self.modified_after_secs.is_none()
            && (category.is_empty() || category == "all")
    }
}

/// 将带引号的搜索字符串拆分为词元列表
fn tokenize_query(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;

    for ch in input.chars() {
        match ch {
            '"' => {
                in_quotes = !in_quotes;
            }
            c if c.is_whitespace() && !in_quotes => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

/// 解析大小字面量（如 10mb、500kb、1.5gb、2048）为字节数
fn parse_size_bytes(raw: &str) -> Option<u64> {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return None;
    }

    let (num_part, multiplier): (&str, f64) = if let Some(v) = lower.strip_suffix("gb") {
        (v, 1024.0 * 1024.0 * 1024.0)
    } else if let Some(v) = lower.strip_suffix('g') {
        (v, 1024.0 * 1024.0 * 1024.0)
    } else if let Some(v) = lower.strip_suffix("mb") {
        (v, 1024.0 * 1024.0)
    } else if let Some(v) = lower.strip_suffix('m') {
        (v, 1024.0 * 1024.0)
    } else if let Some(v) = lower.strip_suffix("kb") {
        (v, 1024.0)
    } else if let Some(v) = lower.strip_suffix('k') {
        (v, 1024.0)
    } else if let Some(v) = lower.strip_suffix('b') {
        (v, 1.0)
    } else {
        (lower.as_str(), 1.0)
    };

    let value: f64 = num_part.trim().parse().ok()?;
    if value < 0.0 || !value.is_finite() {
        return None;
    }
    Some((value * multiplier) as u64)
}

/// 解析修改时间过滤值（today / 7d / 30d / 365d / 1y / Nd）为 UNIX 时间戳下界（秒）
fn parse_modified_after_secs(raw: &str, now_secs: u64) -> Option<u64> {
    let lower = raw.trim().to_ascii_lowercase();
    match lower.as_str() {
        "" | "any" => None,
        "today" | "1d" => Some(now_secs.saturating_sub(24 * 3600)),
        "7d" | "week" => Some(now_secs.saturating_sub(7 * 24 * 3600)),
        "30d" | "month" => Some(now_secs.saturating_sub(30 * 24 * 3600)),
        "365d" | "1y" | "year" => Some(now_secs.saturating_sub(365 * 24 * 3600)),
        _ => {
            if let Some(days_str) = lower.strip_suffix('d') {
                let days: u64 = days_str.parse().ok()?;
                Some(now_secs.saturating_sub(days.saturating_mul(24 * 3600)))
            } else if let Some(hours_str) = lower.strip_suffix('h') {
                let hours: u64 = hours_str.parse().ok()?;
                Some(now_secs.saturating_sub(hours.saturating_mul(3600)))
            } else {
                None
            }
        }
    }
}

/// 将原始查询字符串和 UI 筛选参数合并解析为统一过滤条件
fn parse_search_query(req: &FileSearchRequest, now_secs: u64) -> ParsedQuery {
    let mut parsed = ParsedQuery::default();

    // 先合并 UI 下拉筛选条件
    match req.size_filter.as_str() {
        "lt1mb" => parsed.max_size = Some(1024 * 1024),
        "1to10mb" => {
            parsed.min_size = Some(1024 * 1024);
            parsed.max_size = Some(10 * 1024 * 1024);
        }
        "10to100mb" => {
            parsed.min_size = Some(10 * 1024 * 1024);
            parsed.max_size = Some(100 * 1024 * 1024);
        }
        "gt100mb" => parsed.min_size = Some(100 * 1024 * 1024),
        _ => {}
    }

    if let Some(after) = parse_modified_after_secs(&req.modified_filter, now_secs) {
        parsed.modified_after_secs = Some(after);
    }

    // 正则模式下整段输入作为单一正则模式，不做内联语法拆分
    if req.use_regex {
        let trimmed = req.query.trim();
        if !trimmed.is_empty() {
            parsed.terms.push(trimmed.to_string());
        }
        return parsed;
    }

    for token in tokenize_query(&req.query) {
        let lower = token.to_ascii_lowercase();
        if let Some(exts) = lower.strip_prefix("ext:") {
            for ext in exts.split([',', ';', '|']) {
                let clean = ext.trim().trim_start_matches('.');
                if !clean.is_empty() {
                    parsed.extensions.insert(clean.to_string());
                }
            }
            continue;
        }

        if let Some(size_expr) = lower.strip_prefix("size:") {
            if let Some(v) = size_expr
                .strip_prefix(">=")
                .or_else(|| size_expr.strip_prefix('>'))
            {
                if let Some(bytes) = parse_size_bytes(v) {
                    parsed.min_size = Some(parsed.min_size.map_or(bytes, |prev| prev.max(bytes)));
                    continue;
                }
            } else if let Some(v) = size_expr
                .strip_prefix("<=")
                .or_else(|| size_expr.strip_prefix('<'))
            {
                if let Some(bytes) = parse_size_bytes(v) {
                    parsed.max_size = Some(parsed.max_size.map_or(bytes, |prev| prev.min(bytes)));
                    continue;
                }
            }
        }

        if let Some(dm_expr) = lower.strip_prefix("dm:") {
            if let Some(after) = parse_modified_after_secs(dm_expr, now_secs) {
                parsed.modified_after_secs = Some(
                    parsed
                        .modified_after_secs
                        .map_or(after, |prev| prev.max(after)),
                );
                continue;
            }
        }

        if let Some(excluded) = token.strip_prefix('-') {
            let clean = excluded.trim();
            if !clean.is_empty() {
                parsed.excludes.push(clean.to_ascii_lowercase());
                continue;
            }
        }

        if !token.trim().is_empty() {
            parsed.terms.push(token);
        }
    }

    parsed
}

fn get_home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

fn resolve_search_root(scope: &str, custom_dir: Option<&str>) -> Result<PathBuf, String> {
    let home = get_home_dir();
    match scope {
        "home" => Ok(home),
        "desktop" => Ok(home.join("Desktop")),
        "downloads" => Ok(home.join("Downloads")),
        "all" => Ok(PathBuf::from("/")),
        "custom" => {
            let raw = custom_dir
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Please select a custom directory first".to_string())?;
            let path = PathBuf::from(raw);
            if !path.is_dir() {
                return Err(format!("Specified directory does not exist or is not accessible: {raw}"));
            }
            Ok(path)
        }
        _ => Ok(home),
    }
}

/// 判断路径是否属于高频噪声（隐藏项、缓存、App 包内部、开发依赖目录）
fn is_noise_path(path: &Path) -> bool {
    let path_str = path.to_string_lossy();
    for seg in NOISE_PATH_SEGMENTS {
        if path_str.contains(seg) {
            return true;
        }
    }

    for component in path.components() {
        if let Some(name) = component.as_os_str().to_str() {
            if name.starts_with('.') && name.len() > 1 {
                return true;
            }
            if NOISE_DIR_NAMES.contains(&name) {
                return true;
            }
        }
    }

    false
}

fn extension_matches_category(ext: &str, is_dir: bool, category: &str) -> bool {
    match category {
        "" | "all" => true,
        "folder" => is_dir,
        "document" => !is_dir && DOC_EXTENSIONS.contains(&ext),
        "image" => !is_dir && IMAGE_EXTENSIONS.contains(&ext),
        "media" => !is_dir && MEDIA_EXTENSIONS.contains(&ext),
        "archive" => !is_dir && ARCHIVE_EXTENSIONS.contains(&ext),
        "code" => !is_dir && CODE_EXTENSIONS.contains(&ext),
        _ => true,
    }
}

/// 计算单条搜索结果的相关度得分（分数越高越靠前）
fn compute_relevance_score(
    name_lower: &str,
    stem_lower: &str,
    path_lower: &str,
    terms_lower: &[String],
    modified_ms: i64,
    now_ms: i64,
) -> i32 {
    let mut score = 0;

    if !terms_lower.is_empty() {
        let joined = terms_lower.join(" ");
        if name_lower == joined {
            score += 140;
        } else if stem_lower == joined {
            score += 120;
        } else if name_lower.starts_with(&joined) {
            score += 85;
        }

        for term in terms_lower {
            if name_lower == term {
                score += 90;
            } else if stem_lower == term {
                score += 75;
            } else if name_lower.starts_with(term) {
                score += 55;
            } else if name_lower.contains(term) {
                score += 35;
            } else if path_lower.contains(term) {
                score += 12;
            }
        }
    }

    // 近期修改的文件轻微加权，让常用/新文件优先浮现
    let age_ms = now_ms.saturating_sub(modified_ms);
    if age_ms <= 7 * 24 * 3600 * 1000 {
        score += 12;
    } else if age_ms <= 30 * 24 * 3600 * 1000 {
        score += 6;
    }

    // 路径越浅越可能是用户主动整理的文件
    let depth = path_lower.matches('/').count() as i32;
    score -= (depth / 3).min(15);

    score
}

/// 校验单个候选路径是否满足全部过滤条件，并构建返回条目
fn evaluate_candidate(
    path: &Path,
    req: &FileSearchRequest,
    parsed: &ParsedQuery,
    terms_lower: &[String],
    compiled_regex: Option<&regex::Regex>,
    now_ms: i64,
) -> Option<FileSearchItem> {
    if !req.include_hidden && is_noise_path(path) {
        return None;
    }

    let name = path.file_name()?.to_string_lossy().to_string();
    let path_str = path.to_string_lossy().to_string();
    let name_lower = name.to_ascii_lowercase();
    let path_lower = path_str.to_ascii_lowercase();

    // 排除词过滤
    for ex in &parsed.excludes {
        if name_lower.contains(ex) || path_lower.contains(ex) {
            return None;
        }
    }

    // 名称/路径匹配
    if let Some(re) = compiled_regex {
        if !re.is_match(&name) {
            return None;
        }
    } else {
        for term in terms_lower {
            if !name_lower.contains(term) && !path_lower.contains(term) {
                return None;
            }
        }
    }

    let metadata = fs::symlink_metadata(path).ok()?;
    let is_dir = metadata.is_dir();
    let extension = if is_dir {
        String::new()
    } else {
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default()
    };

    if !extension_matches_category(&extension, is_dir, &req.category) {
        return None;
    }

    if !parsed.extensions.is_empty() && (is_dir || !parsed.extensions.contains(&extension)) {
        return None;
    }

    let size_bytes = if is_dir { 0 } else { metadata.len() };
    if let Some(min_size) = parsed.min_size {
        if is_dir || size_bytes < min_size {
            return None;
        }
    }
    if let Some(max_size) = parsed.max_size {
        if is_dir || size_bytes > max_size {
            return None;
        }
    }

    let modified_secs = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    if let Some(after_secs) = parsed.modified_after_secs {
        if modified_secs < after_secs {
            return None;
        }
    }

    let modified_ms = (modified_secs as i64).saturating_mul(1000);
    let stem_lower = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let score = compute_relevance_score(
        &name_lower,
        &stem_lower,
        &path_lower,
        terms_lower,
        modified_ms,
        now_ms,
    );

    let parent_dir = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    Some(FileSearchItem {
        path: path_str,
        name,
        parent_dir,
        extension,
        is_dir,
        size_bytes,
        modified_ms,
        score,
    })
}

/// 转义 Spotlight 查询字面量中的特殊字符，防止查询语法注入或解析失败
fn escape_spotlight_literal(raw: &str) -> String {
    let mut escaped = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '*' => escaped.push_str("\\*"),
            _ => escaped.push(ch),
        }
    }
    escaped
}

/// 构造 macOS Spotlight (`mdfind`) 查询语句
fn build_spotlight_predicate(req: &FileSearchRequest, parsed: &ParsedQuery, now_secs: u64) -> String {
    let mut clauses: Vec<String> = Vec::new();

    for term in &parsed.terms {
        let escaped = escape_spotlight_literal(term);
        clauses.push(format!("kMDItemFSName == \"*{escaped}*\"cd"));
    }

    if req.category == "folder" {
        clauses.push("kMDItemContentType == \"public.folder\"".to_string());
    } else if !parsed.extensions.is_empty() {
        let ext_clauses: Vec<String> = parsed
            .extensions
            .iter()
            .map(|ext| {
                let escaped = escape_spotlight_literal(ext);
                format!("kMDItemFSName == \"*.{escaped}\"c")
            })
            .collect();
        clauses.push(format!("({})", ext_clauses.join(" || ")));
    } else {
        let category_exts: Option<&[&str]> = match req.category.as_str() {
            "document" => Some(DOC_EXTENSIONS),
            "image" => Some(IMAGE_EXTENSIONS),
            "media" => Some(MEDIA_EXTENSIONS),
            "archive" => Some(ARCHIVE_EXTENSIONS),
            "code" => Some(CODE_EXTENSIONS),
            _ => None,
        };
        if let Some(exts) = category_exts {
            let ext_clauses: Vec<String> = exts
                .iter()
                .map(|ext| format!("kMDItemFSName == \"*.{ext}\"c"))
                .collect();
            clauses.push(format!("({})", ext_clauses.join(" || ")));
        }
    }

    if let Some(min_size) = parsed.min_size {
        clauses.push(format!("kMDItemFSSize >= {min_size}"));
    }
    if let Some(max_size) = parsed.max_size {
        clauses.push(format!("kMDItemFSSize <= {max_size}"));
    }

    if let Some(after_secs) = parsed.modified_after_secs {
        let delta = now_secs.saturating_sub(after_secs);
        clauses.push(format!("kMDItemFSContentChangeDate >= $time.now(-{delta})"));
    }

    if clauses.is_empty() {
        "kMDItemFSName == \"*\"".to_string()
    } else {
        clauses.join(" && ")
    }
}

/// 主动终止上一次仍在运行的 Spotlight 子进程
fn kill_active_spotlight_pid(state: &AppState) {
    if let Ok(mut guard) = state.finder_active_pid.lock() {
        if let Some(pid) = guard.take() {
            let _ = Command::new("kill")
                .args(["-TERM", &pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}

struct EngineOutput {
    items: Vec<FileSearchItem>,
    total_matched: usize,
    truncated: bool,
    cancelled: bool,
}

/// Spotlight 主引擎：流式读取 mdfind 输出并在达到候选上限或被取消时立即终止子进程
fn run_spotlight_search(
    root: &Path,
    req: &FileSearchRequest,
    parsed: &ParsedQuery,
    terms_lower: &[String],
    limit: usize,
    now_secs: u64,
    now_ms: i64,
    my_seq: u64,
    state: &AppState,
) -> Result<EngineOutput, String> {
    let predicate = build_spotlight_predicate(req, parsed, now_secs);
    let mut cmd = Command::new("mdfind");
    if root != Path::new("/") {
        cmd.arg("-onlyin").arg(root);
    }
    cmd.arg(&predicate)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("Failed to start macOS Spotlight (mdfind): {err}"))?;

    let pid = child.id();
    if let Ok(mut guard) = state.finder_active_pid.lock() {
        *guard = Some(pid);
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Unable to read Spotlight output stream".to_string())?;
    let reader = BufReader::new(stdout);

    let candidate_cap = (limit * CANDIDATE_MULTIPLIER).min(MAX_CANDIDATE_CAP);
    let mut items = Vec::with_capacity(limit.min(512));
    let mut seen = HashSet::new();
    let mut total_matched = 0usize;
    let mut truncated = false;
    let mut cancelled = false;

    for line_res in reader.lines() {
        if state.finder_search_seq.load(AtomicOrdering::Relaxed) != my_seq {
            cancelled = true;
            let _ = child.kill();
            break;
        }

        let line = match line_res {
            Ok(l) => l,
            Err(_) => continue,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
            continue;
        }

        let path = Path::new(trimmed);
        if let Some(item) = evaluate_candidate(path, req, parsed, terms_lower, None, now_ms) {
            total_matched += 1;
            items.push(item);
            if items.len() >= candidate_cap {
                truncated = true;
                let _ = child.kill();
                break;
            }
        }
    }

    let _ = child.wait();
    if let Ok(mut guard) = state.finder_active_pid.lock() {
        if *guard == Some(pid) {
            *guard = None;
        }
    }

    Ok(EngineOutput {
        items,
        total_matched,
        truncated,
        cancelled,
    })
}

/// Rust 目录直扫兜底引擎：支持正则、隐藏文件与未建 Spotlight 索引的目录
fn run_direct_scan_search(
    root: &Path,
    req: &FileSearchRequest,
    parsed: &ParsedQuery,
    terms_lower: &[String],
    limit: usize,
    now_ms: i64,
    my_seq: u64,
    state: &AppState,
) -> Result<EngineOutput, String> {
    let compiled_regex = if req.use_regex {
        let pattern = parsed
            .terms
            .first()
            .map(String::as_str)
            .unwrap_or_default();
        if pattern.is_empty() {
            None
        } else {
            let re = RegexBuilder::new(pattern)
                .case_insensitive(true)
                .build()
                .map_err(|err| format!("Invalid regular expression: {err}"))?;
            Some(re)
        }
    } else {
        None
    };

    let candidate_cap = (limit * CANDIDATE_MULTIPLIER).min(MAX_CANDIDATE_CAP);
    let include_hidden = req.include_hidden;
    let mut items = Vec::with_capacity(limit.min(512));
    let mut total_matched = 0usize;
    let mut truncated = false;
    let mut cancelled = false;
    let mut visited = 0usize;

    // 防止在全盘直扫时卡死：设置单次直扫超时保护（8 秒）
    let deadline = Instant::now() + Duration::from_secs(8);

    let walker = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if include_hidden {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            if name.starts_with('.') && name.len() > 1 {
                return false;
            }
            if entry.file_type().is_dir() && NOISE_DIR_NAMES.contains(&name.as_ref()) {
                return false;
            }
            if entry.file_type().is_dir() && name.ends_with(".app") {
                // 允许 .app 本身出现在结果里，但跳过深入 .app 内部扫描
                return true;
            }
            !is_noise_path(entry.path())
        });

    for entry_res in walker {
        visited += 1;
        if visited % 256 == 0 {
            if state.finder_search_seq.load(AtomicOrdering::Relaxed) != my_seq {
                cancelled = true;
                break;
            }
            if Instant::now() >= deadline {
                truncated = true;
                break;
            }
        }

        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        if entry.depth() == 0 {
            continue;
        }

        if let Some(item) = evaluate_candidate(
            entry.path(),
            req,
            parsed,
            terms_lower,
            compiled_regex.as_ref(),
            now_ms,
        ) {
            total_matched += 1;
            items.push(item);
            if items.len() >= candidate_cap {
                truncated = true;
                break;
            }
        }
    }

    Ok(EngineOutput {
        items,
        total_matched,
        truncated,
        cancelled,
    })
}

fn sort_items(items: &mut [FileSearchItem], sort_by: &str, sort_order: &str) {
    let ascending = sort_order == "asc";
    items.sort_by(|a, b| {
        let cmp = match sort_by {
            "modified" => a.modified_ms.cmp(&b.modified_ms),
            "size" => a.size_bytes.cmp(&b.size_bytes),
            "name" => a
                .name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase()),
            _ => a
                .score
                .cmp(&b.score)
                .then_with(|| a.modified_ms.cmp(&b.modified_ms)),
        };

        let ordered = if ascending { cmp } else { cmp.reverse() };
        ordered.then_with(|| a.path.cmp(&b.path))
    });
}

/// 获取 macOS 常用搜索目录预设路径
#[tauri::command]
pub fn get_finder_presets() -> FinderPresets {
    let home = get_home_dir();
    FinderPresets {
        home_dir: home.to_string_lossy().to_string(),
        desktop_dir: home.join("Desktop").to_string_lossy().to_string(),
        downloads_dir: home.join("Downloads").to_string_lossy().to_string(),
    }
}

/// 执行文件查找：优先 macOS Spotlight，按需自动切换或回退至 Rust 并发直扫
#[tauri::command]
pub async fn search_files(
    state: State<'_, AppState>,
    request: FileSearchRequest,
) -> Result<FileSearchResponse, String> {
    let app_state = state.inner().clone();
    let my_seq = app_state
        .finder_search_seq
        .fetch_add(1, AtomicOrdering::SeqCst)
        + 1;
    // 立即终止上一次可能仍在运行的 Spotlight 进程
    kill_active_spotlight_pid(&app_state);

    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let root = resolve_search_root(&request.scope, request.custom_dir.as_deref())?;
        let root_str = root.to_string_lossy().to_string();

        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let now_ms = (now_secs as i64).saturating_mul(1000);
        let parsed = parse_search_query(&request, now_secs);

        if parsed.is_empty_search(&request.category) {
            return Ok(FileSearchResponse {
                items: Vec::new(),
                engine: "spotlight".to_string(),
                root_path: root_str,
                total_matched: 0,
                truncated: false,
                elapsed_ms: started.elapsed().as_millis() as u64,
                cancelled: false,
                notice: None,
            });
        }

        let limit = request
            .limit
            .unwrap_or(DEFAULT_RESULT_LIMIT)
            .clamp(1, MAX_RESULT_LIMIT);
        let terms_lower: Vec<String> = parsed
            .terms
            .iter()
            .map(|t| t.to_ascii_lowercase())
            .collect();

        // 决定优先使用的检索引擎
        let force_direct = !cfg!(target_os = "macos")
            || request.use_regex
            || (request.include_hidden && request.scope != "all");

        let mut engine_name = if force_direct {
            "direct_scan"
        } else {
            "spotlight"
        };
        let mut notice: Option<String> = if request.use_regex {
            Some("Regex mode enabled; switched to direct directory scan engine".to_string())
        } else if request.include_hidden && request.scope != "all" {
            Some("Hidden and dev directories enabled; using direct scan engine for complete results".to_string())
        } else {
            None
        };

        let mut output = if force_direct {
            run_direct_scan_search(
                &root,
                &request,
                &parsed,
                &terms_lower,
                limit,
                now_ms,
                my_seq,
                &app_state,
            )?
        } else {
            match run_spotlight_search(
                &root,
                &request,
                &parsed,
                &terms_lower,
                limit,
                now_secs,
                now_ms,
                my_seq,
                &app_state,
            ) {
                Ok(res) => {
                    // 当在自定义目录中 Spotlight 返回 0 条（常见于未建索引的外置盘/临时目录），自动回退直扫
                    if !res.cancelled && res.items.is_empty() && request.scope == "custom" {
                        engine_name = "direct_scan";
                        notice = Some(
                            "No Spotlight index results for this directory; fell back to direct directory scan".to_string(),
                        );
                        run_direct_scan_search(
                            &root,
                            &request,
                            &parsed,
                            &terms_lower,
                            limit,
                            now_ms,
                            my_seq,
                            &app_state,
                        )?
                    } else {
                        res
                    }
                }
                Err(_) => {
                    engine_name = "direct_scan";
                    notice = Some("Spotlight is unavailable; switched to direct directory scan engine".to_string());
                    run_direct_scan_search(
                        &root,
                        &request,
                        &parsed,
                        &terms_lower,
                        limit,
                        now_ms,
                        my_seq,
                        &app_state,
                    )?
                }
            }
        };

        if output.cancelled {
            return Ok(FileSearchResponse {
                items: Vec::new(),
                engine: engine_name.to_string(),
                root_path: root_str,
                total_matched: 0,
                truncated: false,
                elapsed_ms: started.elapsed().as_millis() as u64,
                cancelled: true,
                notice: None,
            });
        }

        sort_items(&mut output.items, &request.sort_by, &request.sort_order);
        if output.items.len() > limit {
            output.items.truncate(limit);
            output.truncated = true;
        }

        Ok(FileSearchResponse {
            items: output.items,
            engine: engine_name.to_string(),
            root_path: root_str,
            total_matched: output.total_matched,
            truncated: output.truncated,
            elapsed_ms: started.elapsed().as_millis() as u64,
            cancelled: false,
            notice,
        })
    })
    .await
    .map_err(|err| format!("Search task aborted unexpectedly: {err}"))?
}

/// 在系统文件管理器（macOS Finder）中定位并高亮显示文件
#[tauri::command]
pub fn reveal_in_finder(path: String) -> Result<(), String> {
    let target = Path::new(path.trim());
    if !target.exists() {
        return Err(format!("File or directory does not exist: {path}"));
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", path.trim()])
            .spawn()
            .map_err(|err| format!("Failed to reveal in Finder: {err}"))?;
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .args(["/select,", path.trim()])
            .spawn()
            .map_err(|err| format!("Failed to reveal in Explorer: {err}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = target.parent().unwrap_or(target);
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|err| format!("Failed to open containing folder: {err}"))?;
    }

    Ok(())
}

/// 调用 macOS 原生 QuickLook 快速预览文件
#[tauri::command]
pub fn quick_look_file(path: String) -> Result<(), String> {
    let target = Path::new(path.trim());
    if !target.exists() {
        return Err(format!("File does not exist: {path}"));
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("qlmanage")
            .args(["-p", path.trim()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|err| format!("Failed to launch QuickLook preview: {err}"))?;
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err("QuickLook preview is only supported on macOS".to_string())
    }
}

/// 安全移至系统废纸篓（通过 AppleScript argv 传参，杜绝脚本注入且支持 Finder 放回原处）
#[tauri::command]
pub fn move_to_trash(paths: Vec<String>) -> Result<TrashResult, String> {
    if paths.is_empty() {
        return Ok(TrashResult {
            trashed_count: 0,
            failed: Vec::new(),
        });
    }

    let mut trashed_count = 0usize;
    let mut failed = Vec::new();

    #[cfg(target_os = "macos")]
    {
        for raw in paths {
            let trimmed = raw.trim();
            if trimmed.is_empty() || !Path::new(trimmed).exists() {
                failed.push(format!("Path does not exist: {trimmed}"));
                continue;
            }

            let status = Command::new("osascript")
                .args([
                    "-e",
                    "on run argv",
                    "-e",
                    "tell application \"Finder\" to delete POSIX file (item 1 of argv)",
                    "-e",
                    "end run",
                    "--",
                    trimmed,
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .output();

            match status {
                Ok(out) if out.status.success() => {
                    trashed_count += 1;
                }
                Ok(out) => {
                    let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    failed.push(format!("{trimmed}: {msg}"));
                }
                Err(err) => {
                    failed.push(format!("{trimmed}: {err}"));
                }
            }
        }
        Ok(TrashResult {
            trashed_count,
            failed,
        })
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (trashed_count, failed);
        Err("Moving files to trash is not yet implemented on this platform".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_base_request(query: &str) -> FileSearchRequest {
        FileSearchRequest {
            query: query.to_string(),
            scope: "custom".to_string(),
            custom_dir: None,
            category: "all".to_string(),
            size_filter: "any".to_string(),
            modified_filter: "any".to_string(),
            use_regex: false,
            include_hidden: false,
            sort_by: "relevance".to_string(),
            sort_order: "desc".to_string(),
            limit: Some(100),
        }
    }

    #[test]
    fn parse_query_handles_inline_syntax_and_quotes() {
        let now = 1_800_000_000u64;
        let req = make_base_request(
            "\"2026 发票\" ext:pdf,docx size:>2mb size:<20mb dm:7d -draft -temp",
        );
        let parsed = parse_search_query(&req, now);

        assert_eq!(parsed.terms, vec!["2026 发票"]);
        assert_eq!(parsed.excludes, vec!["draft", "temp"]);
        assert!(parsed.extensions.contains("pdf"));
        assert!(parsed.extensions.contains("docx"));
        assert_eq!(parsed.min_size, Some(2 * 1024 * 1024));
        assert_eq!(parsed.max_size, Some(20 * 1024 * 1024));
        assert_eq!(parsed.modified_after_secs, Some(now - 7 * 24 * 3600));
    }

    #[test]
    fn escape_spotlight_literal_escapes_special_chars() {
        assert_eq!(
            escape_spotlight_literal("foo\"bar\\baz*1"),
            "foo\\\"bar\\\\baz\\*1"
        );
    }

    #[test]
    fn noise_path_filter_blocks_caches_and_node_modules() {
        assert!(is_noise_path(Path::new(
            "/Users/demo/project/node_modules/react/index.js"
        )));
        assert!(is_noise_path(Path::new(
            "/Users/demo/Library/Caches/com.apple.Safari/Cache.db"
        )));
        assert!(is_noise_path(Path::new(
            "/Applications/Safari.app/Contents/Info.plist"
        )));
        assert!(!is_noise_path(Path::new(
            "/Users/demo/Documents/2026-report.pdf"
        )));
    }

    #[test]
    fn direct_scan_finds_matching_files_and_supports_regex() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("mtototools_finder_test_{nanos}"));
        let sub = root.join("docs");
        let noise = root.join("node_modules");
        fs::create_dir_all(&sub).unwrap();
        fs::create_dir_all(&noise).unwrap();

        fs::write(sub.join("invoice_2026_01.pdf"), b"pdf-data").unwrap();
        fs::write(sub.join("invoice_2026_02.txt"), b"txt-data").unwrap();
        fs::write(noise.join("invoice_2026_03.pdf"), b"ignored").unwrap();

        let state = AppState::default();
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let now_ms = (now_secs as i64) * 1000;

        // 关键词 + 扩展名过滤，自动排除 node_modules
        let mut req = make_base_request("invoice ext:pdf");
        req.custom_dir = Some(root.to_string_lossy().to_string());
        let parsed = parse_search_query(&req, now_secs);
        let terms_lower: Vec<String> = parsed.terms.iter().map(|t| t.to_lowercase()).collect();
        let res = run_direct_scan_search(&root, &req, &parsed, &terms_lower, 100, now_ms, 0, &state)
            .unwrap();
        assert_eq!(res.items.len(), 1);
        assert_eq!(res.items[0].name, "invoice_2026_01.pdf");

        // 正则匹配
        let mut regex_req = make_base_request("^invoice_2026_0[12]\\.(pdf|txt)$");
        regex_req.use_regex = true;
        regex_req.custom_dir = Some(root.to_string_lossy().to_string());
        let parsed_re = parse_search_query(&regex_req, now_secs);
        let terms_re: Vec<String> = parsed_re.terms.iter().map(|t| t.to_lowercase()).collect();
        let res_re = run_direct_scan_search(
            &root,
            &regex_req,
            &parsed_re,
            &terms_re,
            100,
            now_ms,
            0,
            &state,
        )
        .unwrap();
        assert_eq!(res_re.items.len(), 2);

        let _ = fs::remove_dir_all(&root);
    }
}
