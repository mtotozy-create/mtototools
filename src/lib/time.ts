/**
 * 音频时间格式化与解析工具函数
 */

/**
 * 将秒数格式化为 HH:MM:SS.mmm（或省略毫秒）
 */
export function formatSeconds(seconds: number, withMillis = true): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMillis = Math.round(safe * 1000);
  const hours = Math.floor(totalMillis / 3600000);
  const minutes = Math.floor((totalMillis % 3600000) / 60000);
  const secs = Math.floor((totalMillis % 60000) / 1000);
  const millis = totalMillis % 1000;

  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");

  if (!withMillis) {
    return `${hh}:${mm}:${ss}`;
  }
  const mmm = String(millis).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${mmm}`;
}

/**
 * 将用户输入的时间字符串（HH:MM:SS.mmm / MM:SS / 秒数）解析为秒数；非法返回 null
 */
export function parseTimeText(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }

  if (!trimmed.includes(":")) {
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  const parts = trimmed.split(":");
  if (parts.length !== 2 && parts.length !== 3) {
    return null;
  }

  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }

  if (nums.length === 2) {
    const [m, s] = nums;
    if (m >= 60 || s >= 60) {
      return null;
    }
    return m * 60 + s;
  }

  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) {
    return null;
  }
  return h * 3600 + m * 60 + s;
}

/**
 * 格式化文件字节数为易读字符串
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}
