import { useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  Eye,
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Trash2
} from "lucide-react";
import { useI18n } from "../../i18n";
import type { Locale } from "../../i18n";
import type { FileSearchItem } from "../../types";

const ROW_HEIGHT = 50;
const OVERSCAN = 8;

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "svg", "heic", "psd"]);
const MEDIA_EXTS = new Set(["mp3", "wav", "m4a", "flac", "mp4", "mov", "mkv", "avi", "webm"]);
const ARCHIVE_EXTS = new Set(["zip", "rar", "7z", "tar", "gz", "dmg", "iso", "pkg"]);
const CODE_EXTS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "py",
  "rs",
  "go",
  "java",
  "swift",
  "c",
  "cpp",
  "json",
  "yaml",
  "yml",
  "toml",
  "html",
  "css",
  "sh"
]);
const DOC_EXTS = new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv"]);

interface VirtualResultListProps {
  items: FileSearchItem[];
  highlightTerms: string[];
  activeIndex: number;
  selectedPaths: Set<string>;
  onSelectIndex: (index: number) => void;
  onToggleSelectPath: (path: string) => void;
  onOpen: (item: FileSearchItem) => void;
  onReveal: (item: FileSearchItem) => void;
  onQuickLook: (item: FileSearchItem) => void;
  onCopyPath: (item: FileSearchItem) => void;
  onTrash: (item: FileSearchItem) => void;
}

function formatSize(bytes: number, isDir: boolean, locale: Locale): string {
  if (isDir) {
    return locale === "zh-CN" ? "文件夹" : "Folder";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatModifiedTime(ms: number, locale: Locale): string {
  if (!ms) {
    return "-";
  }
  const date = new Date(ms);
  const now = Date.now();
  const diffSec = Math.max(0, Math.floor((now - ms) / 1000));

  if (diffSec < 60) {
    return locale === "zh-CN" ? "刚刚" : "Just now";
  }
  if (diffSec < 3600) {
    const minutes = Math.floor(diffSec / 60);
    return locale === "zh-CN" ? `${minutes} 分钟前` : `${minutes}m ago`;
  }
  if (diffSec < 86400) {
    const hours = Math.floor(diffSec / 3600);
    return locale === "zh-CN" ? `${hours} 小时前` : `${hours}h ago`;
  }

  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function renderFileIcon(item: FileSearchItem) {
  if (item.isDir) {
    return <Folder size={17} className="finder-icon folder" />;
  }
  const ext = item.extension.toLowerCase();
  if (IMAGE_EXTS.has(ext)) {
    return <FileImage size={17} className="finder-icon image" />;
  }
  if (MEDIA_EXTS.has(ext)) {
    return <Film size={17} className="finder-icon media" />;
  }
  if (ARCHIVE_EXTS.has(ext)) {
    return <FileArchive size={17} className="finder-icon archive" />;
  }
  if (CODE_EXTS.has(ext)) {
    return <FileCode2 size={17} className="finder-icon code" />;
  }
  if (DOC_EXTS.has(ext)) {
    return <FileText size={17} className="finder-icon doc" />;
  }
  return <File size={17} className="finder-icon generic" />;
}

/**
 * 在文件名中高亮匹配的关键词片段（纯 React 节点渲染，杜绝 XSS 风险）
 */
function renderHighlightedName(name: string, terms: string[]) {
  if (terms.length === 0) {
    return name;
  }
  const escaped = terms
    .filter((t) => t.length > 0)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) {
    return name;
  }

  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = name.split(regex);
  if (parts.length <= 1) {
    return name;
  }

  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="finder-mark">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

/**
 * 高性能虚拟滚动结果列表：仅渲染可视区域内的文件行，支持上千条结果流畅滚动与键盘定位。
 */
export function VirtualResultList({
  items,
  highlightTerms,
  activeIndex,
  selectedPaths,
  onSelectIndex,
  onToggleSelectPath,
  onOpen,
  onReveal,
  onQuickLook,
  onCopyPath,
  onTrash
}: VirtualResultListProps) {
  const { pick, locale } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(460);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }

    const updateHeight = () => {
      setViewportHeight(el.clientHeight || 460);
    };
    updateHeight();

    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 键盘上下切换 activeIndex 时自动将目标行滚动进可视区域
  useEffect(() => {
    const el = containerRef.current;
    if (!el || activeIndex < 0) {
      return;
    }
    const rowTop = activeIndex * ROW_HEIGHT;
    const rowBottom = rowTop + ROW_HEIGHT;
    if (rowTop < el.scrollTop) {
      el.scrollTop = rowTop;
    } else if (rowBottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = rowBottom - el.clientHeight;
    }
  }, [activeIndex]);

  const { startIndex, endIndex, totalHeight } = useMemo(() => {
    const total = items.length * ROW_HEIGHT;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
    const end = Math.min(items.length, start + visibleCount);
    return { startIndex: start, endIndex: end, totalHeight: total };
  }, [items.length, scrollTop, viewportHeight]);

  const visibleItems = useMemo(
    () => items.slice(startIndex, endIndex),
    [items, startIndex, endIndex]
  );

  return (
    <div
      ref={containerRef}
      className="finder-virtual-viewport"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      <div className="finder-virtual-spacer" style={{ height: totalHeight }}>
        {visibleItems.map((item, offset) => {
          const index = startIndex + offset;
          const isActive = index === activeIndex;
          const isChecked = selectedPaths.has(item.path);
          return (
            <div
              key={item.path}
              className={`finder-row ${isActive ? "active" : ""} ${isChecked ? "checked" : ""}`}
              style={{
                height: ROW_HEIGHT,
                transform: `translateY(${index * ROW_HEIGHT}px)`
              }}
              onClick={() => onSelectIndex(index)}
              onDoubleClick={() => onOpen(item)}
            >
              <div
                className="finder-col-check"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleSelectPath(item.path);
                }}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => {}}
                  aria-label={pick(`Select ${item.name}`, `选择 ${item.name}`)}
                />
              </div>

              <div className="finder-col-name">
                {renderFileIcon(item)}
                <div className="finder-name-meta">
                  <div className="finder-file-name" title={item.name}>
                    {renderHighlightedName(item.name, highlightTerms)}
                  </div>
                  <div className="finder-file-path" title={item.parentDir}>
                    {item.parentDir}
                  </div>
                </div>
              </div>

              <div className="finder-col-size">{formatSize(item.sizeBytes, item.isDir, locale)}</div>

              <div
                className="finder-col-time"
                title={new Date(item.modifiedMs).toLocaleString(
                  locale === "zh-CN" ? "zh-CN" : "en-US"
                )}
              >
                {formatModifiedTime(item.modifiedMs, locale)}
              </div>

              <div
                className="finder-col-actions"
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  className="finder-icon-btn"
                  title={pick("QuickLook Preview (Space)", "QuickLook 快速预览 (Space)")}
                  onClick={() => onQuickLook(item)}
                >
                  <Eye size={14} />
                </button>
                <button
                  type="button"
                  className="finder-icon-btn"
                  title={pick("Reveal in Finder (⌘Enter)", "在 Finder 中定位 (⌘Enter)")}
                  onClick={() => onReveal(item)}
                >
                  <FolderOpen size={14} />
                </button>
                <button
                  type="button"
                  className="finder-icon-btn"
                  title={pick("Copy Full Path (⌘C)", "复制完整路径 (⌘C)")}
                  onClick={() => onCopyPath(item)}
                >
                  <Copy size={14} />
                </button>
                <button
                  type="button"
                  className="finder-icon-btn danger"
                  title={pick("Move to Trash", "移至废纸篓")}
                  onClick={() => onTrash(item)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
