use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

const SUPPORTED_IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "bmp", "gif"];
const ALLOWED_EXPORT_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageFileInfo {
    pub path: String,
    pub name: String,
    pub stem: String,
    pub extension: String,
    pub parent_dir: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedImageResult {
    pub output_path: String,
    pub output_dir: String,
    pub file_name: String,
    pub size_bytes: u64,
}

fn is_hidden_name(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.starts_with('.'))
        .unwrap_or(false)
}

fn get_normalized_extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
}

fn is_supported_image(path: &Path) -> bool {
    get_normalized_extension(path)
        .map(|ext| SUPPORTED_IMAGE_EXTENSIONS.contains(&ext.as_str()))
        .unwrap_or(false)
}

fn build_image_info(path: &Path) -> Option<ImageFileInfo> {
    if !path.is_file() || !is_supported_image(path) {
        return None;
    }

    let metadata = fs::metadata(path).ok()?;
    let name = path.file_name()?.to_string_lossy().to_string();
    let stem = path.file_stem()?.to_string_lossy().to_string();
    let extension = get_normalized_extension(path)?;
    let parent_dir = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    Some(ImageFileInfo {
        path: path.to_string_lossy().to_string(),
        name,
        stem,
        extension,
        parent_dir,
        size_bytes: metadata.len(),
    })
}

fn collect_images_from_dir(
    dir: &Path,
    include_subdirs: bool,
    seen: &mut HashSet<String>,
    results: &mut Vec<ImageFileInfo>,
) {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if is_hidden_name(&path) {
            continue;
        }

        // 跳过符号链接，防止目录遍历出现循环引用
        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if file_type.is_symlink() {
            continue;
        }

        if file_type.is_dir() {
            if include_subdirs {
                collect_images_from_dir(&path, true, seen, results);
            }
        } else if file_type.is_file() {
            if let Some(info) = build_image_info(&path) {
                if seen.insert(info.path.clone()) {
                    results.push(info);
                }
            }
        }
    }
}

/// 扫描一组文件或目录路径，返回去重且排序后的支持图片列表
#[tauri::command]
pub fn scan_image_paths(
    paths: Vec<String>,
    include_subdirs: bool,
) -> Result<Vec<ImageFileInfo>, String> {
    let mut seen = HashSet::new();
    let mut results = Vec::new();

    for raw_path in paths {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        if !path.exists() {
            continue;
        }

        if path.is_dir() {
            collect_images_from_dir(&path, include_subdirs, &mut seen, &mut results);
        } else if path.is_file() {
            if let Some(info) = build_image_info(&path) {
                if seen.insert(info.path.clone()) {
                    results.push(info);
                }
            }
        }
    }

    results.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(results)
}

/// 清洗文件名后缀，过滤可能导致路径穿越或非法文件名的字符
fn sanitize_suffix(suffix: &str) -> String {
    suffix
        .chars()
        .filter(|ch| {
            !matches!(
                ch,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'
            ) && !ch.is_control()
        })
        .collect()
}

/// 在目标目录下生成不与现有文件或源文件冲突的唯一输出路径
fn resolve_non_conflicting_path(
    output_dir: &Path,
    stem: &str,
    suffix: &str,
    extension: &str,
    source_path: &Path,
) -> PathBuf {
    let base_name = format!("{stem}{suffix}");
    let first_candidate = output_dir.join(format!("{base_name}.{extension}"));
    if !first_candidate.exists() && first_candidate != source_path {
        return first_candidate;
    }

    for index in 1..=9999 {
        let candidate = output_dir.join(format!("{base_name}_{index}.{extension}"));
        if !candidate.exists() && candidate != source_path {
            return candidate;
        }
    }

    // 极端情况下使用时间戳兜底
    let fallback_ts = chrono::Utc::now().timestamp_millis();
    output_dir.join(format!("{base_name}_{fallback_ts}.{extension}"))
}

/// 将前端渲染完成的水印图片二进制数据安全写入本地磁盘（自动防重名、绝不覆盖原图）
#[tauri::command]
pub fn save_watermarked_image(
    source_path: String,
    output_dir: Option<String>,
    suffix: String,
    extension: String,
    data: Vec<u8>,
) -> Result<SavedImageResult, String> {
    if data.is_empty() {
        return Err("Exported image data is empty".to_string());
    }

    let source = PathBuf::from(source_path.trim());
    if !source.is_file() {
        return Err(format!("Source image does not exist: {source_path}"));
    }

    let normalized_ext = extension.trim().trim_start_matches('.').to_ascii_lowercase();
    if !ALLOWED_EXPORT_EXTENSIONS.contains(&normalized_ext.as_str()) {
        return Err(format!("Unsupported export image format: {extension}"));
    }

    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Unable to parse source image filename".to_string())?;

    let target_dir = match output_dir.as_deref().map(str::trim) {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => {
            let parent = source
                .parent()
                .ok_or_else(|| "Unable to resolve source image directory".to_string())?;
            parent.join("watermarked")
        }
    };

    fs::create_dir_all(&target_dir)
        .map_err(|err| format!("Failed to create output directory ({}): {err}", target_dir.display()))?;

    let clean_suffix = sanitize_suffix(&suffix);
    let target_path = resolve_non_conflicting_path(
        &target_dir,
        stem,
        &clean_suffix,
        &normalized_ext,
        &source,
    );

    fs::write(&target_path, &data)
        .map_err(|err| format!("Failed to write image file ({}): {err}", target_path.display()))?;

    let file_name = target_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    Ok(SavedImageResult {
        output_path: target_path.to_string_lossy().to_string(),
        output_dir: target_dir.to_string_lossy().to_string(),
        file_name,
        size_bytes: data.len() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mtototools_{prefix}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitize_suffix_strips_path_traversal_chars() {
        assert_eq!(sanitize_suffix("../_wm/test:1*2?"), ".._wmtest12");
        assert_eq!(sanitize_suffix("_watermarked"), "_watermarked");
    }

    #[test]
    fn scan_image_paths_filters_extensions_and_subdirs() {
        let root = make_temp_dir("scan");
        let sub = root.join("nested");
        fs::create_dir_all(&sub).unwrap();

        fs::write(root.join("a.jpg"), b"fakejpg").unwrap();
        fs::write(root.join("b.PNG"), b"fakepng").unwrap();
        fs::write(root.join("ignore.txt"), b"text").unwrap();
        fs::write(root.join(".hidden.png"), b"hidden").unwrap();
        fs::write(sub.join("c.webp"), b"fakewebp").unwrap();

        let shallow = scan_image_paths(vec![root.to_string_lossy().to_string()], false).unwrap();
        assert_eq!(shallow.len(), 2);

        let deep = scan_image_paths(vec![root.to_string_lossy().to_string()], true).unwrap();
        assert_eq!(deep.len(), 3);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_watermarked_image_avoids_overwriting_existing_files() {
        let root = make_temp_dir("save");
        let src = root.join("photo.jpg");
        fs::write(&src, b"original-photo").unwrap();

        let first = save_watermarked_image(
            src.to_string_lossy().to_string(),
            None,
            "_wm".to_string(),
            "jpg".to_string(),
            b"out-1".to_vec(),
        )
        .unwrap();
        assert_eq!(first.file_name, "photo_wm.jpg");
        assert!(Path::new(&first.output_path).ends_with("watermarked/photo_wm.jpg"));

        let second = save_watermarked_image(
            src.to_string_lossy().to_string(),
            None,
            "_wm".to_string(),
            "jpg".to_string(),
            b"out-2".to_vec(),
        )
        .unwrap();
        assert_eq!(second.file_name, "photo_wm_1.jpg");

        // 源文件内容保持完全未修改
        assert_eq!(fs::read(&src).unwrap(), b"original-photo");

        let _ = fs::remove_dir_all(&root);
    }
}
