use std::fs;
use std::path::Path;

use encoding_rs::{GB18030, UTF_16BE, UTF_16LE};
use serde::Serialize;

/// 单个文本文件体积上限：10 MB，防止超大文件导致前端编辑器卡顿
const MAX_TEXT_FILE_BYTES: u64 = 10 * 1024 * 1024;

/// 二进制嗅探最大采样字节数
const BINARY_SNIFF_LIMIT: usize = 8192;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFileReadResult {
    pub path: String,
    pub name: String,
    pub extension: String,
    pub size_bytes: u64,
    pub encoding: String,
    pub line_ending: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFileWriteResult {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub encoding: String,
    pub line_ending: String,
}

/// 判断字节切片是否为疑似二进制内容（含 NUL 字节或高比例不可打印控制字符）
fn looks_like_binary(bytes: &[u8]) -> bool {
    let sample_len = bytes.len().min(BINARY_SNIFF_LIMIT);
    if sample_len == 0 {
        return false;
    }

    let mut suspicious_count = 0usize;
    for &byte in &bytes[..sample_len] {
        if byte == 0x00 {
            return true;
        }
        // 允许常见空白控制符：\t(0x09), \n(0x0A), \x0C(0x0C), \r(0x0D)
        if byte < 0x09 || (byte > 0x0D && byte < 0x20 && byte != 0x1B) {
            suspicious_count += 1;
        }
    }

    (suspicious_count as f64) / (sample_len as f64) > 0.10
}

/// 统计文本换行符风格：LF / CRLF / MIXED
fn detect_line_ending(content: &str) -> String {
    let bytes = content.as_bytes();
    let mut crlf_count = 0usize;
    let mut lf_only_count = 0usize;

    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' && i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
            crlf_count += 1;
            i += 2;
            continue;
        }
        if bytes[i] == b'\n' {
            lf_only_count += 1;
        }
        i += 1;
    }

    match (crlf_count > 0, lf_only_count > 0) {
        (true, true) => "MIXED".to_string(),
        (true, false) => "CRLF".to_string(),
        _ => "LF".to_string(),
    }
}

/// 自动识别编码并解码字节为 UTF-8 字符串，返回 (编码名称, 解码后文本)
fn decode_text_bytes(bytes: &[u8]) -> Result<(String, String), String> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let rest = &bytes[3..];
        if looks_like_binary(rest) {
            return Err("Binary file detected; text diff is not supported".to_string());
        }
        let text = String::from_utf8_lossy(rest).into_owned();
        return Ok(("UTF-8 BOM".to_string(), text));
    }

    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (decoded, _, _) = UTF_16LE.decode(&bytes[2..]);
        return Ok(("UTF-16 LE".to_string(), decoded.into_owned()));
    }

    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (decoded, _, _) = UTF_16BE.decode(&bytes[2..]);
        return Ok(("UTF-16 BE".to_string(), decoded.into_owned()));
    }

    if looks_like_binary(bytes) {
        return Err("Binary file detected; text diff is not supported".to_string());
    }

    if let Ok(utf8_str) = std::str::from_utf8(bytes) {
        return Ok(("UTF-8".to_string(), utf8_str.to_string()));
    }

    // 非法 UTF-8 时尝试按 GB18030（向下兼容 GBK/GB2312）解码
    let (gb_decoded, _, had_errors) = GB18030.decode(bytes);
    if !had_errors {
        return Ok(("GBK".to_string(), gb_decoded.into_owned()));
    }

    // 兜底使用 UTF-8 lossy 解码
    Ok(("UTF-8".to_string(), String::from_utf8_lossy(bytes).into_owned()))
}

/// 按目标换行符风格规范化文本
fn normalize_line_endings(content: &str, line_ending: &str) -> String {
    match line_ending {
        "CRLF" => {
            let lf_only = content.replace("\r\n", "\n");
            lf_only.replace('\n', "\r\n")
        }
        "LF" => content.replace("\r\n", "\n"),
        _ => content.to_string(),
    }
}

/// 按目标编码将字符串编码为字节切片
fn encode_text_bytes(content: &str, encoding: &str) -> Vec<u8> {
    match encoding {
        "UTF-8 BOM" => {
            let mut out = Vec::with_capacity(3 + content.len());
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(content.as_bytes());
            out
        }
        "UTF-16 LE" => {
            let mut out = Vec::with_capacity(2 + content.len() * 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for unit in content.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
            }
            out
        }
        "UTF-16 BE" => {
            let mut out = Vec::with_capacity(2 + content.len() * 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for unit in content.encode_utf16() {
                out.extend_from_slice(&unit.to_be_bytes());
            }
            out
        }
        "GBK" => {
            let (encoded, _, _) = GB18030.encode(content);
            encoded.into_owned()
        }
        _ => content.as_bytes().to_vec(),
    }
}

/// 安全读取本地文本文件，自动执行体积校验、二进制拦截、编码与换行符识别
#[tauri::command]
pub fn read_text_file(path: String) -> Result<TextFileReadResult, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path cannot be empty".to_string());
    }

    let file_path = Path::new(trimmed);
    if !file_path.exists() {
        return Err(format!("File does not exist: {}", trimmed));
    }
    if !file_path.is_file() {
        return Err("Only regular text files are supported; directories cannot be opened".to_string());
    }

    let metadata =
        fs::metadata(file_path).map_err(|err| format!("Failed to read file metadata: {}", err))?;
    let size_bytes = metadata.len();
    if size_bytes > MAX_TEXT_FILE_BYTES {
        let size_mb = (size_bytes as f64) / (1024.0 * 1024.0);
        return Err(format!(
            "File size is {:.2} MB, which exceeds the 10 MB safety limit and was blocked to prevent UI lag",
            size_mb
        ));
    }

    let bytes = fs::read(file_path).map_err(|err| format!("Failed to read file content: {}", err))?;
    let (encoding, content) = decode_text_bytes(&bytes)?;
    let line_ending = detect_line_ending(&content);

    let name = file_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| trimmed.to_string());
    let extension = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    Ok(TextFileReadResult {
        path: file_path.to_string_lossy().to_string(),
        name,
        extension,
        size_bytes,
        encoding,
        line_ending,
        content,
    })
}

/// 将编辑或合并后的文本写回本地文件（支持保持原编码与换行符）
#[tauri::command]
pub fn write_text_file(
    path: String,
    content: String,
    encoding: Option<String>,
    line_ending: Option<String>,
) -> Result<TextFileWriteResult, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Save path cannot be empty".to_string());
    }

    let file_path = Path::new(trimmed);
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("Failed to create target directory: {}", err))?;
        }
    }

    let target_encoding = encoding
        .map(|e| e.trim().to_string())
        .filter(|e| !e.is_empty())
        .unwrap_or_else(|| "UTF-8".to_string());
    let target_line_ending = line_ending
        .map(|le| le.trim().to_string())
        .filter(|le| !le.is_empty())
        .unwrap_or_else(|| "LF".to_string());

    let normalized = normalize_line_endings(&content, &target_line_ending);
    let encoded_bytes = encode_text_bytes(&normalized, &target_encoding);

    fs::write(file_path, &encoded_bytes)
        .map_err(|err| format!("Failed to write file: {}", err))?;

    let name = file_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| trimmed.to_string());

    Ok(TextFileWriteResult {
        path: file_path.to_string_lossy().to_string(),
        name,
        size_bytes: encoded_bytes.len() as u64,
        encoding: target_encoding,
        line_ending: target_line_ending,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_decode_utf8_and_bom_and_gbk() {
        let (enc, text) = decode_text_bytes("你好, world\n".as_bytes()).unwrap();
        assert_eq!(enc, "UTF-8");
        assert_eq!(text, "你好, world\n");

        let mut bom_bytes = vec![0xEF, 0xBB, 0xBF];
        bom_bytes.extend_from_slice("hello\r\n".as_bytes());
        let (enc_bom, text_bom) = decode_text_bytes(&bom_bytes).unwrap();
        assert_eq!(enc_bom, "UTF-8 BOM");
        assert_eq!(text_bom, "hello\r\n");

        let (gbk_bytes, _, _) = GB18030.encode("中文GBK测试");
        let (enc_gbk, text_gbk) = decode_text_bytes(&gbk_bytes).unwrap();
        assert_eq!(enc_gbk, "GBK");
        assert_eq!(text_gbk, "中文GBK测试");
    }

    #[test]
    fn test_binary_detection() {
        let bin = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01];
        assert!(decode_text_bytes(&bin).is_err());
    }

    #[test]
    fn test_line_ending_detection_and_roundtrip() {
        assert_eq!(detect_line_ending("a\nb\nc"), "LF");
        assert_eq!(detect_line_ending("a\r\nb\r\n"), "CRLF");
        assert_eq!(detect_line_ending("a\r\nb\nc"), "MIXED");

        let normalized = normalize_line_endings("a\nb\r\nc", "CRLF");
        assert_eq!(normalized, "a\r\nb\r\nc");

        let utf16_bytes = encode_text_bytes("hello中国", "UTF-16 LE");
        let (enc, text) = decode_text_bytes(&utf16_bytes).unwrap();
        assert_eq!(enc, "UTF-16 LE");
        assert_eq!(text, "hello中国");
    }
}
