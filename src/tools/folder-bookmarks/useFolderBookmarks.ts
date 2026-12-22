import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../../i18n";
import {
  cancelFolderBackup,
  exportFolderBookmarks,
  importFolderBookmarks,
  listAvailableTerminals,
  loadFolderBookmarks,
  openInTerminal,
  openPath,
  saveFolderBookmarks,
  startFolderBackup,
  validateFolderPaths
} from "../../lib/api";
import type {
  BackupHistoryRecord,
  BackupProgressPayload,
  BackupTaskItem,
  BookmarkCategory,
  BookmarkSortBy,
  FolderBookmark,
  FolderBookmarksStore,
  TerminalApp
} from "../../types";

export type CategoryFilterId = "all" | "pinned" | "uncategorized" | string;

export interface NoticeState {
  type: "success" | "error" | "info";
  message: string;
}

export const CATEGORY_COLOR_PRESETS = [
  "#2563eb",
  "#0891b2",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#db2777",
  "#475569"
] as const;

const EMPTY_STORE: FolderBookmarksStore = {
  version: 1,
  defaultTerminal: null,
  defaultBackupDir: null,
  skipCacheDirs: false,
  categories: [],
  bookmarks: [],
  backupHistory: []
};

const MAX_BACKUP_HISTORY = 100;

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length > 1 && (trimmed.endsWith("/") || trimmed.endsWith("\\"))) {
    return trimmed.replace(/[\\/]+$/, "");
  }
  return trimmed;
}

function extractFolderName(rawPath: string): string {
  const normalized = normalizePath(rawPath);
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || normalized;
}

/**
 * 文件夹收藏核心业务 Hook：
 * 负责本地 JSON 持久化、路径失效检测、终端探测与打开、分类与收藏项 CRUD 及导入导出。
 */
export function useFolderBookmarks() {
  const { pick, locale } = useI18n();
  const [store, setStore] = useState<FolderBookmarksStore>(EMPTY_STORE);
  const [loading, setLoading] = useState<boolean>(true);
  const [terminals, setTerminals] = useState<TerminalApp[]>([]);
  const [validityMap, setValidityMap] = useState<Record<string, boolean>>({});
  const [checkingPaths, setCheckingPaths] = useState<boolean>(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [backupProgress, setBackupProgress] = useState<BackupProgressPayload | null>(null);

  const storeRef = useRef<FolderBookmarksStore>(EMPTY_STORE);
  const noticeTimerRef = useRef<number | null>(null);
  const handledJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const showNotice = useCallback((type: NoticeState["type"], message: string) => {
    setNotice({ type, message });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  /**
   * 校验当前所有收藏路径是否有效
   */
  const refreshPathValidity = useCallback(async (bookmarks: FolderBookmark[]) => {
    if (bookmarks.length === 0) {
      setValidityMap({});
      return;
    }
    setCheckingPaths(true);
    try {
      const uniquePaths = Array.from(new Set(bookmarks.map((item) => item.path)));
      const checked = await validateFolderPaths(uniquePaths);
      const nextMap: Record<string, boolean> = {};
      for (const item of checked) {
        nextMap[item.path] = item.exists && item.isDir;
      }
      setValidityMap(nextMap);
    } catch {
      // 非 Tauri 环境下跳过路径校验
    } finally {
      setCheckingPaths(false);
    }
  }, []);

  /**
   * 原子更新并持久化收藏配置
   */
  const persistStore = useCallback(
    async (nextStore: FolderBookmarksStore): Promise<boolean> => {
      setStore(nextStore);
      storeRef.current = nextStore;
      try {
        await saveFolderBookmarks(nextStore);
        return true;
      } catch (error) {
        showNotice("error", error instanceof Error ? error.message : String(error));
        return false;
      }
    },
    [showNotice]
  );

  // 初始化加载收藏数据与探测本机终端
  useEffect(() => {
    let active = true;
    async function init() {
      setLoading(true);
      try {
        const [loadedStore, detectedTerminals] = await Promise.all([
          loadFolderBookmarks(),
          listAvailableTerminals().catch(() => [] as TerminalApp[])
        ]);
        if (!active) return;

        const fallbackTerminal =
          loadedStore.defaultTerminal &&
          detectedTerminals.some((item) => item.id === loadedStore.defaultTerminal)
            ? loadedStore.defaultTerminal
            : detectedTerminals[0]?.id ?? null;

        const normalizedStore: FolderBookmarksStore = {
          ...loadedStore,
          defaultTerminal: fallbackTerminal,
          defaultBackupDir: loadedStore.defaultBackupDir ?? null,
          skipCacheDirs: Boolean(loadedStore.skipCacheDirs),
          backupHistory: loadedStore.backupHistory ?? []
        };
        setStore(normalizedStore);
        storeRef.current = normalizedStore;
        setTerminals(detectedTerminals);
        await refreshPathValidity(normalizedStore.bookmarks);
      } catch (error) {
        if (active) {
          showNotice("error", error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [refreshPathValidity, showNotice]);

  // 监听后台文件夹备份实时进度与完成事件
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;

    listen<BackupProgressPayload>("folder-backup-progress", (event) => {
      const payload = event.payload;
      setBackupProgress(payload);

      const isTerminal =
        payload.status === "succeeded" ||
        payload.status === "partial" ||
        payload.status === "failed" ||
        payload.status === "cancelled";

      if (isTerminal && payload.record && handledJobIdRef.current !== payload.jobId) {
        handledJobIdRef.current = payload.jobId;
        const record: BackupHistoryRecord = payload.record;
        const current = storeRef.current;

        const succeededMap = new Map<string, string>();
        for (const entry of record.items) {
          if (entry.status === "succeeded" && entry.outputPath) {
            succeededMap.set(entry.bookmarkId, entry.outputPath);
          }
        }

        const nextBookmarks = current.bookmarks.map((item) => {
          const outputPath = succeededMap.get(item.id);
          if (!outputPath) return item;
          return {
            ...item,
            lastBackupAt: record.createdAt,
            lastBackupOutputPath: outputPath
          };
        });

        const nextHistory = [record, ...(current.backupHistory ?? [])].slice(
          0,
          MAX_BACKUP_HISTORY
        );

        void persistStore({
          ...current,
          bookmarks: nextBookmarks,
          backupHistory: nextHistory
        });

        if (record.status === "succeeded") {
          showNotice(
            "success",
            pick(
              `Backup completed: ${record.succeededFolders} folder(s) backed up (${record.totalFiles} files)`,
              `备份完成：成功备份 ${record.succeededFolders} 个文件夹（共 ${record.totalFiles} 个文件）`
            )
          );
        } else if (record.status === "partial") {
          showNotice(
            "info",
            pick(
              `Partial backup completed: ${record.succeededFolders}/${record.totalFolders} folder(s) succeeded. Check history for details.`,
              `部分备份完成：成功 ${record.succeededFolders}/${record.totalFolders} 个文件夹，可在历史记录查看详情`
            )
          );
        } else if (record.status === "cancelled") {
          showNotice("info", pick("Backup cancelled", "备份已取消"));
        } else {
          showNotice(
            "error",
            payload.error ||
              pick("Backup failed. Check history for details.", "备份失败，请查看历史记录详情")
          );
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
        // 非 Tauri 环境下静默跳过
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [persistStore, pick, showNotice]);

  /**
   * 切换默认终端
   */
  const setDefaultTerminal = useCallback(
    async (terminalId: string) => {
      const nextStore: FolderBookmarksStore = {
        ...storeRef.current,
        defaultTerminal: terminalId || null
      };
      const ok = await persistStore(nextStore);
      if (ok) {
        const target = terminals.find((item) => item.id === terminalId);
        const terminalName = target?.name ?? terminalId;
        showNotice(
          "info",
          pick(
            `Default terminal set to ${terminalName}`,
            `已将默认终端设为 ${terminalName}`
          )
        );
      }
    },
    [persistStore, pick, showNotice, terminals]
  );

  /**
   * 新增或编辑分类
   */
  const upsertCategory = useCallback(
    async (params: { id?: string; name: string; color: string }): Promise<BookmarkCategory | null> => {
      const trimmedName = params.name.trim();
      if (!trimmedName) {
        showNotice("error", pick("Category name cannot be empty", "分类名称不能为空"));
        return null;
      }

      const current = storeRef.current;
      const duplicated = current.categories.some(
        (cat) => cat.name.toLowerCase() === trimmedName.toLowerCase() && cat.id !== params.id
      );
      if (duplicated) {
        showNotice(
          "error",
          pick(`Category "${trimmedName}" already exists`, `分类「${trimmedName}」已存在`)
        );
        return null;
      }

      let savedCategory: BookmarkCategory;
      let nextCategories: BookmarkCategory[];

      if (params.id) {
        const existing = current.categories.find((cat) => cat.id === params.id);
        if (!existing) return null;
        savedCategory = { ...existing, name: trimmedName, color: params.color };
        nextCategories = current.categories.map((cat) =>
          cat.id === params.id ? savedCategory : cat
        );
      } else {
        savedCategory = {
          id: createId("cat"),
          name: trimmedName,
          color: params.color,
          createdAt: new Date().toISOString()
        };
        nextCategories = [...current.categories, savedCategory];
      }

      const ok = await persistStore({
        ...current,
        categories: nextCategories
      });
      if (ok) {
        showNotice(
          "success",
          params.id
            ? pick("Category updated", "分类已更新")
            : pick(`Category "${trimmedName}" created`, `已新建分类「${trimmedName}」`)
        );
        return savedCategory;
      }
      return null;
    },
    [persistStore, pick, showNotice]
  );

  /**
   * 删除分类（该分类下的收藏自动归入「未分类」）
   */
  const deleteCategory = useCallback(
    async (categoryId: string) => {
      const current = storeRef.current;
      const target = current.categories.find((cat) => cat.id === categoryId);
      if (!target) return;

      const nextCategories = current.categories.filter((cat) => cat.id !== categoryId);
      const nextBookmarks = current.bookmarks.map((item) =>
        item.categoryId === categoryId ? { ...item, categoryId: null } : item
      );

      const ok = await persistStore({
        ...current,
        categories: nextCategories,
        bookmarks: nextBookmarks
      });
      if (ok) {
        showNotice(
          "info",
          pick(
            `Deleted category "${target.name}"; its bookmarks were moved to Uncategorized`,
            `已删除分类「${target.name}」，其下收藏已移至未分类`
          )
        );
      }
    },
    [persistStore, pick, showNotice]
  );

  /**
   * 批量添加文件夹路径（供目录选择器多选和 Finder 拖放复用）
   */
  const addFolderPaths = useCallback(
    async (rawPaths: string[], targetCategoryId: string | null) => {
      const normalizedList = Array.from(
        new Set(rawPaths.map(normalizePath).filter((item) => item.length > 0))
      );
      if (normalizedList.length === 0) return;

      const checked = await validateFolderPaths(normalizedList);
      const validDirs = checked.filter((item) => item.exists && item.isDir);
      const skippedNonDir = checked.length - validDirs.length;

      if (validDirs.length === 0) {
        showNotice(
          "error",
          pick(
            "No valid folders detected (please drop or select folders, not files)",
            "未检测到有效文件夹（请拖入或选择目录而非普通文件）"
          )
        );
        return;
      }

      const current = storeRef.current;
      const existingPaths = new Set(current.bookmarks.map((item) => normalizePath(item.path)));
      const now = new Date().toISOString();

      const addedItems: FolderBookmark[] = [];
      let duplicatedCount = 0;

      for (const dir of validDirs) {
        const cleanPath = normalizePath(dir.path);
        if (existingPaths.has(cleanPath)) {
          duplicatedCount += 1;
          continue;
        }
        existingPaths.add(cleanPath);
        addedItems.push({
          id: createId("bm"),
          name: dir.resolvedName || extractFolderName(cleanPath),
          path: cleanPath,
          categoryId: targetCategoryId,
          note: "",
          pinned: false,
          createdAt: now,
          lastOpenedAt: null
        });
      }

      if (addedItems.length === 0) {
        showNotice(
          "info",
          pick("All selected folders are already bookmarked", "所选文件夹均已在收藏列表中")
        );
        return;
      }

      const nextStore: FolderBookmarksStore = {
        ...current,
        bookmarks: [...addedItems, ...current.bookmarks]
      };
      const ok = await persistStore(nextStore);
      if (ok) {
        setValidityMap((prev) => {
          const next = { ...prev };
          for (const item of addedItems) {
            next[item.path] = true;
          }
          return next;
        });

        const parts = [
          pick(
            `Bookmarked ${addedItems.length} folder(s)`,
            `已收藏 ${addedItems.length} 个文件夹`
          )
        ];
        if (duplicatedCount > 0) {
          parts.push(
            pick(
              `skipped ${duplicatedCount} duplicate(s)`,
              `跳过 ${duplicatedCount} 个重复`
            )
          );
        }
        if (skippedNonDir > 0) {
          parts.push(
            pick(
              `ignored ${skippedNonDir} non-folder item(s)`,
              `忽略 ${skippedNonDir} 个非目录项`
            )
          );
        }
        showNotice("success", parts.join(pick(", ", "，")));
      }
    },
    [persistStore, pick, showNotice]
  );

  /**
   * 通过系统目录选择框多选添加收藏
   */
  const pickAndAddFolders = useCallback(
    async (targetCategoryId: string | null) => {
      const selected = await open({
        directory: true,
        multiple: true,
        title: pick("Select folders to bookmark", "选择要收藏的常用文件夹")
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      await addFolderPaths(paths, targetCategoryId);
    },
    [addFolderPaths, pick]
  );

  /**
   * 新增或编辑单条收藏（供手动粘贴路径与编辑弹窗使用）
   */
  const upsertBookmark = useCallback(
    async (params: {
      id?: string;
      path: string;
      name: string;
      categoryId: string | null;
      note: string;
      pinned: boolean;
      iconColor?: string | null;
      backupDir?: string | null;
    }): Promise<boolean> => {
      const cleanPath = normalizePath(params.path);
      if (!cleanPath) {
        showNotice(
          "error",
          pick("Please enter or select a folder path", "请输入或选择文件夹路径")
        );
        return false;
      }

      const checked = await validateFolderPaths([cleanPath]);
      const validation = checked[0];
      if (!validation || !validation.exists || !validation.isDir) {
        showNotice(
          "error",
          pick(
            "Path does not exist or is not a folder. Please check and try again.",
            "该路径不存在或不是文件夹，请检查后重试"
          )
        );
        return false;
      }

      const current = storeRef.current;
      const duplicated = current.bookmarks.some(
        (item) => normalizePath(item.path) === cleanPath && item.id !== params.id
      );
      if (duplicated) {
        showNotice(
          "error",
          pick("This folder is already bookmarked", "该文件夹已在收藏列表中")
        );
        return false;
      }

      const cleanBackupDir = params.backupDir?.trim()
        ? normalizePath(params.backupDir)
        : null;
      const cleanIconColor = params.iconColor?.trim() || null;
      const resolvedName = params.name.trim() || validation.resolvedName || extractFolderName(cleanPath);
      const now = new Date().toISOString();

      let nextBookmarks: FolderBookmark[];
      if (params.id) {
        nextBookmarks = current.bookmarks.map((item) =>
          item.id === params.id
            ? {
                ...item,
                path: cleanPath,
                name: resolvedName,
                categoryId: params.categoryId,
                note: params.note.trim(),
                pinned: params.pinned,
                iconColor: cleanIconColor,
                backupDir: cleanBackupDir
              }
            : item
        );
      } else {
        const created: FolderBookmark = {
          id: createId("bm"),
          path: cleanPath,
          name: resolvedName,
          categoryId: params.categoryId,
          note: params.note.trim(),
          pinned: params.pinned,
          iconColor: cleanIconColor,
          createdAt: now,
          lastOpenedAt: null,
          backupDir: cleanBackupDir,
          lastBackupAt: null,
          lastBackupOutputPath: null
        };
        nextBookmarks = [created, ...current.bookmarks];
      }

      const ok = await persistStore({
        ...current,
        bookmarks: nextBookmarks
      });
      if (ok) {
        setValidityMap((prev) => ({ ...prev, [cleanPath]: true }));
        showNotice(
          "success",
          params.id
            ? pick("Bookmark updated", "收藏信息已更新")
            : pick(`Bookmarked "${resolvedName}"`, `已收藏「${resolvedName}」`)
        );
      }
      return ok;
    },
    [persistStore, pick, showNotice]
  );

  /**
   * 删除单条收藏
   */
  const deleteBookmark = useCallback(
    async (bookmarkId: string) => {
      const current = storeRef.current;
      const target = current.bookmarks.find((item) => item.id === bookmarkId);
      if (!target) return;

      const ok = await persistStore({
        ...current,
        bookmarks: current.bookmarks.filter((item) => item.id !== bookmarkId)
      });
      if (ok) {
        setSelectedIds((prev) => {
          if (!prev.has(bookmarkId)) return prev;
          const next = new Set(prev);
          next.delete(bookmarkId);
          return next;
        });
        showNotice(
          "info",
          pick(`Removed bookmark "${target.name}"`, `已移除收藏「${target.name}」`)
        );
      }
    },
    [persistStore, pick, showNotice]
  );

  /**
   * 置顶 / 取消置顶
   */
  const togglePinBookmark = useCallback(
    async (bookmarkId: string) => {
      const current = storeRef.current;
      const target = current.bookmarks.find((item) => item.id === bookmarkId);
      if (!target) return;

      const nextPinned = !target.pinned;
      await persistStore({
        ...current,
        bookmarks: current.bookmarks.map((item) =>
          item.id === bookmarkId ? { ...item, pinned: nextPinned } : item
        )
      });
    },
    [persistStore]
  );

  /**
   * 重新定位失效目录
   */
  const relocateBookmark = useCallback(
    async (bookmark: FolderBookmark) => {
      const selected = await open({
        directory: true,
        multiple: false,
        title: pick(
          `Relocate folder path for "${bookmark.name}"`,
          `重新定位「${bookmark.name}」的文件夹路径`
        )
      });
      if (!selected || Array.isArray(selected)) return;

      const cleanPath = normalizePath(selected);
      const current = storeRef.current;
      const duplicated = current.bookmarks.some(
        (item) => normalizePath(item.path) === cleanPath && item.id !== bookmark.id
      );
      if (duplicated) {
        showNotice(
          "error",
          pick("Target folder is already bookmarked", "目标目录已在收藏列表中")
        );
        return;
      }

      const ok = await persistStore({
        ...current,
        bookmarks: current.bookmarks.map((item) =>
          item.id === bookmark.id ? { ...item, path: cleanPath } : item
        )
      });
      if (ok) {
        setValidityMap((prev) => ({ ...prev, [cleanPath]: true }));
        showNotice(
          "success",
          pick(
            `Updated folder path for "${bookmark.name}"`,
            `已更新「${bookmark.name}」的目录路径`
          )
        );
      }
    },
    [persistStore, pick, showNotice]
  );

  /**
   * 记录最近打开时间
   */
  const markOpened = useCallback(
    async (bookmarkId: string) => {
      const current = storeRef.current;
      const now = new Date().toISOString();
      await persistStore({
        ...current,
        bookmarks: current.bookmarks.map((item) =>
          item.id === bookmarkId ? { ...item, lastOpenedAt: now } : item
        )
      });
    },
    [persistStore]
  );

  /**
   * 在系统文件管理器中快速打开文件夹
   */
  const openBookmarkFolder = useCallback(
    async (bookmark: FolderBookmark) => {
      try {
        await openPath(bookmark.path);
        setValidityMap((prev) => ({ ...prev, [bookmark.path]: true }));
        await markOpened(bookmark.id);
      } catch (error) {
        setValidityMap((prev) => ({ ...prev, [bookmark.path]: false }));
        showNotice("error", error instanceof Error ? error.message : String(error));
      }
    },
    [markOpened, showNotice]
  );

  /**
   * 在指定命令行终端（或默认终端）中打开文件夹
   */
  const openBookmarkInTerminal = useCallback(
    async (bookmark: FolderBookmark, terminalId?: string | null) => {
      const chosenId = terminalId ?? storeRef.current.defaultTerminal ?? terminals[0]?.id ?? null;
      try {
        await openInTerminal(bookmark.path, chosenId);
        setValidityMap((prev) => ({ ...prev, [bookmark.path]: true }));
        await markOpened(bookmark.id);
      } catch (error) {
        showNotice("error", error instanceof Error ? error.message : String(error));
      }
    },
    [markOpened, showNotice, terminals]
  );

  /**
   * 复制路径到剪贴板
   */
  const copyBookmarkPath = useCallback(
    async (path: string) => {
      try {
        await navigator.clipboard.writeText(path);
        showNotice("success", pick("Path copied to clipboard", "路径已复制到剪贴板"));
      } catch {
        showNotice(
          "error",
          pick("Failed to copy path. Please copy it manually.", "复制路径失败，请手动复制")
        );
      }
    },
    [pick, showNotice]
  );

  /**
   * 导出收藏配置为 JSON 备份
   */
  const handleExport = useCallback(async () => {
    const targetPath = await save({
      title: pick("Export Folder Bookmarks Backup", "导出文件夹收藏备份"),
      defaultPath: "mtototools-folder-bookmarks.json",
      filters: [{ name: pick("JSON Backup File", "JSON 备份文件"), extensions: ["json"] }]
    });
    if (!targetPath) return;

    try {
      await exportFolderBookmarks(storeRef.current, targetPath);
      showNotice("success", pick("Bookmarks exported successfully", "收藏配置已成功导出"));
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  }, [pick, showNotice]);

  /**
   * 从 JSON 备份导入（自动合并分类与按路径去重，不覆盖现有收藏）
   */
  const handleImport = useCallback(async () => {
    const selected = await open({
      multiple: false,
      title: pick(
        "Import Folder Bookmarks Backup (Auto Merge & Deduplicate)",
        "导入文件夹收藏备份（自动合并去重）"
      ),
      filters: [{ name: pick("JSON Backup File", "JSON 备份文件"), extensions: ["json"] }]
    });
    if (!selected || Array.isArray(selected)) return;

    try {
      const imported = await importFolderBookmarks(selected);
      const current = storeRef.current;

      // 合并分类：按名称（忽略大小写）映射到已有分类或新增
      const mergedCategories = [...current.categories];
      const categoryIdMap = new Map<string, string>();
      for (const incomingCat of imported.categories) {
        const existed = mergedCategories.find(
          (cat) => cat.name.toLowerCase() === incomingCat.name.trim().toLowerCase()
        );
        if (existed) {
          categoryIdMap.set(incomingCat.id, existed.id);
        } else {
          const newId = mergedCategories.some((cat) => cat.id === incomingCat.id)
            ? createId("cat")
            : incomingCat.id;
          categoryIdMap.set(incomingCat.id, newId);
          mergedCategories.push({
            ...incomingCat,
            id: newId,
            name: incomingCat.name.trim() || pick("Untitled Category", "未命名分类")
          });
        }
      }

      // 合并收藏：按规范化路径去重
      const existingPaths = new Set(current.bookmarks.map((item) => normalizePath(item.path)));
      const mergedBookmarks = [...current.bookmarks];
      let addedCount = 0;

      for (const incomingBm of imported.bookmarks) {
        const cleanPath = normalizePath(incomingBm.path);
        if (!cleanPath || existingPaths.has(cleanPath)) continue;
        existingPaths.add(cleanPath);
        const mappedCatId = incomingBm.categoryId
          ? categoryIdMap.get(incomingBm.categoryId) ?? null
          : null;
        mergedBookmarks.push({
          ...incomingBm,
          id: mergedBookmarks.some((item) => item.id === incomingBm.id)
            ? createId("bm")
            : incomingBm.id,
          path: cleanPath,
          categoryId: mappedCatId
        });
        addedCount += 1;
      }

      const nextStore: FolderBookmarksStore = {
        ...current,
        categories: mergedCategories,
        bookmarks: mergedBookmarks
      };
      const ok = await persistStore(nextStore);
      if (ok) {
        await refreshPathValidity(nextStore.bookmarks);
        showNotice(
          "success",
          pick(
            `Import completed: added ${addedCount} bookmark(s)`,
            `导入完成：新增 ${addedCount} 条收藏`
          )
        );
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  }, [persistStore, pick, refreshPathValidity, showNotice]);

  /**
   * 按分类、搜索词与排序方式计算可见收藏列表
   */
  const filterAndSortBookmarks = useCallback(
    (categoryFilter: CategoryFilterId, keyword: string, sortBy: BookmarkSortBy) => {
      const normalizedKeyword = keyword.trim().toLowerCase();

      const filtered = store.bookmarks.filter((item) => {
        if (categoryFilter === "pinned" && !item.pinned) return false;
        if (categoryFilter === "uncategorized" && item.categoryId !== null) return false;
        if (
          categoryFilter !== "all" &&
          categoryFilter !== "pinned" &&
          categoryFilter !== "uncategorized" &&
          item.categoryId !== categoryFilter
        ) {
          return false;
        }

        if (normalizedKeyword) {
          const hay = `${item.name} ${item.path} ${item.note}`.toLowerCase();
          if (!hay.includes(normalizedKeyword)) return false;
        }
        return true;
      });

      return [...filtered].sort((a, b) => {
        // 置顶项始终排在前面
        if (a.pinned !== b.pinned) {
          return a.pinned ? -1 : 1;
        }
        if (sortBy === "name") {
          return a.name.localeCompare(b.name, locale === "zh-CN" ? "zh-CN" : "en");
        }
        if (sortBy === "createdAt") {
          return b.createdAt.localeCompare(a.createdAt);
        }
        // 默认按最近打开倒序，未打开过的按创建时间倒序
        const timeA = a.lastOpenedAt ?? "";
        const timeB = b.lastOpenedAt ?? "";
        if (timeA !== timeB) {
          return timeB.localeCompare(timeA);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });
    },
    [locale, store.bookmarks]
  );

  const counts = useMemo(() => {
    const byCategory: Record<string, number> = {};
    let pinned = 0;
    let uncategorized = 0;
    let invalid = 0;

    for (const item of store.bookmarks) {
      if (item.pinned) pinned += 1;
      if (item.categoryId === null) {
        uncategorized += 1;
      } else {
        byCategory[item.categoryId] = (byCategory[item.categoryId] ?? 0) + 1;
      }
      if (validityMap[item.path] === false) {
        invalid += 1;
      }
    }

    return {
      all: store.bookmarks.length,
      pinned,
      uncategorized,
      invalid,
      byCategory
    };
  }, [store.bookmarks, validityMap]);

  const isBackingUp =
    backupProgress?.status === "scanning" || backupProgress?.status === "running";

  /**
   * 切换单条收藏的勾选状态
   */
  const toggleSelectBookmark = useCallback((bookmarkId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookmarkId)) {
        next.delete(bookmarkId);
      } else {
        next.add(bookmarkId);
      }
      return next;
    });
  }, []);

  /**
   * 全选 / 取消全选当前列表项
   */
  const toggleSelectAll = useCallback((bookmarkIds: string[]) => {
    setSelectedIds((prev) => {
      const allSelected = bookmarkIds.length > 0 && bookmarkIds.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allSelected) {
        for (const id of bookmarkIds) {
          next.delete(id);
        }
      } else {
        for (const id of bookmarkIds) {
          next.add(id);
        }
      }
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  /**
   * 选择并持久保存全局统一备份目录
   */
  const pickDefaultBackupDir = useCallback(async (): Promise<string | null> => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select Default Backup Directory", "选择全局统一备份目录")
    });
    if (!selected || Array.isArray(selected)) return null;
    const cleanDir = normalizePath(selected);
    const ok = await persistStore({
      ...storeRef.current,
      defaultBackupDir: cleanDir
    });
    if (ok) {
      showNotice(
        "success",
        pick(`Default backup directory set to: ${cleanDir}`, `已设置全局统一备份目录：${cleanDir}`)
      );
      return cleanDir;
    }
    return null;
  }, [persistStore, pick, showNotice]);

  /**
   * 切换并持久化「跳过常见缓存/依赖目录」开关
   */
  const toggleSkipCacheDirs = useCallback(
    async (nextValue: boolean) => {
      await persistStore({
        ...storeRef.current,
        skipCacheDirs: nextValue
      });
    },
    [persistStore]
  );

  /**
   * 更新或清空单条收藏的专属备份目录
   */
  const setBookmarkBackupDir = useCallback(
    async (bookmarkId: string, dir: string | null) => {
      const current = storeRef.current;
      const cleanDir = dir?.trim() ? normalizePath(dir) : null;
      await persistStore({
        ...current,
        bookmarks: current.bookmarks.map((item) =>
          item.id === bookmarkId ? { ...item, backupDir: cleanDir } : item
        )
      });
    },
    [persistStore]
  );

  /**
   * 单条文件夹一键备份：
   * 优先使用专属备份目录 -> 全局统一备份目录 -> 弹窗选择并自动记忆为专属目录。
   */
  const backupSingleBookmark = useCallback(
    async (bookmark: FolderBookmark, forcePickDir = false) => {
      if (isBackingUp) {
        showNotice(
          "info",
          pick(
            "A backup task is currently running. Please wait for it to finish.",
            "当前有备份任务正在进行，请稍候完成后再试"
          )
        );
        return;
      }

      let targetDir = forcePickDir
        ? null
        : bookmark.backupDir || storeRef.current.defaultBackupDir || null;

      if (!targetDir) {
        const selected = await open({
          directory: true,
          multiple: false,
          title: pick(
            `Select backup destination for "${bookmark.name}"`,
            `为「${bookmark.name}」选择备份目标位置`
          )
        });
        if (!selected || Array.isArray(selected)) return;
        targetDir = normalizePath(selected);
        await setBookmarkBackupDir(bookmark.id, targetDir);
      }

      const taskItem: BackupTaskItem = {
        bookmarkId: bookmark.id,
        bookmarkName: bookmark.name,
        sourcePath: bookmark.path,
        targetDir
      };

      try {
        handledJobIdRef.current = null;
        await startFolderBackup({
          mode: "single",
          items: [taskItem],
          skipCacheDirs: Boolean(storeRef.current.skipCacheDirs)
        });
      } catch (error) {
        showNotice("error", error instanceof Error ? error.message : String(error));
      }
    },
    [isBackingUp, pick, setBookmarkBackupDir, showNotice]
  );

  /**
   * 批量一键备份：将所有勾选的文件夹统一备份到「全局统一备份目录」
   */
  const backupSelectedBookmarks = useCallback(
    async (bookmarkIds: string[], forcePickDir = false) => {
      if (isBackingUp) {
        showNotice(
          "info",
          pick(
            "A backup task is currently running. Please wait for it to finish.",
            "当前有备份任务正在进行，请稍候完成后再试"
          )
        );
        return;
      }

      const idSet = new Set(bookmarkIds);
      const targets = storeRef.current.bookmarks.filter((item) => idSet.has(item.id));
      if (targets.length === 0) {
        showNotice(
          "info",
          pick(
            "Please select at least one folder to back up",
            "请先勾选至少一个要备份的文件夹"
          )
        );
        return;
      }

      let targetDir = forcePickDir ? null : storeRef.current.defaultBackupDir || null;
      if (!targetDir) {
        const picked = await pickDefaultBackupDir();
        if (!picked) return;
        targetDir = picked;
      }

      const taskItems: BackupTaskItem[] = targets.map((item) => ({
        bookmarkId: item.id,
        bookmarkName: item.name,
        sourcePath: item.path,
        targetDir: targetDir as string
      }));

      try {
        handledJobIdRef.current = null;
        await startFolderBackup({
          mode: "batch",
          items: taskItems,
          skipCacheDirs: Boolean(storeRef.current.skipCacheDirs)
        });
      } catch (error) {
        showNotice("error", error instanceof Error ? error.message : String(error));
      }
    },
    [isBackingUp, pick, pickDefaultBackupDir, showNotice]
  );

  /**
   * 取消当前正在运行的备份任务
   */
  const cancelCurrentBackup = useCallback(async () => {
    if (!backupProgress?.jobId) return;
    try {
      await cancelFolderBackup(backupProgress.jobId);
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  }, [backupProgress?.jobId, showNotice]);

  const dismissBackupProgress = useCallback(() => {
    setBackupProgress(null);
  }, []);

  /**
   * 打开备份目录或具体快照目录
   */
  const openBackupTarget = useCallback(
    async (path: string) => {
      try {
        await openPath(path);
      } catch (error) {
        showNotice("error", error instanceof Error ? error.message : String(error));
      }
    },
    [showNotice]
  );

  /**
   * 清空备份历史记录
   */
  const clearBackupHistory = useCallback(async () => {
    const ok = await persistStore({
      ...storeRef.current,
      backupHistory: []
    });
    if (ok) {
      showNotice("info", pick("Backup history cleared", "已清空备份历史记录"));
    }
  }, [persistStore, pick, showNotice]);

  return {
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
    refreshPathValidity: () => refreshPathValidity(storeRef.current.bookmarks),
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
  };
}
