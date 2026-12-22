import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Archive,
  CheckSquare,
  ChevronDown,
  Copy,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  HardDriveDownload,
  History,
  LayoutGrid,
  List,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Square,
  Terminal,
  Trash2,
  Upload,
  X
} from "lucide-react";
import { useI18n, type Locale } from "../../i18n";
import type {
  BookmarkCategory,
  BookmarkSortBy,
  BookmarkViewMode,
  FolderBookmark
} from "../../types";
import {
  BackupHistoryModal,
  formatBytes,
  formatDuration
} from "./BackupHistoryModal";
import {
  CATEGORY_COLOR_PRESETS,
  type CategoryFilterId,
  useFolderBookmarks
} from "./useFolderBookmarks";

interface FolderBookmarksToolProps {
  isActive: boolean;
}

interface BookmarkEditorState {
  mode: "create" | "edit";
  id?: string;
  path: string;
  name: string;
  categoryId: string | null;
  note: string;
  pinned: boolean;
  iconColor: string | null;
  backupDir: string;
}

interface CategoryEditorState {
  mode: "create" | "edit";
  id?: string;
  name: string;
  color: string;
}

interface ActiveDropdownMenu {
  type: "terminal" | "backup";
  bookmark: FolderBookmark;
  anchorRect: {
    top: number;
    bottom: number;
    right: number;
  };
}

function formatRelativeTime(
  iso: string | null | undefined,
  emptyLabel: string,
  locale: Locale
): string {
  if (!iso) return emptyLabel;
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return emptyLabel;

  const diffSec = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSec < 60) return locale === "zh-CN" ? "刚刚" : "Just now";
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return locale === "zh-CN" ? `${mins} 分钟前` : `${mins}m ago`;
  }
  if (diffSec < 86400) {
    const hours = Math.floor(diffSec / 3600);
    return locale === "zh-CN" ? `${hours} 小时前` : `${hours}h ago`;
  }
  if (diffSec < 86400 * 30) {
    const days = Math.floor(diffSec / 86400);
    return locale === "zh-CN" ? `${days} 天前` : `${days}d ago`;
  }
  return new Date(timestamp).toLocaleDateString(locale === "zh-CN" ? "zh-CN" : "en-US");
}

/**
 * 文件夹收藏工具主页面：
 * 支持单层分类、置顶、多渠道添加（选择框/手动粘贴/Finder 拖入）、点击快速打开、
 * 本机终端自动探测与切换打开、单条/批量一键备份（带实时进度、取消与历史记录）、
 * 路径失效检测与重新定位、以及 JSON 导入导出。
 */
export function FolderBookmarksTool({ isActive }: FolderBookmarksToolProps) {
  const { pick, locale } = useI18n();
  const {
    store,
    loading,
    terminals,
    validityMap,
    checkingPaths,
    notice,
    counts,
    selectedIds,
    backupProgress,
    isBackingUp,
    setDefaultTerminal,
    upsertCategory,
    deleteCategory,
    addFolderPaths,
    pickAndAddFolders,
    upsertBookmark,
    deleteBookmark,
    togglePinBookmark,
    relocateBookmark,
    openBookmarkFolder,
    openBookmarkInTerminal,
    copyBookmarkPath,
    handleExport,
    handleImport,
    refreshPathValidity,
    filterAndSortBookmarks,
    toggleSelectBookmark,
    toggleSelectAll,
    clearSelection,
    pickDefaultBackupDir,
    toggleSkipCacheDirs,
    setBookmarkBackupDir,
    backupSingleBookmark,
    backupSelectedBookmarks,
    cancelCurrentBackup,
    dismissBackupProgress,
    openBackupTarget,
    clearBackupHistory
  } = useFolderBookmarks();

  const [activeCategory, setActiveCategory] = useState<CategoryFilterId>("all");
  const [searchKeyword, setSearchKeyword] = useState<string>("");
  const [sortBy, setSortBy] = useState<BookmarkSortBy>("lastOpened");
  const [viewMode, setViewMode] = useState<BookmarkViewMode>("list");
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [activeMenu, setActiveMenu] = useState<ActiveDropdownMenu | null>(null);
  const [bookmarkEditor, setBookmarkEditor] = useState<BookmarkEditorState | null>(null);
  const [categoryEditor, setCategoryEditor] = useState<CategoryEditorState | null>(null);
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);

  // 当前视图下的默认新增目标分类（在「全部」「置顶」「未分类」下为 null）
  const activeTargetCategoryId = useMemo(() => {
    if (
      activeCategory === "all" ||
      activeCategory === "pinned" ||
      activeCategory === "uncategorized"
    ) {
      return null;
    }
    return activeCategory;
  }, [activeCategory]);

  // 分类映射表，便于快速获取分类名称与颜色
  const categoryMap = useMemo(() => {
    const map = new Map<string, BookmarkCategory>();
    for (const cat of store.categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [store.categories]);

  // 当前可见的收藏列表
  const visibleBookmarks = useMemo(
    () => filterAndSortBookmarks(activeCategory, searchKeyword, sortBy),
    [activeCategory, filterAndSortBookmarks, searchKeyword, sortBy]
  );

  const visibleIds = useMemo(() => visibleBookmarks.map((item) => item.id), [visibleBookmarks]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const selectedCount = selectedIds.size;
  const backupHistory = store.backupHistory ?? [];

  // 点击空白处、滚动列表或调整窗口大小时关闭浮层下拉菜单
  useEffect(() => {
    if (!activeMenu) return;
    const handleClose = () => setActiveMenu(null);
    window.addEventListener("click", handleClose);
    window.addEventListener("resize", handleClose);
    window.addEventListener("scroll", handleClose, true);
    return () => {
      window.removeEventListener("click", handleClose);
      window.removeEventListener("resize", handleClose);
      window.removeEventListener("scroll", handleClose, true);
    };
  }, [activeMenu]);

  const handleToggleCardMenu = useCallback(
    (
      event: React.MouseEvent<HTMLButtonElement>,
      type: "terminal" | "backup",
      bookmark: FolderBookmark
    ) => {
      event.stopPropagation();
      const splitEl = event.currentTarget.closest(".fb-terminal-split") ?? event.currentTarget;
      const rect = splitEl.getBoundingClientRect();
      setActiveMenu((prev) => {
        if (prev && prev.type === type && prev.bookmark.id === bookmark.id) {
          return null;
        }
        return {
          type,
          bookmark,
          anchorRect: {
            top: rect.top,
            bottom: rect.bottom,
            right: rect.right
          }
        };
      });
    },
    []
  );

  // 监听 Tauri 原生拖拽文件夹事件（仅在当前工具页激活时生效）
  useEffect(() => {
    if (!isActive) {
      setIsDragOver(false);
      return;
    }

    let unlisten: (() => void) | null = null;
    let disposed = false;

    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setIsDragOver(true);
        } else if (event.payload.type === "leave") {
          setIsDragOver(false);
        } else if (event.payload.type === "drop") {
          setIsDragOver(false);
          const droppedPaths = event.payload.paths;
          if (droppedPaths && droppedPaths.length > 0) {
            await addFolderPaths(droppedPaths, activeTargetCategoryId);
          }
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // 非 Tauri 浏览器预览环境下静默跳过
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [activeTargetCategoryId, addFolderPaths, isActive]);

  const handleOpenCreateBookmark = useCallback(() => {
    setBookmarkEditor({
      mode: "create",
      path: "",
      name: "",
      categoryId: activeTargetCategoryId,
      note: "",
      pinned: false,
      iconColor: null,
      backupDir: ""
    });
  }, [activeTargetCategoryId]);

  const handleOpenEditBookmark = useCallback((bookmark: FolderBookmark) => {
    setBookmarkEditor({
      mode: "edit",
      id: bookmark.id,
      path: bookmark.path,
      name: bookmark.name,
      categoryId: bookmark.categoryId,
      note: bookmark.note,
      pinned: bookmark.pinned,
      iconColor: bookmark.iconColor ?? null,
      backupDir: bookmark.backupDir ?? ""
    });
  }, []);

  const handlePickEditorPath = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select Folder", "选择文件夹")
    });
    if (!selected || Array.isArray(selected)) return;
    setBookmarkEditor((prev) => {
      if (!prev) return prev;
      const parts = selected.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
      const fallbackName = parts[parts.length - 1] ?? "";
      return {
        ...prev,
        path: selected,
        name: prev.name.trim() ? prev.name : fallbackName
      };
    });
  }, [pick]);

  const handlePickEditorBackupDir = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select dedicated backup directory for this folder", "选择此文件夹的专属备份目录")
    });
    if (!selected || Array.isArray(selected)) return;
    setBookmarkEditor((prev) => (prev ? { ...prev, backupDir: selected } : prev));
  }, [pick]);

  const handleSubmitBookmarkEditor = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!bookmarkEditor) return;
      const ok = await upsertBookmark({
        id: bookmarkEditor.id,
        path: bookmarkEditor.path,
        name: bookmarkEditor.name,
        categoryId: bookmarkEditor.categoryId,
        note: bookmarkEditor.note,
        pinned: bookmarkEditor.pinned,
        iconColor: bookmarkEditor.iconColor,
        backupDir: bookmarkEditor.backupDir.trim() || null
      });
      if (ok) {
        setBookmarkEditor(null);
      }
    },
    [bookmarkEditor, upsertBookmark]
  );

  const handleOpenCreateCategory = useCallback(() => {
    const nextColor =
      CATEGORY_COLOR_PRESETS[store.categories.length % CATEGORY_COLOR_PRESETS.length];
    setCategoryEditor({
      mode: "create",
      name: "",
      color: nextColor
    });
  }, [store.categories.length]);

  const handleOpenEditCategory = useCallback((category: BookmarkCategory) => {
    setCategoryEditor({
      mode: "edit",
      id: category.id,
      name: category.name,
      color: category.color
    });
  }, []);

  const handleSubmitCategoryEditor = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!categoryEditor) return;
      const saved = await upsertCategory({
        id: categoryEditor.id,
        name: categoryEditor.name,
        color: categoryEditor.color
      });
      if (saved) {
        setCategoryEditor(null);
      }
    },
    [categoryEditor, upsertCategory]
  );

  const handleDeleteCategory = useCallback(
    async (category: BookmarkCategory) => {
      await deleteCategory(category.id);
      if (activeCategory === category.id) {
        setActiveCategory("all");
      }
    },
    [activeCategory, deleteCategory]
  );

  const defaultTerminalName = useMemo(() => {
    const target = terminals.find((item) => item.id === store.defaultTerminal) ?? terminals[0];
    return target?.name ?? pick("Default Terminal", "默认终端");
  }, [pick, store.defaultTerminal, terminals]);

  const currentViewTitle = useMemo(() => {
    if (activeCategory === "all") return pick("All Bookmarks", "全部收藏");
    if (activeCategory === "pinned") return pick("Pinned", "已置顶");
    if (activeCategory === "uncategorized") return pick("Uncategorized", "未分类");
    return categoryMap.get(activeCategory)?.name ?? pick("All Bookmarks", "全部收藏");
  }, [activeCategory, categoryMap, pick]);

  const progressPercent = useMemo(() => {
    if (!backupProgress) return 0;
    if (backupProgress.status === "succeeded") return 100;
    if (backupProgress.totalBytes > 0) {
      return Math.min(
        100,
        Math.round((backupProgress.copiedBytes / backupProgress.totalBytes) * 100)
      );
    }
    if (backupProgress.totalFiles > 0) {
      return Math.min(
        100,
        Math.round((backupProgress.copiedFiles / backupProgress.totalFiles) * 100)
      );
    }
    return 0;
  }, [backupProgress]);

  return (
    <div className={`tool-page folder-bookmarks-page ${isDragOver ? "is-drag-over" : ""}`}>
      {isDragOver && (
        <div className="fb-drop-overlay" aria-live="polite">
          <div className="fb-drop-overlay-card">
            <FolderPlus size={36} />
            <div className="fb-drop-overlay-title">
              {pick("Release to add folders to bookmarks", "松开鼠标，将文件夹加入收藏")}
            </div>
            <div className="fb-drop-overlay-desc">
              {pick(
                `Will be added to "${activeTargetCategoryId ? currentViewTitle : "Uncategorized"}" with duplicates filtered`,
                `将自动添加到「${activeTargetCategoryId ? currentViewTitle : "未分类"}」并过滤重复项`
              )}
            </div>
          </div>
        </div>
      )}

      <header className="fb-header">
        <div className="fb-header-left">
          <h1 className="fb-title">{pick("Folder Bookmarks", "文件夹收藏")}</h1>
          <span className="fb-title-meta">
            {pick(
              "Drag & drop folders · Quick open · Open in terminal · One-click snapshot backup",
              "支持拖入目录 · 点击打开 · 终端启动 · 一键快照备份"
            )}
          </span>
        </div>

        <div className="fb-header-actions">
          <button
            type="button"
            className="btn btn-primary fb-btn-sm"
            onClick={() => pickAndAddFolders(activeTargetCategoryId)}
          >
            <FolderPlus size={14} />
            <span>{pick("Add Folders", "选择文件夹")}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary fb-btn-sm"
            onClick={handleOpenCreateBookmark}
          >
            <Plus size={14} />
            <span>{pick("Add Manually", "手动添加")}</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost fb-btn-sm"
            onClick={() => setShowHistoryModal(true)}
            title={pick("View folder backup history", "查看历次文件夹备份记录")}
          >
            <History size={14} />
            <span>{pick("Backup History", "备份历史")}</span>
            {backupHistory.length > 0 && (
              <span className="fb-mini-badge">{backupHistory.length}</span>
            )}
          </button>
          <div className="fb-header-icon-group">
            <button
              type="button"
              className="fb-icon-btn"
              onClick={() => void refreshPathValidity()}
              disabled={checkingPaths}
              title={pick("Re-check whether all bookmarked paths exist", "重新检测所有收藏路径是否存在")}
              aria-label={pick("Validate paths", "检测路径")}
            >
              <RefreshCw size={14} className={checkingPaths ? "fb-spin" : ""} />
            </button>
            <button
              type="button"
              className="fb-icon-btn"
              onClick={() => void handleImport()}
              title={pick("Merge & import bookmarks from JSON backup", "从 JSON 备份合并导入收藏配置")}
              aria-label={pick("Import config", "导入配置")}
            >
              <Upload size={14} />
            </button>
            <button
              type="button"
              className="fb-icon-btn"
              onClick={() => void handleExport()}
              title={pick("Export all bookmarks and categories to JSON", "导出全部收藏与分类为 JSON")}
              aria-label={pick("Export config", "导出配置")}
            >
              <Download size={14} />
            </button>
          </div>
        </div>
      </header>

      {/* 一体化紧凑控制条：搜索/排序/终端/视图 + 统一备份位置 */}
      <section className="fb-control-card">
        <div className="fb-toolbar-row">
          <div className="fb-search-box">
            <Search size={14} className="fb-search-icon" />
            <input
              type="text"
              value={searchKeyword}
              onChange={(event) => setSearchKeyword(event.target.value)}
              placeholder={pick("Search alias, path, or note...", "搜索别名、路径或备注...")}
              aria-label={pick("Search bookmarked folders", "搜索收藏文件夹")}
            />
            {searchKeyword && (
              <button
                type="button"
                className="fb-search-clear"
                onClick={() => setSearchKeyword("")}
                aria-label={pick("Clear search", "清空搜索")}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="fb-toolbar-controls">
            <label className="fb-control-group">
              <span className="fb-control-label">{pick("Sort", "排序")}</span>
              <select
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value as BookmarkSortBy)}
              >
                <option value="lastOpened">{pick("Last Opened", "最近打开")}</option>
                <option value="name">{pick("Name", "名称排序")}</option>
                <option value="createdAt">{pick("Date Added", "添加时间")}</option>
              </select>
            </label>

            <label className="fb-control-group">
              <Terminal size={13} className="fb-control-icon" />
              <span className="fb-control-label">{pick("Terminal", "默认终端")}</span>
              <select
                value={store.defaultTerminal ?? terminals[0]?.id ?? ""}
                onChange={(event) => void setDefaultTerminal(event.target.value)}
                disabled={terminals.length === 0}
              >
                {terminals.length === 0 ? (
                  <option value="">{pick("System Terminal", "系统终端")}</option>
                ) : (
                  terminals.map((term) => (
                    <option key={term.id} value={term.id}>
                      {term.name}
                    </option>
                  ))
                )}
              </select>
            </label>

            <div className="fb-view-toggle" role="group" aria-label={pick("Switch view", "视图切换")}>
              <button
                type="button"
                className={`fb-view-btn ${viewMode === "list" ? "active" : ""}`}
                onClick={() => setViewMode("list")}
                title={pick("List View", "列表视图")}
              >
                <List size={14} />
              </button>
              <button
                type="button"
                className={`fb-view-btn ${viewMode === "grid" ? "active" : ""}`}
                onClick={() => setViewMode("grid")}
                title={pick("Grid View", "网格视图")}
              >
                <LayoutGrid size={14} />
              </button>
            </div>
          </div>
        </div>

        <div className="fb-backup-subbar">
          <div className="fb-backup-dir-info">
            <HardDriveDownload size={14} className="fb-backup-dir-icon" />
            <span className="fb-backup-dir-label">
              {pick("Default Backup Dir:", "统一备份位置：")}
            </span>
            <span
              className={`fb-backup-dir-path ${store.defaultBackupDir ? "" : "unset"}`}
              title={
                store.defaultBackupDir ??
                pick("Global backup directory not configured yet", "尚未配置全局统一备份目录")
              }
            >
              {store.defaultBackupDir ||
                pick(
                  "Not set (destination for batch or default single backup)",
                  "未设置（批量或默认单项备份目标）"
                )}
            </span>
            <button
              type="button"
              className="fb-action-btn fb-action-btn-xs"
              onClick={() => void pickDefaultBackupDir()}
            >
              {store.defaultBackupDir ? pick("Change", "更换") : pick("Select", "选择")}
            </button>
            {store.defaultBackupDir && (
              <button
                type="button"
                className="fb-icon-btn fb-icon-btn-xs"
                onClick={() => void openBackupTarget(store.defaultBackupDir as string)}
                title={pick("Open default backup directory", "打开统一备份目录")}
                aria-label={pick("Open default backup directory", "打开统一备份目录")}
              >
                <FolderOpen size={13} />
              </button>
            )}
          </div>

          <label
            className="fb-skip-cache-toggle"
            title={pick(
              "Automatically skip common dependency and cache directories such as node_modules, .git, target, dist, .venv, .DS_Store during backup",
              "勾选后备份时自动忽略 node_modules、.git、target、dist、.venv、.DS_Store 等常见依赖与缓存目录"
            )}
          >
            <input
              type="checkbox"
              checked={Boolean(store.skipCacheDirs)}
              onChange={(event) => void toggleSkipCacheDirs(event.target.checked)}
            />
            <span>{pick("Skip cache/dependency dirs", "跳过常见缓存/依赖目录")}</span>
          </label>
        </div>
      </section>

      {/* 实时备份进度与完成反馈面板 */}
      {backupProgress && (
        <section className={`fb-progress-panel status-${backupProgress.status}`}>
          <div className="fb-progress-top">
            <div className="fb-progress-title">
              <Archive size={15} />
              {backupProgress.status === "scanning" && (
                <span>
                  {pick(
                    `Scanning folders to back up (${backupProgress.totalFolders} total)...`,
                    `正在扫描待备份文件夹（共 ${backupProgress.totalFolders} 个）...`
                  )}
                </span>
              )}
              {backupProgress.status === "running" && (
                <span>
                  {pick(
                    `Backing up (${backupProgress.currentFolderIndex}/${backupProgress.totalFolders}): `,
                    `正在备份（${backupProgress.currentFolderIndex}/${backupProgress.totalFolders}）：`
                  )}
                  <strong>{backupProgress.currentFolderName}</strong>
                </span>
              )}
              {backupProgress.status === "succeeded" && (
                <span>
                  {pick(
                    `Backup completed: ${backupProgress.record?.succeededFolders ?? backupProgress.totalFolders} folder(s), ${backupProgress.copiedFiles} file(s) (${formatBytes(backupProgress.copiedBytes)})${
                      backupProgress.record
                        ? ` in ${formatDuration(backupProgress.record.durationMs, locale)}`
                        : ""
                    }`,
                    `备份完成：共 ${backupProgress.record?.succeededFolders ?? backupProgress.totalFolders} 个文件夹，${backupProgress.copiedFiles} 个文件（${formatBytes(backupProgress.copiedBytes)}）${
                      backupProgress.record
                        ? `，耗时 ${formatDuration(backupProgress.record.durationMs, locale)}`
                        : ""
                    }`
                  )}
                </span>
              )}
              {backupProgress.status === "partial" && (
                <span>
                  {pick(
                    `Partial backup completed: ${backupProgress.record?.succeededFolders}/${backupProgress.totalFolders} folder(s) succeeded`,
                    `部分备份完成：成功 ${backupProgress.record?.succeededFolders}/${backupProgress.totalFolders} 个文件夹`
                  )}
                </span>
              )}
              {backupProgress.status === "cancelled" && (
                <span>{pick("Backup task cancelled", "备份任务已取消")}</span>
              )}
              {backupProgress.status === "failed" && (
                <span>
                  {pick(
                    `Backup failed: ${backupProgress.error || "Open Backup History for details"}`,
                    `备份失败：${backupProgress.error || "请打开备份历史查看错误详情"}`
                  )}
                </span>
              )}
            </div>

            <div className="fb-progress-actions">
              {isBackingUp ? (
                <button
                  type="button"
                  className="btn btn-ghost fb-btn-sm fb-btn-danger-text"
                  onClick={() => void cancelCurrentBackup()}
                >
                  {pick("Cancel Backup", "取消备份")}
                </button>
              ) : (
                <>
                  {backupProgress.record?.targetDir && (
                    <button
                      type="button"
                      className="fb-action-btn"
                      onClick={() => {
                        const firstSuccess = backupProgress.record?.items.find(
                          (item) => item.status === "succeeded" && item.outputPath
                        );
                        const openTarget =
                          backupProgress.record?.mode === "single" && firstSuccess?.outputPath
                            ? firstSuccess.outputPath
                            : backupProgress.record?.targetDir;
                        if (openTarget) {
                          void openBackupTarget(openTarget);
                        }
                      }}
                    >
                      <FolderOpen size={13} />
                      <span>{pick("Open Backup Dir", "打开备份目录")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="fb-icon-btn"
                    onClick={dismissBackupProgress}
                    aria-label={pick("Dismiss progress bar", "关闭进度条")}
                  >
                    <X size={14} />
                  </button>
                </>
              )}
            </div>
          </div>

          {isBackingUp && (
            <>
              <div className="fb-progress-track">
                <div
                  className="fb-progress-fill"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="fb-progress-meta">
                <span className="fb-progress-file" title={backupProgress.currentFile}>
                  {backupProgress.currentFile || pick("Preparing...", "准备中...")}
                </span>
                <span className="fb-progress-stat">
                  {pick(
                    `${backupProgress.copiedFiles}/${backupProgress.totalFiles} files`,
                    `${backupProgress.copiedFiles}/${backupProgress.totalFiles} 文件`
                  )}{" "}
                  · {formatBytes(backupProgress.copiedBytes)} /{" "}
                  {formatBytes(backupProgress.totalBytes)} ({progressPercent}%)
                </span>
              </div>
            </>
          )}
        </section>
      )}

      {notice && (
        <div className={`fb-notice fb-notice-${notice.type}`} role="status">
          <span>{notice.message}</span>
        </div>
      )}

      {/* 主体双栏：左侧分类导航 + 右侧收藏列表/卡片 */}
      <div className="fb-workspace">
        <aside className="fb-category-panel">
          <div className="fb-category-section">
            <button
              type="button"
              className={`fb-cat-item ${activeCategory === "all" ? "active" : ""}`}
              onClick={() => setActiveCategory("all")}
            >
              <Folder size={15} />
              <span className="fb-cat-name">{pick("All Bookmarks", "全部收藏")}</span>
              <span className="fb-cat-count">{counts.all}</span>
            </button>
            <button
              type="button"
              className={`fb-cat-item ${activeCategory === "pinned" ? "active" : ""}`}
              onClick={() => setActiveCategory("pinned")}
            >
              <Pin size={15} />
              <span className="fb-cat-name">{pick("Pinned", "已置顶")}</span>
              <span className="fb-cat-count">{counts.pinned}</span>
            </button>
            <button
              type="button"
              className={`fb-cat-item ${activeCategory === "uncategorized" ? "active" : ""}`}
              onClick={() => setActiveCategory("uncategorized")}
            >
              <FolderOpen size={15} />
              <span className="fb-cat-name">{pick("Uncategorized", "未分类")}</span>
              <span className="fb-cat-count">{counts.uncategorized}</span>
            </button>
          </div>

          <div className="fb-category-divider">
            <span>{pick("Categories", "自定义分类")}</span>
            <button
              type="button"
              className="fb-cat-add-btn"
              onClick={handleOpenCreateCategory}
              title={pick("New Category", "新建分类")}
            >
              <Plus size={14} />
              <span>{pick("New", "新建")}</span>
            </button>
          </div>

          <div className="fb-category-list">
            {store.categories.length === 0 ? (
              <div className="fb-cat-empty">
                {pick(
                  'No categories yet. Click "New" above to group folders by project or workflow.',
                  "暂无分类，点击上方「新建」按项目或场景归类"
                )}
              </div>
            ) : (
              store.categories.map((cat) => (
                <div
                  key={cat.id}
                  className={`fb-cat-row ${activeCategory === cat.id ? "active" : ""}`}
                >
                  <button
                    type="button"
                    className="fb-cat-row-main"
                    onClick={() => setActiveCategory(cat.id)}
                  >
                    <span className="fb-cat-dot" style={{ backgroundColor: cat.color }} />
                    <span className="fb-cat-name" title={cat.name}>
                      {cat.name}
                    </span>
                    <span className="fb-cat-count">{counts.byCategory[cat.id] ?? 0}</span>
                  </button>
                  <div className="fb-cat-row-actions">
                    <button
                      type="button"
                      className="fb-icon-btn"
                      onClick={() => handleOpenEditCategory(cat)}
                      title={pick("Edit Category", "编辑分类")}
                      aria-label={pick(`Edit category ${cat.name}`, `编辑分类 ${cat.name}`)}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="fb-icon-btn danger"
                      onClick={() => void handleDeleteCategory(cat)}
                      title={pick("Delete Category", "删除分类")}
                      aria-label={pick(`Delete category ${cat.name}`, `删除分类 ${cat.name}`)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {counts.invalid > 0 && (
            <div className="fb-invalid-summary">
              <AlertTriangle size={14} />
              <span>
                {pick(
                  `${counts.invalid} invalid folder(s) detected`,
                  `检测到 ${counts.invalid} 个失效目录`
                )}
              </span>
            </div>
          )}
        </aside>

        <section className="fb-content-panel">
          <div className="fb-content-bar">
            <div className="fb-content-title">
              {visibleBookmarks.length > 0 && (
                <button
                  type="button"
                  className="fb-select-all-btn"
                  onClick={() => toggleSelectAll(visibleIds)}
                  title={
                    allVisibleSelected
                      ? pick("Deselect all in current view", "取消全选当前视图")
                      : pick("Select all in current view for batch backup", "全选当前视图以便批量备份")
                  }
                >
                  {allVisibleSelected ? (
                    <CheckSquare size={16} className="fb-check-active" />
                  ) : (
                    <Square size={16} />
                  )}
                </button>
              )}
              <span>{currentViewTitle}</span>
              <span className="fb-content-badge">
                {pick(`${visibleBookmarks.length} items`, `${visibleBookmarks.length} 项`)}
              </span>
            </div>

            {selectedCount > 0 ? (
              <div className="fb-batch-bar">
                <span className="fb-batch-count">
                  {pick(`${selectedCount} selected`, `已选 ${selectedCount} 项`)}
                </span>
                <button
                  type="button"
                  className="btn btn-primary fb-btn-sm"
                  disabled={isBackingUp}
                  onClick={() => void backupSelectedBookmarks(Array.from(selectedIds), false)}
                  title={
                    store.defaultBackupDir
                      ? pick(
                          `Back up all to: ${store.defaultBackupDir}`,
                          `统一备份到：${store.defaultBackupDir}`
                        )
                      : pick(
                          "Select default backup directory and start batch backup",
                          "选择统一备份位置并开始批量备份"
                        )
                  }
                >
                  <Archive size={14} />
                  <span>{pick("Backup Selected", "一键备份已选")}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary fb-btn-sm"
                  disabled={isBackingUp}
                  onClick={() => void backupSelectedBookmarks(Array.from(selectedIds), true)}
                >
                  <span>{pick("Backup to...", "换位置备份")}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost fb-btn-sm"
                  onClick={clearSelection}
                >
                  {pick("Clear Selection", "取消选择")}
                </button>
              </div>
            ) : (
              <div className="fb-content-hint">
                {pick(
                  "Click a card to open quickly; check multiple items for batch backup",
                  "点击卡片主体快速打开，勾选多项可统一一键备份"
                )}
              </div>
            )}
          </div>

          {loading ? (
            <div className="fb-empty-state">
              {pick("Loading bookmarks...", "正在加载收藏列表...")}
            </div>
          ) : visibleBookmarks.length === 0 ? (
            <div className="fb-empty-state">
              <FolderOpen size={38} className="fb-empty-icon" />
              <div className="fb-empty-title">
                {searchKeyword.trim()
                  ? pick("No matching bookmarked folders", "未找到匹配的收藏文件夹")
                  : store.bookmarks.length === 0
                    ? pick("No bookmarked folders yet", "还没有收藏任何常用文件夹")
                    : pick("No folders in this category", "当前分类下暂无收藏文件夹")}
              </div>
              <div className="fb-empty-desc">
                {searchKeyword.trim()
                  ? pick(
                      'Try clearing your search or switching to "All Bookmarks"',
                      "可以尝试清空搜索词或切换到「全部收藏」查看"
                    )
                  : pick(
                      'Click "Add Folders" or drag folders directly from Finder into this window',
                      "点击「选择文件夹」或直接从 Finder 拖拽文件夹到此窗口即可快速收藏"
                    )}
              </div>
              {!searchKeyword.trim() && (
                <div className="fb-empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => pickAndAddFolders(activeTargetCategoryId)}
                  >
                    <FolderPlus size={15} />
                    <span>{pick("Add Folders", "选择文件夹")}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleOpenCreateBookmark}
                  >
                    <Plus size={15} />
                    <span>{pick("Paste Path Manually", "手动粘贴路径")}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className={viewMode === "grid" ? "fb-bookmark-grid" : "fb-bookmark-list"}>
              {visibleBookmarks.map((bookmark) => {
                const category = bookmark.categoryId
                  ? categoryMap.get(bookmark.categoryId) ?? null
                  : null;
                const isInvalid = validityMap[bookmark.path] === false;
                const isSelected = selectedIds.has(bookmark.id);
                const effectiveBackupDir = bookmark.backupDir || store.defaultBackupDir || null;
                const resolvedIconColor = bookmark.iconColor || category?.color || null;

                return (
                  <article
                    key={bookmark.id}
                    className={`fb-card ${viewMode} ${isInvalid ? "invalid" : ""} ${
                      bookmark.pinned ? "pinned" : ""
                    } ${isSelected ? "selected" : ""}`}
                  >
                    <div className="fb-card-left">
                      <button
                        type="button"
                        className="fb-card-checkbox"
                        onClick={() => toggleSelectBookmark(bookmark.id)}
                        title={
                          isSelected
                            ? pick("Deselect", "取消勾选")
                            : pick("Select for batch backup", "勾选以参与批量备份")
                        }
                        aria-label={
                          isSelected
                            ? pick("Deselect", "取消勾选")
                            : pick("Select for batch backup", "勾选以参与批量备份")
                        }
                      >
                        {isSelected ? (
                          <CheckSquare size={16} className="fb-check-active" />
                        ) : (
                          <Square size={16} />
                        )}
                      </button>

                      <div
                        className="fb-card-main"
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          if (isInvalid) {
                            void relocateBookmark(bookmark);
                          } else {
                            void openBookmarkFolder(bookmark);
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            if (isInvalid) {
                              void relocateBookmark(bookmark);
                            } else {
                              void openBookmarkFolder(bookmark);
                            }
                          }
                        }}
                        title={
                          isInvalid
                            ? pick(
                                "Folder does not exist. Click to relocate.",
                                "目录不存在，点击重新定位文件夹"
                              )
                            : pick(
                                `Click to open in file manager: ${bookmark.path}`,
                                `点击在文件管理器中打开：${bookmark.path}`
                              )
                        }
                      >
                        <div
                          className="fb-card-icon"
                          style={
                            !isInvalid && resolvedIconColor
                              ? {
                                  backgroundColor: `${resolvedIconColor}18`,
                                  color: resolvedIconColor
                                }
                              : undefined
                          }
                        >
                          {isInvalid ? <AlertTriangle size={18} /> : <Folder size={18} />}
                        </div>

                        <div className="fb-card-body">
                          <div className="fb-card-title-row">
                            <span className="fb-card-name" title={bookmark.name}>
                              {bookmark.name}
                            </span>
                            {bookmark.pinned && (
                              <span className="fb-pill fb-pill-pin" title={pick("Pinned", "已置顶")}>
                                <Pin size={11} />
                                {pick("Pinned", "置顶")}
                              </span>
                            )}
                            {category && (
                              <span
                                className="fb-pill fb-pill-cat"
                                style={{
                                  backgroundColor: `${category.color}14`,
                                  color: category.color,
                                  borderColor: `${category.color}38`
                                }}
                              >
                                {category.name}
                              </span>
                            )}
                            {bookmark.backupDir && (
                              <span
                                className="fb-pill fb-pill-backup"
                                title={pick(
                                  `Dedicated backup dir: ${bookmark.backupDir}`,
                                  `专属备份目录：${bookmark.backupDir}`
                                )}
                              >
                                {pick("Custom Backup", "专属备份")}
                              </span>
                            )}
                            {isInvalid && (
                              <span className="fb-pill fb-pill-invalid">
                                {pick("Invalid Path", "路径失效")}
                              </span>
                            )}
                          </div>

                          <div className="fb-card-path" title={bookmark.path}>
                            {bookmark.path}
                          </div>

                          <div className="fb-card-meta">
                            {bookmark.note && (
                              <span className="fb-card-note" title={bookmark.note}>
                                {bookmark.note}
                              </span>
                            )}
                            <span className="fb-card-time">
                              {pick("Opened: ", "打开：")}
                              {formatRelativeTime(
                                bookmark.lastOpenedAt,
                                pick("Never", "未打开"),
                                locale
                              )}
                            </span>
                            {bookmark.lastBackupAt && (
                              <span
                                className="fb-card-backup-time"
                                title={
                                  bookmark.lastBackupOutputPath
                                    ? pick(
                                        `Latest snapshot: ${bookmark.lastBackupOutputPath}`,
                                        `最近快照：${bookmark.lastBackupOutputPath}`
                                      )
                                    : undefined
                                }
                              >
                                {pick("Backup: ", "备份：")}
                                {formatRelativeTime(
                                  bookmark.lastBackupAt,
                                  pick("Never", "未备份"),
                                  locale
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="fb-card-actions">
                      {isInvalid ? (
                        <button
                          type="button"
                          className="fb-action-btn fb-action-relocate"
                          onClick={() => void relocateBookmark(bookmark)}
                          title={pick("Select a valid folder path", "重新选择有效文件夹路径")}
                        >
                          <FolderSync size={14} />
                          <span>{pick("Relocate", "重新定位")}</span>
                        </button>
                      ) : (
                        <>
                          {/* 单项备份组合按钮 */}
                          <div className="fb-terminal-split">
                            <button
                              type="button"
                              className="fb-action-btn fb-terminal-primary"
                              disabled={isBackingUp}
                              onClick={() => void backupSingleBookmark(bookmark, false)}
                              title={
                                effectiveBackupDir
                                  ? pick(
                                      `One-click backup to: ${effectiveBackupDir}`,
                                      `一键备份至：${effectiveBackupDir}`
                                    )
                                  : pick("Select backup location and start", "选择备份位置并开始备份")
                              }
                            >
                              <Archive size={14} />
                              <span>{pick("Backup", "备份")}</span>
                            </button>
                            <button
                              type="button"
                              className="fb-action-btn fb-terminal-caret"
                              disabled={isBackingUp}
                              onClick={(event) => handleToggleCardMenu(event, "backup", bookmark)}
                              title={pick("More backup options", "更多备份选项")}
                              aria-label={pick("More backup options", "更多备份选项")}
                            >
                              <ChevronDown size={13} />
                            </button>
                          </div>

                          {/* 终端打开组合按钮 */}
                          <div className="fb-terminal-split">
                            <button
                              type="button"
                              className="fb-action-btn fb-terminal-primary"
                              onClick={() => void openBookmarkInTerminal(bookmark)}
                              title={pick(
                                `Open in ${defaultTerminalName}`,
                                `在 ${defaultTerminalName} 中打开`
                              )}
                            >
                              <Terminal size={14} />
                              <span>{pick("Terminal", "终端")}</span>
                            </button>
                            {terminals.length > 1 && (
                              <button
                                type="button"
                                className="fb-action-btn fb-terminal-caret"
                                onClick={(event) =>
                                  handleToggleCardMenu(event, "terminal", bookmark)
                                }
                                title={pick("Open in another terminal", "选择其他终端打开")}
                                aria-label={pick("Open in another terminal", "选择其他终端打开")}
                              >
                                <ChevronDown size={13} />
                              </button>
                            )}
                          </div>
                        </>
                      )}

                      <button
                        type="button"
                        className="fb-icon-btn"
                        onClick={() => void copyBookmarkPath(bookmark.path)}
                        title={pick("Copy path", "复制路径")}
                        aria-label={pick("Copy path", "复制路径")}
                      >
                        <Copy size={14} />
                      </button>

                      <button
                        type="button"
                        className={`fb-icon-btn ${bookmark.pinned ? "active" : ""}`}
                        onClick={() => void togglePinBookmark(bookmark.id)}
                        title={bookmark.pinned ? pick("Unpin", "取消置顶") : pick("Pin", "置顶")}
                        aria-label={
                          bookmark.pinned ? pick("Unpin", "取消置顶") : pick("Pin", "置顶")
                        }
                      >
                        <Pin size={14} />
                      </button>

                      <button
                        type="button"
                        className="fb-icon-btn"
                        onClick={() => handleOpenEditBookmark(bookmark)}
                        title={pick("Edit bookmark", "编辑收藏")}
                        aria-label={pick("Edit bookmark", "编辑收藏")}
                      >
                        <Pencil size={14} />
                      </button>

                      <button
                        type="button"
                        className="fb-icon-btn danger"
                        onClick={() => void deleteBookmark(bookmark.id)}
                        title={pick("Remove bookmark", "移除收藏")}
                        aria-label={pick("Remove bookmark", "移除收藏")}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* 新增 / 编辑收藏弹窗 */}
      {bookmarkEditor && (
        <div
          className="fb-modal-backdrop"
          onClick={() => setBookmarkEditor(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="fb-modal" onClick={(event) => event.stopPropagation()}>
            <div className="fb-modal-header">
              <h2>
                {bookmarkEditor.mode === "create"
                  ? pick("Add Folder Bookmark", "新增收藏文件夹")
                  : pick("Edit Folder Bookmark", "编辑收藏文件夹")}
              </h2>
              <button
                type="button"
                className="fb-icon-btn"
                onClick={() => setBookmarkEditor(null)}
                aria-label={pick("Close dialog", "关闭弹窗")}
              >
                <X size={16} />
              </button>
            </div>

            <form
              className="fb-modal-form"
              onSubmit={(event) => void handleSubmitBookmarkEditor(event)}
            >
              <label className="fb-field">
                <span>{pick("Folder Path *", "文件夹路径 *")}</span>
                <div className="fb-path-input-row">
                  <input
                    type="text"
                    value={bookmarkEditor.path}
                    onChange={(event) =>
                      setBookmarkEditor({ ...bookmarkEditor, path: event.target.value })
                    }
                    placeholder={pick(
                      "Paste absolute path, e.g. /Users/name/projects",
                      "粘贴绝对路径，例如 /Users/name/projects"
                    )}
                    required
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void handlePickEditorPath()}
                  >
                    {pick("Browse...", "浏览...")}
                  </button>
                </div>
              </label>

              <label className="fb-field">
                <span>
                  {pick(
                    "Display Name (defaults to folder name if empty)",
                    "显示别名（留空则默认使用文件夹名称）"
                  )}
                </span>
                <input
                  type="text"
                  value={bookmarkEditor.name}
                  onChange={(event) =>
                    setBookmarkEditor({ ...bookmarkEditor, name: event.target.value })
                  }
                  placeholder={pick("e.g. Core Backend Repo", "例如：核心后端仓库")}
                />
              </label>

              <label className="fb-field">
                <span>{pick("Category", "所属分类")}</span>
                <select
                  value={bookmarkEditor.categoryId ?? ""}
                  onChange={(event) =>
                    setBookmarkEditor({
                      ...bookmarkEditor,
                      categoryId: event.target.value || null
                    })
                  }
                >
                  <option value="">{pick("Uncategorized", "未分类")}</option>
                  {store.categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="fb-field">
                <span>{pick("Folder Icon Color", "文件夹图标颜色")}</span>
                <div className="fb-icon-color-picker">
                  <div
                    className="fb-card-icon fb-icon-preview"
                    style={(() => {
                      const previewColor =
                        bookmarkEditor.iconColor ||
                        (bookmarkEditor.categoryId
                          ? categoryMap.get(bookmarkEditor.categoryId)?.color
                          : null);
                      return previewColor
                        ? { backgroundColor: `${previewColor}18`, color: previewColor }
                        : undefined;
                    })()}
                  >
                    <Folder size={18} />
                  </div>
                  <div className="fb-color-swatches">
                    <button
                      type="button"
                      className={`fb-color-default-btn ${
                        bookmarkEditor.iconColor === null ? "selected" : ""
                      }`}
                      onClick={() => setBookmarkEditor({ ...bookmarkEditor, iconColor: null })}
                      title={pick(
                        "Use default color or inherit category color",
                        "使用默认色或跟随所属分类颜色"
                      )}
                    >
                      {pick("Default", "默认")}
                    </button>
                    {CATEGORY_COLOR_PRESETS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className={`fb-color-swatch ${
                          bookmarkEditor.iconColor === color ? "selected" : ""
                        }`}
                        style={{ backgroundColor: color }}
                        onClick={() => setBookmarkEditor({ ...bookmarkEditor, iconColor: color })}
                        aria-label={pick(`Select icon color ${color}`, `选择图标颜色 ${color}`)}
                      />
                    ))}
                    <label
                      className="fb-color-custom-wrap"
                      title={pick("Pick custom color", "自定义任意颜色")}
                    >
                      <input
                        type="color"
                        value={bookmarkEditor.iconColor ?? "#2563eb"}
                        onChange={(event) =>
                          setBookmarkEditor({
                            ...bookmarkEditor,
                            iconColor: event.target.value
                          })
                        }
                        aria-label={pick("Custom icon color", "自定义图标颜色")}
                      />
                      <span>{pick("Custom", "自选")}</span>
                    </label>
                  </div>
                </div>
              </div>

              <label className="fb-field">
                <span>
                  {pick(
                    "Dedicated Backup Dir (optional; uses global default if empty)",
                    "专属备份目录（可选，留空则使用全局统一备份目录）"
                  )}
                </span>
                <div className="fb-path-input-row">
                  <input
                    type="text"
                    value={bookmarkEditor.backupDir}
                    onChange={(event) =>
                      setBookmarkEditor({ ...bookmarkEditor, backupDir: event.target.value })
                    }
                    placeholder={pick("e.g. /Volumes/Backup/projects", "例如 /Volumes/Backup/projects")}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void handlePickEditorBackupDir()}
                  >
                    {pick("Browse...", "浏览...")}
                  </button>
                  {bookmarkEditor.backupDir && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => setBookmarkEditor({ ...bookmarkEditor, backupDir: "" })}
                      title={pick("Clear dedicated backup directory", "清空专属备份目录")}
                    >
                      {pick("Clear", "清空")}
                    </button>
                  )}
                </div>
              </label>

              <label className="fb-field">
                <span>{pick("Notes (optional)", "备注说明（可选）")}</span>
                <input
                  type="text"
                  value={bookmarkEditor.note}
                  onChange={(event) =>
                    setBookmarkEditor({ ...bookmarkEditor, note: event.target.value })
                  }
                  placeholder={pick(
                    "Add purpose or notes (searchable)",
                    "记录用途或注意事项，支持搜索"
                  )}
                />
              </label>

              <label className="fb-checkbox-field">
                <input
                  type="checkbox"
                  checked={bookmarkEditor.pinned}
                  onChange={(event) =>
                    setBookmarkEditor({ ...bookmarkEditor, pinned: event.target.checked })
                  }
                />
                <span>{pick("Pin this folder to the top of the list", "置顶此文件夹（在列表中优先展示）")}</span>
              </label>

              <div className="fb-modal-footer">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setBookmarkEditor(null)}
                >
                  {pick("Cancel", "取消")}
                </button>
                <button type="submit" className="btn btn-primary">
                  {bookmarkEditor.mode === "create"
                    ? pick("Save Bookmark", "保存收藏")
                    : pick("Save Changes", "保存修改")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 新增 / 编辑分类弹窗 */}
      {categoryEditor && (
        <div
          className="fb-modal-backdrop"
          onClick={() => setCategoryEditor(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="fb-modal fb-modal-sm" onClick={(event) => event.stopPropagation()}>
            <div className="fb-modal-header">
              <h2>
                {categoryEditor.mode === "create"
                  ? pick("New Category", "新建分类")
                  : pick("Edit Category", "编辑分类")}
              </h2>
              <button
                type="button"
                className="fb-icon-btn"
                onClick={() => setCategoryEditor(null)}
                aria-label={pick("Close dialog", "关闭弹窗")}
              >
                <X size={16} />
              </button>
            </div>

            <form
              className="fb-modal-form"
              onSubmit={(event) => void handleSubmitCategoryEditor(event)}
            >
              <label className="fb-field">
                <span>{pick("Category Name *", "分类名称 *")}</span>
                <input
                  type="text"
                  value={categoryEditor.name}
                  onChange={(event) =>
                    setCategoryEditor({ ...categoryEditor, name: event.target.value })
                  }
                  placeholder={pick(
                    "e.g. Work / Resources / Archive",
                    "例如：工作项目 / 常用资料 / 归档"
                  )}
                  autoFocus
                  required
                />
              </label>

              <div className="fb-field">
                <span>{pick("Color", "颜色标识")}</span>
                <div className="fb-color-swatches">
                  {CATEGORY_COLOR_PRESETS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`fb-color-swatch ${
                        categoryEditor.color === color ? "selected" : ""
                      }`}
                      style={{ backgroundColor: color }}
                      onClick={() => setCategoryEditor({ ...categoryEditor, color })}
                      aria-label={pick(`Select color ${color}`, `选择颜色 ${color}`)}
                    />
                  ))}
                </div>
              </div>

              <div className="fb-modal-footer">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setCategoryEditor(null)}
                >
                  {pick("Cancel", "取消")}
                </button>
                <button type="submit" className="btn btn-primary">
                  {categoryEditor.mode === "create"
                    ? pick("Create Category", "创建分类")
                    : pick("Save Changes", "保存修改")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 备份历史记录弹窗 */}
      {showHistoryModal && (
        <BackupHistoryModal
          records={backupHistory}
          onClose={() => setShowHistoryModal(false)}
          onOpenPath={(path) => void openBackupTarget(path)}
          onClearHistory={() => void clearBackupHistory()}
        />
      )}

      {/* 通过 Portal 渲染到 body，避免被列表滚动容器 overflow 裁切，并根据底部剩余空间自动向上翻转 */}
      {activeMenu &&
        createPortal(
          (() => {
            const { anchorRect, bookmark, type } = activeMenu;
            const spaceBelow = window.innerHeight - anchorRect.bottom;
            const openUpward = spaceBelow < 220 && anchorRect.top > 180;
            const menuStyle: React.CSSProperties = openUpward
              ? {
                  bottom: window.innerHeight - anchorRect.top + 6,
                  right: Math.max(12, window.innerWidth - anchorRect.right)
                }
              : {
                  top: anchorRect.bottom + 6,
                  right: Math.max(12, window.innerWidth - anchorRect.right)
                };
            const effectiveBackupDir = bookmark.backupDir || store.defaultBackupDir || null;

            return (
              <div
                className="fb-terminal-menu"
                style={menuStyle}
                onClick={(event) => event.stopPropagation()}
              >
                {type === "terminal" ? (
                  <>
                    <div className="fb-terminal-menu-title">
                      {pick("Open in Terminal", "选择命令行工具打开")}
                    </div>
                    {terminals.map((term) => (
                      <button
                        key={term.id}
                        type="button"
                        className="fb-terminal-menu-item"
                        onClick={() => {
                          setActiveMenu(null);
                          void openBookmarkInTerminal(bookmark, term.id);
                        }}
                      >
                        <Terminal size={13} />
                        <span>{term.name}</span>
                        {term.id === store.defaultTerminal && (
                          <span className="fb-terminal-default-tag">
                            {pick("Default", "默认")}
                          </span>
                        )}
                      </button>
                    ))}
                  </>
                ) : (
                  <>
                    <div className="fb-terminal-menu-title">
                      {pick("Folder Backup Options", "文件夹备份选项")}
                    </div>
                    <button
                      type="button"
                      className="fb-terminal-menu-item"
                      onClick={() => {
                        setActiveMenu(null);
                        void backupSingleBookmark(bookmark, true);
                      }}
                    >
                      <HardDriveDownload size={13} />
                      <span>{pick("Choose/Change Destination & Backup", "选择/更换位置并备份")}</span>
                    </button>
                    {(bookmark.lastBackupOutputPath || effectiveBackupDir) && (
                      <button
                        type="button"
                        className="fb-terminal-menu-item"
                        onClick={() => {
                          setActiveMenu(null);
                          const target = bookmark.lastBackupOutputPath || effectiveBackupDir;
                          if (target) {
                            void openBackupTarget(target);
                          }
                        }}
                      >
                        <FolderOpen size={13} />
                        <span>
                          {bookmark.lastBackupOutputPath
                            ? pick("Open Latest Backup", "打开最近一次备份")
                            : pick("Open Backup Destination", "打开目标备份目录")}
                        </span>
                      </button>
                    )}
                    {bookmark.backupDir && (
                      <button
                        type="button"
                        className="fb-terminal-menu-item"
                        onClick={() => {
                          setActiveMenu(null);
                          void setBookmarkBackupDir(bookmark.id, null);
                        }}
                      >
                        <X size={13} />
                        <span>{pick("Clear Dedicated Backup Dir", "清除专属备份位置")}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })(),
          document.body
        )}
    </div>
  );
}
