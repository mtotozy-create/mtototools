import { useCallback, useEffect, useMemo, useRef } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowUp,
  FolderInput,
  FolderSearch,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X
} from "lucide-react";
import { useI18n } from "../../i18n";
import type {
  FileModifiedFilter,
  FileSearchCategory,
  FileSearchScope,
  FileSizeFilter,
  FileSortBy
} from "../../types";
import { VirtualResultList } from "./VirtualResultList";
import { useFileFinder } from "./useFileFinder";

interface FileFinderToolProps {
  isActive: boolean;
  onSendToBatchRename: (filePaths: string[]) => void;
}

const SCOPE_OPTIONS: Array<{ id: FileSearchScope; labelEn: string; labelZh: string }> = [
  { id: "home", labelEn: "Home (~)", labelZh: "用户目录 (~)" },
  { id: "desktop", labelEn: "Desktop", labelZh: "桌面" },
  { id: "downloads", labelEn: "Downloads", labelZh: "下载" },
  { id: "all", labelEn: "Entire Disk", labelZh: "全盘" },
  { id: "custom", labelEn: "Custom Folder", labelZh: "指定目录" }
];

const CATEGORY_OPTIONS: Array<{ id: FileSearchCategory; labelEn: string; labelZh: string }> = [
  { id: "all", labelEn: "All", labelZh: "全部" },
  { id: "document", labelEn: "Documents", labelZh: "文档" },
  { id: "image", labelEn: "Images", labelZh: "图片" },
  { id: "media", labelEn: "Audio/Video", labelZh: "音视频" },
  { id: "archive", labelEn: "Archives", labelZh: "压缩包" },
  { id: "code", labelEn: "Code", labelZh: "代码" },
  { id: "folder", labelEn: "Folders", labelZh: "文件夹" }
];

const SYNTAX_SNIPPETS: Array<{ label: string; token: string; tipEn: string; tipZh: string }> = [
  {
    label: "ext:pdf",
    token: "ext:pdf",
    tipEn: "Filter by extension (comma-separated)",
    tipZh: "按扩展名过滤（支持逗号分隔）"
  },
  {
    label: "size:>10mb",
    token: "size:>10mb",
    tipEn: "Filter by file size",
    tipZh: "按文件大小过滤"
  },
  {
    label: "dm:7d",
    token: "dm:7d",
    tipEn: "Modified in last 7 days (supports today/7d/30d/1y)",
    tipZh: "最近 7 天修改（支持 today/7d/30d/1y）"
  },
  {
    label: "-backup",
    token: "-backup",
    tipEn: "Exclude files or paths containing this term",
    tipZh: "排除包含指定词的文件或路径"
  }
];

/**
 * 从原始搜索框文本中提取用于高亮的纯关键词（排除语法修饰词和排除词）
 */
function extractHighlightTerms(query: string, useRegex: boolean): string[] {
  if (useRegex) {
    return [];
  }
  return query
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^"|"$/g, ""))
    .filter((token) => {
      if (!token) {
        return false;
      }
      const lower = token.toLowerCase();
      if (
        lower.startsWith("ext:") ||
        lower.startsWith("size:") ||
        lower.startsWith("dm:") ||
        token.startsWith("-")
      ) {
        return false;
      }
      return true;
    });
}

/**
 * 极速文件查找主界面：
 * 基于 macOS Spotlight 主引擎 + Rust 目录直扫兜底，支持内联语法、虚拟滚动、QuickLook 与批量重命名联动。
 */
export function FileFinderTool({ isActive, onSendToBatchRename }: FileFinderToolProps) {
  const { pick, locale } = useI18n();
  const {
    filters,
    presets,
    response,
    items,
    isSearching,
    errorMessage,
    toastMessage,
    activeIndex,
    selectedPaths,
    setActiveIndex,
    updateFilter,
    resetFilters,
    toggleSort,
    toggleSelectPath,
    toggleSelectAll,
    clearSelection,
    refreshSearch,
    handleOpenItem,
    handleRevealItem,
    handleQuickLookItem,
    handleCopyText,
    handleTrashPaths,
    showToast
  } = useFileFinder();

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // 切换到文件查找页时自动聚焦搜索框
  useEffect(() => {
    if (isActive) {
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  }, [isActive]);

  const activeItem = activeIndex >= 0 && activeIndex < items.length ? items[activeIndex] : null;

  // 键盘流交互：↑/↓ 选行、Enter 打开、Cmd+Enter Finder 定位、Space QuickLook、Cmd+C 复制路径、Cmd+K 聚焦搜索框
  useEffect(() => {
    if (!isActive) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInputFocused =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (event.key === "ArrowDown" && items.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => (prev < items.length - 1 ? prev + 1 : 0));
        return;
      }

      if (event.key === "ArrowUp" && items.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => (prev > 0 ? prev - 1 : items.length - 1));
        return;
      }

      if (event.key === "Enter" && activeItem) {
        if (event.metaKey || event.ctrlKey) {
          event.preventDefault();
          void handleRevealItem(activeItem);
          return;
        }
        if (!isInputFocused) {
          event.preventDefault();
          void handleOpenItem(activeItem);
          return;
        }
      }

      if (event.key === " " && !isInputFocused && activeItem) {
        event.preventDefault();
        void handleQuickLookItem(activeItem);
        return;
      }

      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "c" &&
        !isInputFocused &&
        activeItem
      ) {
        const selection = window.getSelection()?.toString();
        if (!selection) {
          event.preventDefault();
          void handleCopyText(activeItem.path, pick("full path", "完整路径"));
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isActive,
    items.length,
    activeItem,
    setActiveIndex,
    handleOpenItem,
    handleRevealItem,
    handleQuickLookItem,
    handleCopyText,
    pick
  ]);

  const handlePickCustomDir = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select Target Folder to Search", "选择要查找的目标目录")
    });
    if (!selected || Array.isArray(selected)) {
      return;
    }
    updateFilter("customDir", selected);
    updateFilter("scope", "custom");
  }, [updateFilter, pick]);

  const handleInsertSnippet = useCallback(
    (token: string) => {
      const current = filters.query.trim();
      const next = current ? `${current} ${token}` : token;
      updateFilter("query", next);
      searchInputRef.current?.focus();
    },
    [filters.query, updateFilter]
  );

  const selectedFileOnlyPaths = useMemo(() => {
    if (selectedPaths.size === 0) {
      return [];
    }
    return items
      .filter((item) => !item.isDir && selectedPaths.has(item.path))
      .map((item) => item.path);
  }, [items, selectedPaths]);

  const handleBatchSendToRename = useCallback(() => {
    if (selectedFileOnlyPaths.length === 0) {
      showToast(
        pick(
          "Please select at least one file (folders cannot be batch renamed directly)",
          "请先勾选至少一个文件（目录无法直接批量重命名）"
        )
      );
      return;
    }
    onSendToBatchRename(selectedFileOnlyPaths);
  }, [selectedFileOnlyPaths, onSendToBatchRename, showToast, pick]);

  const handleBatchTrash = useCallback(() => {
    const targets = Array.from(selectedPaths);
    if (targets.length === 0) {
      return;
    }
    void handleTrashPaths(targets);
  }, [selectedPaths, handleTrashPaths]);

  const highlightTerms = useMemo(
    () => extractHighlightTerms(filters.query, filters.useRegex),
    [filters.query, filters.useRegex]
  );

  const renderSortIndicator = (field: FileSortBy) => {
    if (filters.sortBy !== field) {
      return null;
    }
    return filters.sortOrder === "asc" ? <ArrowUp size={13} /> : <ArrowDown size={13} />;
  };

  const allSelected = items.length > 0 && selectedPaths.size === items.length;
  const hasAnyCondition =
    filters.query.trim().length > 0 ||
    filters.category !== "all" ||
    filters.sizeFilter !== "any" ||
    filters.modifiedFilter !== "any";

  return (
    <div className="tool-page finder-page">
      <header className="page-header">
        <div>
          <h1>{pick("Fast File Finder", "极速文件查找")}</h1>
          <p className="page-desc">
            {pick(
              "Millisecond macOS Spotlight search with Rust direct-scan fallback, inline syntax, QuickLook preview, and Batch Rename integration.",
              "macOS Spotlight 毫秒级检索 + Rust 目录直扫兜底，支持内联语法、QuickLook 预览与批量重命名联动。"
            )}
          </p>
        </div>
        <div className="header-actions">
          {response && hasAnyCondition && (
            <span
              className={`finder-engine-badge ${
                response.engine === "spotlight" ? "spotlight" : "direct"
              }`}
              title={pick(`Search root: ${response.rootPath}`, `检索根目录：${response.rootPath}`)}
            >
              {response.engine === "spotlight" ? (
                <>
                  <Sparkles size={13} />
                  Spotlight · {response.elapsedMs}ms
                </>
              ) : (
                <>
                  <HardDrive size={13} />
                  {pick("Direct Scan", "目录直扫")} · {response.elapsedMs}ms
                </>
              )}
            </span>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={refreshSearch}
            disabled={!hasAnyCondition || isSearching}
            title={pick("Re-run current search", "重新执行当前查询")}
          >
            <RefreshCw size={15} className={isSearching ? "spin" : ""} />
            {pick("Refresh", "刷新")}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={resetFilters}
            title={pick("Clear keywords and filters", "清空关键词与筛选条件")}
          >
            <RotateCcw size={15} />
            {pick("Reset", "重置")}
          </button>
        </div>
      </header>

      {/* 搜索栏与筛选控制面板 */}
      <section className="card finder-controls">
        <div className="finder-search-box">
          <Search size={18} className="finder-search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            className="finder-search-input"
            value={filters.query}
            onChange={(event) => updateFilter("query", event.target.value)}
            placeholder={
              filters.useRegex
                ? pick(
                    "Enter regex to match file names, e.g. ^2026_.*\\.pdf$ ...",
                    "输入正则表达式匹配文件名，例如 ^2026_.*\\.pdf$ ..."
                  )
                : pick(
                    "Enter file name keywords, supports multi-term & syntax: 2026 invoice ext:pdf size:>1mb dm:7d -draft",
                    "输入文件名关键词，支持多词与语法：2026 发票 ext:pdf size:>1mb dm:7d -草稿"
                  )
            }
          />
          {isSearching && <Loader2 size={16} className="finder-loading-icon spin" />}
          {filters.query && (
            <button
              type="button"
              className="finder-clear-btn"
              onClick={() => updateFilter("query", "")}
              title={pick("Clear input", "清空输入")}
            >
              <X size={15} />
            </button>
          )}
          <span className="finder-kbd-hint">⌘K</span>
        </div>

        {/* 快捷内联语法芯片 */}
        {!filters.useRegex && (
          <div className="finder-syntax-row">
            <span className="finder-row-label">{pick("Quick Syntax", "快捷语法")}</span>
            <div className="finder-chip-group">
              {SYNTAX_SNIPPETS.map((snippet) => (
                <button
                  key={snippet.token}
                  type="button"
                  className="finder-syntax-chip"
                  title={pick(snippet.tipEn, snippet.tipZh)}
                  onClick={() => handleInsertSnippet(snippet.token)}
                >
                  <code>{snippet.label}</code>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 搜索范围与自定义目录 */}
        <div className="finder-filter-row">
          <span className="finder-row-label">{pick("Search Scope", "搜索范围")}</span>
          <div className="finder-chip-group">
            {SCOPE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`finder-pill ${filters.scope === opt.id ? "active" : ""}`}
                onClick={() => {
                  if (opt.id === "custom" && !filters.customDir) {
                    void handlePickCustomDir();
                  } else {
                    updateFilter("scope", opt.id);
                  }
                }}
              >
                {pick(opt.labelEn, opt.labelZh)}
              </button>
            ))}
            <button
              type="button"
              className="finder-pill subtle"
              onClick={() => void handlePickCustomDir()}
              title={
                filters.customDir ||
                (presets
                  ? pick(`Default home: ${presets.homeDir}`, `默认主目录：${presets.homeDir}`)
                  : pick("Choose custom folder", "选择自定义文件夹"))
              }
            >
              <FolderSearch size={13} />
              {filters.scope === "custom" && filters.customDir
                ? filters.customDir.split("/").filter(Boolean).slice(-2).join("/")
                : pick("Choose Folder...", "选择目录...")}
            </button>
          </div>
        </div>

        {/* 文件类型胶囊 + 大小 / 修改时间 / 高级开关 */}
        <div className="finder-filter-row finder-filter-row-wrap">
          <div className="finder-filter-cluster">
            <span className="finder-row-label">{pick("File Type", "文件类型")}</span>
            <div className="finder-chip-group">
              {CATEGORY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`finder-pill ${filters.category === opt.id ? "active" : ""}`}
                  onClick={() => updateFilter("category", opt.id)}
                >
                  {pick(opt.labelEn, opt.labelZh)}
                </button>
              ))}
            </div>
          </div>

          <div className="finder-filter-cluster finder-selects">
            <select
              aria-label={pick("File size filter", "文件大小筛选")}
              value={filters.sizeFilter}
              onChange={(event) =>
                updateFilter("sizeFilter", event.target.value as FileSizeFilter)
              }
            >
              <option value="any">{pick("Size: Any", "大小：不限")}</option>
              <option value="lt1mb">&lt; 1 MB</option>
              <option value="1to10mb">1 MB ~ 10 MB</option>
              <option value="10to100mb">10 MB ~ 100 MB</option>
              <option value="gt100mb">&gt; 100 MB</option>
            </select>

            <select
              aria-label={pick("Modified time filter", "修改时间筛选")}
              value={filters.modifiedFilter}
              onChange={(event) =>
                updateFilter("modifiedFilter", event.target.value as FileModifiedFilter)
              }
            >
              <option value="any">{pick("Modified: Any", "修改时间：不限")}</option>
              <option value="today">{pick("Last 24 hours", "24 小时内")}</option>
              <option value="7d">{pick("Last 7 days", "近 7 天")}</option>
              <option value="30d">{pick("Last 30 days", "近 30 天")}</option>
              <option value="365d">{pick("Last 1 year", "近 1 年")}</option>
            </select>

            <label className="finder-toggle">
              <input
                type="checkbox"
                checked={filters.useRegex}
                onChange={(event) => updateFilter("useRegex", event.target.checked)}
              />
              <span>{pick("Regex", "正则")}</span>
            </label>

            <label
              className="finder-toggle"
              title={pick(
                "Include hidden files starting with . and directories like node_modules, Library/Caches",
                "开启后将包含以 . 开头的隐藏文件以及 node_modules、Library/Caches 等目录"
              )}
            >
              <input
                type="checkbox"
                checked={filters.includeHidden}
                onChange={(event) => updateFilter("includeHidden", event.target.checked)}
              />
              <span>{pick("Include Hidden/Dev", "含隐藏/开发目录")}</span>
            </label>
          </div>
        </div>
      </section>

      {/* 错误或引擎切换提示 */}
      {errorMessage && <div className="alert alert-error">{errorMessage}</div>}
      {response?.notice && !errorMessage && (
        <div className="finder-notice">{response.notice}</div>
      )}

      {/* 批量操作条（多选时高亮出现） */}
      {selectedPaths.size > 0 && (
        <div className="finder-batch-bar">
          <span>
            {locale === "zh-CN" ? (
              <>
                已勾选 <strong>{selectedPaths.size}</strong> 项
                {selectedFileOnlyPaths.length !== selectedPaths.size
                  ? `（其中 ${selectedFileOnlyPaths.length} 个文件）`
                  : ""}
              </>
            ) : (
              <>
                Selected <strong>{selectedPaths.size}</strong> item(s)
                {selectedFileOnlyPaths.length !== selectedPaths.size
                  ? ` (${selectedFileOnlyPaths.length} file(s))`
                  : ""}
              </>
            )}
          </span>
          <div className="finder-batch-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleBatchSendToRename}
              disabled={selectedFileOnlyPaths.length === 0}
            >
              <FolderInput size={14} />
              {pick("Send to Batch Rename", "发送到批量重命名")}
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={handleBatchTrash}
            >
              <Trash2 size={14} />
              {pick("Move to Trash", "移至废纸篓")}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={clearSelection}
            >
              {pick("Clear Selection", "取消选择")}
            </button>
          </div>
        </div>
      )}

      {/* 结果列表主卡片 */}
      <section className="card finder-results-card">
        <div className="finder-table-header">
          <div className="finder-col-check">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleSelectAll}
              disabled={items.length === 0}
              aria-label={pick("Select all current results", "全选当前结果")}
            />
          </div>
          <button
            type="button"
            className="finder-col-name finder-sort-btn"
            onClick={() => toggleSort("name")}
          >
            <span>{pick("Name & Path", "名称与路径")}</span>
            {renderSortIndicator("name")}
          </button>
          <button
            type="button"
            className="finder-col-size finder-sort-btn"
            onClick={() => toggleSort("size")}
          >
            <span>{pick("Size", "大小")}</span>
            {renderSortIndicator("size")}
          </button>
          <button
            type="button"
            className="finder-col-time finder-sort-btn"
            onClick={() => toggleSort("modified")}
          >
            <span>{pick("Modified", "修改时间")}</span>
            {renderSortIndicator("modified")}
          </button>
          <div className="finder-col-actions finder-actions-label">
            <button
              type="button"
              className="finder-sort-btn"
              onClick={() => toggleSort("relevance")}
              title={pick("Sort by relevance", "按相关度排序")}
            >
              <span>{pick("Relevance", "相关度")}</span>
              {renderSortIndicator("relevance")}
            </button>
          </div>
        </div>

        {!hasAnyCondition ? (
          <div className="finder-empty-state">
            <Search size={34} className="finder-empty-icon" />
            <div className="finder-empty-title">
              {pick("Type keywords for instant search", "输入关键词开始秒搜")}
            </div>
            <p className="finder-empty-desc">
              {locale === "zh-CN" ? (
                <>
                  默认在用户主目录（~）使用 macOS Spotlight 毫秒级查找，并自动过滤缓存与{" "}
                  <code>node_modules</code> 噪声。也可以直接点选上方文件类型或修改时间浏览最近文件。
                </>
              ) : (
                <>
                  Searches your home directory (~) in milliseconds via macOS Spotlight while
                  filtering out cache and <code>node_modules</code> noise. You can also pick a file
                  type or modified time above to browse recent files.
                </>
              )}
            </p>
          </div>
        ) : items.length === 0 && !isSearching ? (
          <div className="finder-empty-state">
            <FolderSearch size={34} className="finder-empty-icon" />
            <div className="finder-empty-title">
              {pick("No matching files found", "未找到匹配的文件")}
            </div>
            <p className="finder-empty-desc">
              {pick(
                'Try switching search scope (e.g. "Entire Disk"), relaxing filters, or enabling "Include Hidden/Dev" for direct scan.',
                "可以尝试切换搜索范围（如「全盘」）、放宽筛选条件，或勾选「含隐藏/开发目录」进行直扫。"
              )}
            </p>
          </div>
        ) : (
          <VirtualResultList
            items={items}
            highlightTerms={highlightTerms}
            activeIndex={activeIndex}
            selectedPaths={selectedPaths}
            onSelectIndex={setActiveIndex}
            onToggleSelectPath={toggleSelectPath}
            onOpen={handleOpenItem}
            onReveal={handleRevealItem}
            onQuickLook={handleQuickLookItem}
            onCopyPath={(item) => void handleCopyText(item.path, pick("full path", "完整路径"))}
            onTrash={(item) => void handleTrashPaths([item.path])}
          />
        )}

        <footer className="finder-footer-bar">
          <div className="finder-stats">
            {hasAnyCondition && response ? (
              locale === "zh-CN" ? (
                <>
                  显示 <strong>{items.length}</strong> 项
                  {response.truncated ? "（已达单次展示上限，建议补充关键词缩小范围）" : ""}
                </>
              ) : (
                <>
                  Showing <strong>{items.length}</strong> item(s)
                  {response.truncated
                    ? " (display limit reached, add keywords to narrow down)"
                    : ""}
                </>
              )
            ) : (
              <span>{pick("Ready", "就绪")}</span>
            )}
          </div>
          <div className="finder-shortcuts">
            <span>{pick("↑↓ Navigate", "↑↓ 选行")}</span>
            <span>{pick("Enter Open", "Enter 打开")}</span>
            <span>{pick("⌘Enter Reveal in Finder", "⌘Enter Finder 定位")}</span>
            <span>{pick("Space Preview", "Space 预览")}</span>
            <span>{pick("⌘C Copy Path", "⌘C 复制路径")}</span>
          </div>
        </footer>
      </section>

      {toastMessage && <div className="finder-toast">{toastMessage}</div>}
    </div>
  );
}
