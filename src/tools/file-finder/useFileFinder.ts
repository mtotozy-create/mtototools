import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import {
  getFinderPresets,
  moveToTrash,
  openPath,
  quickLookFile,
  revealInFinder,
  searchFiles
} from "../../lib/api";
import type {
  FileModifiedFilter,
  FileSearchCategory,
  FileSearchItem,
  FileSearchResponse,
  FileSearchScope,
  FileSizeFilter,
  FileSortBy,
  FileSortOrder,
  FinderPresets
} from "../../types";

export interface FileFinderFilters {
  query: string;
  scope: FileSearchScope;
  customDir: string;
  category: FileSearchCategory;
  sizeFilter: FileSizeFilter;
  modifiedFilter: FileModifiedFilter;
  useRegex: boolean;
  includeHidden: boolean;
  sortBy: FileSortBy;
  sortOrder: FileSortOrder;
}

const DEFAULT_FILTERS: FileFinderFilters = {
  query: "",
  scope: "home",
  customDir: "",
  category: "all",
  sizeFilter: "any",
  modifiedFilter: "any",
  useRegex: false,
  includeHidden: false,
  sortBy: "relevance",
  sortOrder: "desc"
};

/**
 * 极速文件查找核心业务 Hook：
 * 负责搜索防抖、请求去重、结果选择与系统文件操作（打开、定位、QuickLook、移至废纸篓）。
 */
export function useFileFinder() {
  const { pick } = useI18n();
  const [filters, setFilters] = useState<FileFinderFilters>(DEFAULT_FILTERS);
  const [presets, setPresets] = useState<FinderPresets | null>(null);
  const [response, setResponse] = useState<FileSearchResponse | null>(null);
  const [items, setItems] = useState<FileSearchItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());

  const requestSeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    getFinderPresets()
      .then((res) => setPresets(res))
      .catch(() => {
        // 预设路径读取失败不阻塞主流程
      });
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const updateFilter = useCallback(
    <K extends keyof FileFinderFilters>(key: K, value: FileFinderFilters[K]) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const resetFilters = useCallback(() => {
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      scope: prev.scope,
      customDir: prev.customDir
    }));
  }, []);

  const toggleSort = useCallback((field: FileSortBy) => {
    setFilters((prev) => {
      if (prev.sortBy === field) {
        return { ...prev, sortOrder: prev.sortOrder === "desc" ? "asc" : "desc" };
      }
      return {
        ...prev,
        sortBy: field,
        sortOrder: field === "name" ? "asc" : "desc"
      };
    });
  }, []);

  const executeSearch = useCallback(async (currentFilters: FileFinderFilters) => {
    const hasCondition =
      currentFilters.query.trim().length > 0 ||
      currentFilters.category !== "all" ||
      currentFilters.sizeFilter !== "any" ||
      currentFilters.modifiedFilter !== "any";

    if (!hasCondition) {
      requestSeqRef.current += 1;
      setIsSearching(false);
      setErrorMessage(null);
      setResponse(null);
      setItems([]);
      setActiveIndex(-1);
      setSelectedPaths(new Set());
      return;
    }

    if (currentFilters.scope === "custom" && !currentFilters.customDir.trim()) {
      setIsSearching(false);
      setErrorMessage(
        pick(
          'Please click "Choose Folder" to specify a custom search path',
          "请先点击「选择目录」指定自定义搜索路径"
        )
      );
      setItems([]);
      return;
    }

    const seq = ++requestSeqRef.current;
    setIsSearching(true);
    setErrorMessage(null);

    try {
      const res = await searchFiles({
        query: currentFilters.query,
        scope: currentFilters.scope,
        customDir: currentFilters.customDir.trim() ? currentFilters.customDir.trim() : null,
        category: currentFilters.category,
        sizeFilter: currentFilters.sizeFilter,
        modifiedFilter: currentFilters.modifiedFilter,
        useRegex: currentFilters.useRegex,
        includeHidden: currentFilters.includeHidden,
        sortBy: currentFilters.sortBy,
        sortOrder: currentFilters.sortOrder,
        limit: 800
      });

      // 丢弃已被新请求覆盖或被后端取消的过期响应
      if (seq !== requestSeqRef.current || res.cancelled) {
        return;
      }

      setResponse(res);
      setItems(res.items);
      setActiveIndex(res.items.length > 0 ? 0 : -1);
      setSelectedPaths(new Set());
    } catch (error) {
      if (seq !== requestSeqRef.current) {
        return;
      }
      setErrorMessage(error instanceof Error ? error.message : String(error));
      setItems([]);
      setActiveIndex(-1);
    } finally {
      if (seq === requestSeqRef.current) {
        setIsSearching(false);
      }
    }
  }, [pick]);

  // 搜索条件变更时防抖 150ms 自动检索
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void executeSearch(filters);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [filters, executeSearch]);

  const toggleSelectPath = useCallback((path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedPaths((prev) => {
      if (items.length === 0) {
        return new Set();
      }
      if (prev.size === items.length) {
        return new Set();
      }
      return new Set(items.map((item) => item.path));
    });
  }, [items]);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
  }, []);

  const handleOpenItem = useCallback(
    async (item: FileSearchItem) => {
      try {
        await openPath(item.path);
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error));
      }
    },
    [showToast]
  );

  const handleRevealItem = useCallback(
    async (item: FileSearchItem) => {
      try {
        await revealInFinder(item.path);
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error));
      }
    },
    [showToast]
  );

  const handleQuickLookItem = useCallback(
    async (item: FileSearchItem) => {
      try {
        await quickLookFile(item.path);
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error));
      }
    },
    [showToast]
  );

  const handleCopyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(pick(`Copied ${label}`, `已复制${label}`));
      } catch {
        showToast(
          pick(
            `Failed to copy ${label}, please check clipboard permissions`,
            `复制${label}失败，请检查剪贴板权限`
          )
        );
      }
    },
    [showToast, pick]
  );

  const handleTrashPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) {
        return;
      }
      try {
        const res = await moveToTrash(paths);
        if (res.trashedCount > 0) {
          const failedSet = new Set(res.failed.map((f) => f.split(":")[0]));
          const removedSet = new Set(paths.filter((p) => !failedSet.has(p)));
          setItems((prev) => prev.filter((item) => !removedSet.has(item.path)));
          setSelectedPaths((prev) => {
            const next = new Set(prev);
            removedSet.forEach((p) => next.delete(p));
            return next;
          });
          showToast(
            res.failed.length > 0
              ? pick(
                  `Moved ${res.trashedCount} item(s) to Trash, ${res.failed.length} failed`,
                  `已将 ${res.trashedCount} 项移至废纸篓，${res.failed.length} 项失败`
                )
              : pick(
                  `Safely moved ${res.trashedCount} item(s) to Trash`,
                  `已将 ${res.trashedCount} 项安全移至废纸篓`
                )
          );
        } else if (res.failed.length > 0) {
          showToast(
            pick(
              `Failed to move to Trash: ${res.failed[0]}`,
              `移至废纸篓失败：${res.failed[0]}`
            )
          );
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error));
      }
    },
    [showToast, pick]
  );

  const refreshSearch = useCallback(() => {
    void executeSearch(filters);
  }, [executeSearch, filters]);

  return {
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
  };
}
