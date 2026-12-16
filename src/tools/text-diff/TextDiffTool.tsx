import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  FileCode2,
  FileDown,
  FilePlus2,
  FolderOpen,
  FoldVertical,
  Rows2,
  Save,
  Trash2,
  WrapText,
  X
} from "lucide-react";
import { readTextFile, writeTextFile } from "../../lib/api";
import type { TextDiffLanguage, TextDiffViewMode } from "../../types";
import {
  CodeMirrorMergeEditor,
  type CodeMirrorMergeEditorHandle,
  type RevertDirection
} from "./CodeMirrorMergeEditor";
import {
  computeTextDiffStats,
  formatFileSize,
  generateUnifiedPatch
} from "./diffUtils";
import { LANGUAGE_OPTIONS, resolveEffectiveLanguage } from "./languageSupport";

interface TextDiffToolProps {
  /** 当前工具页是否处于可见激活状态（用于控制窗口级文件拖拽响应） */
  isActive: boolean;
}

interface PaneFileMeta {
  path: string | null;
  name: string;
  extension: string;
  encoding: string;
  lineEnding: string;
  sizeBytes: number | null;
  /** 最近一次载入或保存时的基线内容，用于判断是否处于未保存脏状态 */
  savedSnapshot: string;
}

type DiffSide = "left" | "right";

function createEmptyMeta(defaultName: string): PaneFileMeta {
  return {
    path: null,
    name: defaultName,
    extension: "",
    encoding: "UTF-8",
    lineEnding: "LF",
    sizeBytes: null,
    savedSnapshot: ""
  };
}

/**
 * 文本 / 文本文件差异比对工作台：
 * - 双栏原位编辑 + 实时差异高亮 + 块级采纳合并
 * - 支持并排 / 行内切换、忽略空白/大小写/换行符、未变更行折叠与差异跳转
 * - 支持本地文本文件读取（≤10MB、二进制拦截、UTF-8/GBK 识别）、保存回原文件与另存为
 */
export function TextDiffTool({ isActive }: TextDiffToolProps) {
  const [leftText, setLeftText] = useState("");
  const [rightText, setRightText] = useState("");
  const [leftMeta, setLeftMeta] = useState<PaneFileMeta>(() =>
    createEmptyMeta("左侧文本（原始）")
  );
  const [rightMeta, setRightMeta] = useState<PaneFileMeta>(() =>
    createEmptyMeta("右侧文本（修改后）")
  );

  // 仅当外部动作（打开文件、交换、清空）替换文本时递增，驱动 CodeMirror 同步文档
  const [externalSyncVersion, setExternalSyncVersion] = useState(0);

  // 视图与比对配置
  const [viewMode, setViewMode] = useState<TextDiffViewMode>("split");
  const [revertDirection, setRevertDirection] = useState<RevertDirection>("a-to-b");
  const [language, setLanguage] = useState<TextDiffLanguage>("auto");
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [ignoreBlankLines, setIgnoreBlankLines] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [ignoreLineEndings, setIgnoreLineEndings] = useState(true);
  const [collapseUnchanged, setCollapseUnchanged] = useState(false);
  const [wordWrap, setWordWrap] = useState(false);
  const [showWhitespace, setShowWhitespace] = useState(true);

  // 交互反馈状态
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<DiffSide | "both" | null>(null);

  const editorRef = useRef<CodeMirrorMergeEditorHandle | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const effectiveLanguage = useMemo(
    () => resolveEffectiveLanguage(language, leftMeta.extension, rightMeta.extension),
    [language, leftMeta.extension, rightMeta.extension]
  );

  const diffStats = useMemo(
    () =>
      computeTextDiffStats(
        leftText,
        rightText,
        leftMeta.lineEnding,
        rightMeta.lineEnding,
        {
          ignoreWhitespace,
          ignoreBlankLines,
          ignoreCase,
          ignoreLineEndings
        }
      ),
    [
      leftText,
      rightText,
      leftMeta.lineEnding,
      rightMeta.lineEnding,
      ignoreWhitespace,
      ignoreBlankLines,
      ignoreCase,
      ignoreLineEndings
    ]
  );

  const onlyLineEndingDiffers = useMemo(() => {
    if (ignoreLineEndings) {
      return false;
    }
    if (leftMeta.lineEnding === rightMeta.lineEnding) {
      return false;
    }
    return leftText.replace(/\r\n/g, "\n") === rightText.replace(/\r\n/g, "\n");
  }, [ignoreLineEndings, leftMeta.lineEnding, rightMeta.lineEnding, leftText, rightText]);

  const leftDirty = leftText !== leftMeta.savedSnapshot;
  const rightDirty = rightText !== rightMeta.savedSnapshot;

  /**
   * 通过 Rust 命令安全读取本地文本文件并载入指定栏位
   */
  const loadFileIntoSide = useCallback(
    async (side: DiffSide, filePath: string) => {
      try {
        setErrorMessage(null);
        const result = await readTextFile(filePath);
        // 编辑器内部统一以 LF 处理，原始换行符保存在 meta 中供比对与写回使用
        const normalizedContent = result.content.replace(/\r\n/g, "\n");
        const meta: PaneFileMeta = {
          path: result.path,
          name: result.name,
          extension: result.extension,
          encoding: result.encoding,
          lineEnding: result.lineEnding,
          sizeBytes: result.sizeBytes,
          savedSnapshot: normalizedContent
        };

        if (side === "left") {
          setLeftText(normalizedContent);
          setLeftMeta(meta);
        } else {
          setRightText(normalizedContent);
          setRightMeta(meta);
        }
        setExternalSyncVersion((v) => v + 1);
        showToast(`已载入${side === "left" ? "左侧" : "右侧"}：${result.name}`);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast]
  );

  const handleOpenFileDialog = useCallback(
    async (side: DiffSide) => {
      try {
        const selected = await open({
          multiple: false,
          directory: false,
          title: side === "left" ? "选择左侧（原始）文本文件" : "选择右侧（修改后）文本文件"
        });
        if (typeof selected === "string" && selected) {
          await loadFileIntoSide(side, selected);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [loadFileIntoSide]
  );

  /**
   * 保存到原文件（仅当已关联本地路径时调用）
   */
  const handleSaveSide = useCallback(
    async (side: DiffSide) => {
      const meta = side === "left" ? leftMeta : rightMeta;
      const content = side === "left" ? leftText : rightText;
      if (!meta.path) {
        return;
      }

      try {
        setErrorMessage(null);
        const saved = await writeTextFile({
          path: meta.path,
          content,
          encoding: meta.encoding,
          lineEnding: meta.lineEnding
        });

        const updatedMeta: PaneFileMeta = {
          ...meta,
          name: saved.name,
          sizeBytes: saved.sizeBytes,
          encoding: saved.encoding,
          lineEnding: saved.lineEnding,
          savedSnapshot: content
        };

        if (side === "left") {
          setLeftMeta(updatedMeta);
        } else {
          setRightMeta(updatedMeta);
        }
        showToast(`已保存：${saved.name}`);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [leftMeta, rightMeta, leftText, rightText, showToast]
  );

  /**
   * 另存为本地文本文件，并更新当前栏位的关联路径与基线快照
   */
  const handleSaveAsSide = useCallback(
    async (side: DiffSide) => {
      const meta = side === "left" ? leftMeta : rightMeta;
      const content = side === "left" ? leftText : rightText;

      try {
        setErrorMessage(null);
        const targetPath = await save({
          title: side === "left" ? "左侧文本另存为" : "右侧文本另存为",
          defaultPath: meta.path ?? `${side === "left" ? "left" : "right"}.txt`
        });
        if (!targetPath) {
          return;
        }

        const saved = await writeTextFile({
          path: targetPath,
          content,
          encoding: meta.encoding,
          lineEnding: meta.lineEnding
        });

        const extMatch = saved.name.includes(".")
          ? saved.name.split(".").pop()?.toLowerCase() ?? ""
          : "";

        const updatedMeta: PaneFileMeta = {
          path: saved.path,
          name: saved.name,
          extension: extMatch,
          encoding: saved.encoding,
          lineEnding: saved.lineEnding,
          sizeBytes: saved.sizeBytes,
          savedSnapshot: content
        };

        if (side === "left") {
          setLeftMeta(updatedMeta);
        } else {
          setRightMeta(updatedMeta);
        }
        showToast(`已另存为：${saved.name}`);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [leftMeta, rightMeta, leftText, rightText, showToast]
  );

  const handleCopySide = useCallback(
    async (side: DiffSide) => {
      const content = side === "left" ? leftText : rightText;
      try {
        await navigator.clipboard.writeText(content);
        showToast(`已复制${side === "left" ? "左侧" : "右侧"}全文`);
      } catch {
        setErrorMessage("写入剪贴板失败，请检查系统剪贴板权限");
      }
    },
    [leftText, rightText, showToast]
  );

  const handleCopyUnifiedPatch = useCallback(async () => {
    try {
      const patch = generateUnifiedPatch({
        leftLabel: leftMeta.path ?? leftMeta.name,
        rightLabel: rightMeta.path ?? rightMeta.name,
        leftText,
        rightText,
        leftLineEnding: leftMeta.lineEnding,
        rightLineEnding: rightMeta.lineEnding,
        flags: {
          ignoreWhitespace,
          ignoreBlankLines,
          ignoreCase,
          ignoreLineEndings
        }
      });
      await navigator.clipboard.writeText(patch);
      showToast("已复制标准 Unified Diff (.patch)");
    } catch {
      setErrorMessage("复制 Unified Diff 失败，请检查剪贴板权限");
    }
  }, [
    leftMeta.path,
    leftMeta.name,
    leftMeta.lineEnding,
    rightMeta.path,
    rightMeta.name,
    rightMeta.lineEnding,
    leftText,
    rightText,
    ignoreWhitespace,
    ignoreBlankLines,
    ignoreCase,
    ignoreLineEndings,
    showToast
  ]);

  const handleSwapSides = useCallback(() => {
    setLeftText(rightText);
    setRightText(leftText);
    setLeftMeta(rightMeta);
    setRightMeta(leftMeta);
    setExternalSyncVersion((v) => v + 1);
    showToast("已交换左右内容");
  }, [leftText, rightText, leftMeta, rightMeta, showToast]);

  const handleClearSide = useCallback(
    (side: DiffSide) => {
      if (side === "left") {
        setLeftText("");
        setLeftMeta(createEmptyMeta("左侧文本（原始）"));
      } else {
        setRightText("");
        setRightMeta(createEmptyMeta("右侧文本（修改后）"));
      }
      setExternalSyncVersion((v) => v + 1);
    },
    []
  );

  const handleClearAll = useCallback(() => {
    setLeftText("");
    setRightText("");
    setLeftMeta(createEmptyMeta("左侧文本（原始）"));
    setRightMeta(createEmptyMeta("右侧文本（修改后）"));
    setErrorMessage(null);
    setExternalSyncVersion((v) => v + 1);
    showToast("已清空双栏内容");
  }, [showToast]);

  // 监听 Tauri 窗口级文件拖拽事件：仅在当前工具页激活时响应
  useEffect(() => {
    if (!isActive) {
      setDragTarget(null);
      return;
    }

    let unlisten: (() => void) | null = null;
    let cancelled = false;

    const resolveDropSide = (x: number): DiffSide => {
      const rect = workspaceRef.current?.getBoundingClientRect();
      if (!rect) {
        return "left";
      }
      const centerX = rect.left + rect.width / 2;
      return x >= centerX ? "right" : "left";
    };

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (cancelled) {
          return;
        }
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          const paths = "paths" in payload ? payload.paths : [];
          if (paths.length >= 2) {
            setDragTarget("both");
          } else {
            setDragTarget(resolveDropSide(payload.position.x));
          }
          return;
        }
        if (payload.type === "leave") {
          setDragTarget(null);
          return;
        }
        if (payload.type === "drop") {
          setDragTarget(null);
          const paths = payload.paths ?? [];
          if (paths.length >= 2) {
            void loadFileIntoSide("left", paths[0]);
            void loadFileIntoSide("right", paths[1]);
          } else if (paths.length === 1) {
            const targetSide = resolveDropSide(payload.position.x);
            void loadFileIntoSide(targetSide, paths[0]);
          }
        }
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // 非 Tauri 浏览器预览环境下忽略拖拽监听注册失败
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [isActive, loadFileIntoSide]);

  return (
    <div className="tool-page text-diff-page">
      <header className="tool-header">
        <div>
          <h1 className="tool-title">文本差异比对</h1>
          <p className="tool-subtitle">
            支持双栏原位编辑、实时字符级高亮、块级采纳合并，以及本地 UTF-8 / GBK 文件读写与 Unified Diff 复制
          </p>
        </div>

        <div className="text-diff-header-actions">
          <div className="segmented-control" role="tablist" aria-label="视图模式">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "split"}
              className={`segmented-item ${viewMode === "split" ? "active" : ""}`}
              onClick={() => setViewMode("split")}
            >
              <Columns2 size={14} />
              <span>并排视图</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "unified"}
              className={`segmented-item ${viewMode === "unified" ? "active" : ""}`}
              onClick={() => setViewMode("unified")}
            >
              <Rows2 size={14} />
              <span>行内视图</span>
            </button>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleSwapSides}
            title="交换左右两侧文本与文件关联"
          >
            <ArrowLeftRight size={15} />
            <span>左右交换</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleCopyUnifiedPatch}
            title="复制标准 Unified Diff (.patch) 文本"
          >
            <Copy size={15} />
            <span>复制 Patch</span>
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleClearAll}
            title="清空左右两侧内容"
          >
            <Trash2 size={15} />
            <span>清空</span>
          </button>
        </div>
      </header>

      {/* 比对选项与差异统计导航条 */}
      <section className="text-diff-toolbar" aria-label="比对规则与差异导航">
        <div className="text-diff-toolbar-left">
          <label className="text-diff-select-wrap" title="语法高亮语言">
            <FileCode2 size={14} />
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as TextDiffLanguage)}
              aria-label="语法高亮语言"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value === "auto"
                    ? `自动 (${LANGUAGE_OPTIONS.find((item) => item.value === effectiveLanguage)?.label ?? "纯文本"})`
                    : opt.label}
                </option>
              ))}
            </select>
          </label>

          {viewMode === "split" && (
            <button
              type="button"
              className="diff-toggle-chip active"
              onClick={() =>
                setRevertDirection((prev) => (prev === "a-to-b" ? "b-to-a" : "a-to-b"))
              }
              title="切换中间差异块采纳箭头的方向"
            >
              <span>采纳方向：{revertDirection === "a-to-b" ? "左 → 右" : "右 → 左"}</span>
            </button>
          )}

          <button
            type="button"
            className={`diff-toggle-chip ${ignoreWhitespace ? "active" : ""}`}
            onClick={() => setIgnoreWhitespace((v) => !v)}
            title="忽略行内空格与 Tab 缩进差异"
          >
            忽略空白
          </button>

          <button
            type="button"
            className={`diff-toggle-chip ${ignoreBlankLines ? "active" : ""}`}
            onClick={() => setIgnoreBlankLines((v) => !v)}
            title="忽略纯空行的增删差异"
          >
            忽略空行
          </button>

          <button
            type="button"
            className={`diff-toggle-chip ${ignoreCase ? "active" : ""}`}
            onClick={() => setIgnoreCase((v) => !v)}
          >
            忽略大小写
          </button>

          <button
            type="button"
            className={`diff-toggle-chip ${ignoreLineEndings ? "active" : ""}`}
            onClick={() => setIgnoreLineEndings((v) => !v)}
          >
            忽略换行符
          </button>

          <button
            type="button"
            className={`diff-toggle-chip ${showWhitespace ? "active" : ""}`}
            onClick={() => setShowWhitespace((v) => !v)}
            title="可视化显示空格与 Tab 符号，便于辨别缩进差异"
          >
            显示空白
          </button>

          <button
            type="button"
            className={`diff-toggle-chip ${collapseUnchanged ? "active" : ""}`}
            onClick={() => setCollapseUnchanged((v) => !v)}
            title="折叠未变更上下文行，仅聚焦差异区域"
          >
            <FoldVertical size={13} />
            <span>仅看差异</span>
          </button>

          <button
            type="button"
            className={`diff-toggle-chip ${wordWrap ? "active" : ""}`}
            onClick={() => setWordWrap((v) => !v)}
          >
            <WrapText size={13} />
            <span>自动换行</span>
          </button>
        </div>

        <div className="text-diff-toolbar-right">
          {diffStats.isIdentical ? (
            <span className="diff-stat-pill identical">
              <CheckCircle2 size={14} />
              <span>内容完全一致</span>
            </span>
          ) : (
            <div className="diff-stat-group">
              <span className="diff-stat-pill chunks">{diffStats.chunkCount} 处差异</span>
              <span className="diff-stat-pill added">+{diffStats.addedLines}</span>
              <span className="diff-stat-pill removed">-{diffStats.removedLines}</span>
            </div>
          )}

          {onlyLineEndingDiffers && (
            <span className="diff-stat-pill warn">
              仅换行符不同（左 {leftMeta.lineEnding} / 右 {rightMeta.lineEnding}）
            </span>
          )}

          <div className="diff-nav-buttons">
            <button
              type="button"
              className="btn-icon"
              onClick={() => editorRef.current?.goToPrevDiff()}
              disabled={diffStats.isIdentical}
              title="跳转到上一处差异"
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={() => editorRef.current?.goToNextDiff()}
              disabled={diffStats.isIdentical}
              title="跳转到下一处差异"
            >
              <ArrowDown size={15} />
            </button>
          </div>
        </div>
      </section>

      {errorMessage && (
        <div className="text-diff-banner error" role="alert">
          <AlertCircle size={16} />
          <span>{errorMessage}</span>
          <button
            type="button"
            className="text-diff-banner-close"
            onClick={() => setErrorMessage(null)}
            aria-label="关闭提示"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {toastMessage && (
        <div className="text-diff-toast" role="status">
          <Check size={14} />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 主比对容器：栏头 + CodeMirror 6 合并视图 + 拖拽浮层 */}
      <section className="text-diff-workspace" ref={workspaceRef}>
        <div className="text-diff-pane-headers">
          {/* 左侧文件栏头 */}
          <div className="text-diff-pane-header">
            <div className="text-diff-pane-info">
              <span className="pane-role-tag left">原始 / 左</span>
              <span
                className="pane-file-name"
                title={leftMeta.path ?? leftMeta.name}
              >
                {leftMeta.name}
                {leftDirty && <span className="pane-dirty-dot" title="有未保存的修改">*</span>}
              </span>
              <span className="pane-meta-badge">{leftMeta.encoding}</span>
              <span className="pane-meta-badge">{leftMeta.lineEnding}</span>
              {leftMeta.sizeBytes !== null && (
                <span className="pane-meta-badge">{formatFileSize(leftMeta.sizeBytes)}</span>
              )}
            </div>
            <div className="text-diff-pane-actions">
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleOpenFileDialog("left")}
                title="打开本地文件到左侧"
              >
                <FolderOpen size={13} />
                <span>打开</span>
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleCopySide("left")}
                title="复制左侧文本"
              >
                <Copy size={13} />
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleSaveSide("left")}
                disabled={!leftMeta.path || !leftDirty}
                title={leftMeta.path ? "保存到原文件" : "请先打开文件或使用另存为"}
              >
                <Save size={13} />
                <span>保存</span>
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleSaveAsSide("left")}
                title="左侧内容另存为"
              >
                <FileDown size={13} />
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => handleClearSide("left")}
                title="清空左侧"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {/* 右侧文件栏头 */}
          <div className="text-diff-pane-header">
            <div className="text-diff-pane-info">
              <span className="pane-role-tag right">目标 / 右</span>
              <span
                className="pane-file-name"
                title={rightMeta.path ?? rightMeta.name}
              >
                {rightMeta.name}
                {rightDirty && <span className="pane-dirty-dot" title="有未保存的修改">*</span>}
              </span>
              <span className="pane-meta-badge">{rightMeta.encoding}</span>
              <span className="pane-meta-badge">{rightMeta.lineEnding}</span>
              {rightMeta.sizeBytes !== null && (
                <span className="pane-meta-badge">{formatFileSize(rightMeta.sizeBytes)}</span>
              )}
            </div>
            <div className="text-diff-pane-actions">
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleOpenFileDialog("right")}
                title="打开本地文件到右侧"
              >
                <FolderOpen size={13} />
                <span>打开</span>
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleCopySide("right")}
                title="复制右侧文本"
              >
                <Copy size={13} />
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleSaveSide("right")}
                disabled={!rightMeta.path || !rightDirty}
                title={rightMeta.path ? "保存到原文件" : "请先打开文件或使用另存为"}
              >
                <Save size={13} />
                <span>保存</span>
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => void handleSaveAsSide("right")}
                title="右侧内容另存为"
              >
                <FileDown size={13} />
              </button>
              <button
                type="button"
                className="pane-action-btn"
                onClick={() => handleClearSide("right")}
                title="清空右侧"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        </div>

        <div className="text-diff-editor-shell">
          <CodeMirrorMergeEditor
            ref={editorRef}
            leftText={leftText}
            rightText={rightText}
            externalSyncVersion={externalSyncVersion}
            viewMode={viewMode}
            revertDirection={revertDirection}
            language={effectiveLanguage}
            ignoreWhitespace={ignoreWhitespace}
            ignoreBlankLines={ignoreBlankLines}
            ignoreCase={ignoreCase}
            ignoreLineEndings={ignoreLineEndings}
            collapseUnchanged={collapseUnchanged}
            wordWrap={wordWrap}
            showWhitespace={showWhitespace}
            onChangeLeft={setLeftText}
            onChangeRight={setRightText}
          />
        </div>

        {/* 拖拽文件浮层反馈 */}
        {dragTarget && (
          <div className="text-diff-drop-overlay" aria-hidden="true">
            {dragTarget === "both" ? (
              <div className="drop-zone active full">
                <FilePlus2 size={28} />
                <span>松开鼠标，自动将两个文件分别载入左侧与右侧</span>
              </div>
            ) : (
              <>
                <div className={`drop-zone ${dragTarget === "left" ? "active" : ""}`}>
                  <FilePlus2 size={24} />
                  <span>松开以载入左侧（原始）</span>
                </div>
                <div className={`drop-zone ${dragTarget === "right" ? "active" : ""}`}>
                  <FilePlus2 size={24} />
                  <span>松开以载入右侧（修改后）</span>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
