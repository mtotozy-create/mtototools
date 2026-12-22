import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting
} from "@codemirror/language";
import {
  MergeView,
  getOriginalDoc,
  goToNextChunk,
  goToPreviousChunk,
  unifiedMergeView
} from "@codemirror/merge";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightWhitespace,
  keymap,
  lineNumbers,
  placeholder,
  rectangularSelection
} from "@codemirror/view";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { useI18n } from "../../i18n";
import type { TextDiffLanguage, TextDiffViewMode } from "../../types";
import { buildCodeMirrorDiffConfig } from "./diffUtils";
import { getLanguageExtension } from "./languageSupport";

export type RevertDirection = "a-to-b" | "b-to-a";

export interface CodeMirrorMergeEditorHandle {
  /** 跳转到下一处差异块 */
  goToNextDiff: () => void;
  /** 跳转到上一处差异块 */
  goToPrevDiff: () => void;
}

interface CodeMirrorMergeEditorProps {
  leftText: string;
  rightText: string;
  /** 仅当外部动作（如打开文件、交换、清空）替换文本时递增，避免日常打字触发重建 */
  externalSyncVersion: number;
  viewMode: TextDiffViewMode;
  revertDirection: RevertDirection;
  language: Exclude<TextDiffLanguage, "auto">;
  ignoreWhitespace: boolean;
  ignoreBlankLines: boolean;
  ignoreCase: boolean;
  ignoreLineEndings: boolean;
  collapseUnchanged: boolean;
  wordWrap: boolean;
  showWhitespace: boolean;
  onChangeLeft: (value: string) => void;
  onChangeRight: (value: string) => void;
}

/**
 * 浅色工作台主题，与 mtototools 整体视觉保持一致
 */
const LIGHT_DIFF_THEME = EditorView.theme({
  "&": {
    fontSize: "13px",
    fontFamily:
      'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    backgroundColor: "#ffffff",
    color: "#0f172a"
  },
  ".cm-content": {
    padding: "10px 0",
    lineHeight: "1.6"
  },
  ".cm-gutters": {
    backgroundColor: "#f8fafc",
    color: "#94a3b8",
    borderRight: "1px solid #e2e8f0",
    userSelect: "none"
  },
  ".cm-activeLineGutter": {
    backgroundColor: "#eff6ff",
    color: "#2563eb"
  },
  ".cm-activeLine": {
    backgroundColor: "rgba(37, 99, 235, 0.04)"
  },
  "&.cm-focused": {
    outline: "none"
  },
  ".cm-selectionBackground, ::selection": {
    backgroundColor: "rgba(37, 99, 235, 0.18) !important"
  }
});

/**
 * 构建单个编辑器共用的基础编辑扩展
 */
function buildBaseExtensions(
  language: Exclude<TextDiffLanguage, "auto">,
  wordWrap: boolean,
  showWhitespace: boolean,
  placeholderText: string
): Extension[] {
  const extensions: Extension[] = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    bracketMatching(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
    placeholder(placeholderText),
    LIGHT_DIFF_THEME,
    ...getLanguageExtension(language)
  ];

  if (showWhitespace) {
    extensions.push(highlightWhitespace());
  }
  if (wordWrap) {
    extensions.push(EditorView.lineWrapping);
  }
  return extensions;
}

/**
 * 封装 CodeMirror 6 MergeView（并排双栏）与 unifiedMergeView（行内视图）：
 * - 左右两栏均支持原位手工编辑、实时高亮与块级采纳合并
 * - 通过 ref 暴露上一处 / 下一处差异跳转命令
 */
export const CodeMirrorMergeEditor = forwardRef<
  CodeMirrorMergeEditorHandle,
  CodeMirrorMergeEditorProps
>(function CodeMirrorMergeEditor(
  {
    leftText,
    rightText,
    externalSyncVersion,
    viewMode,
    revertDirection,
    language,
    ignoreWhitespace,
    ignoreBlankLines,
    ignoreCase,
    ignoreLineEndings,
    collapseUnchanged,
    wordWrap,
    showWhitespace,
    onChangeLeft,
    onChangeRight
  },
  ref
) {
  const { pick } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mergeViewRef = useRef<MergeView | null>(null);
  const unifiedViewRef = useRef<EditorView | null>(null);

  // 保存最新文本与回调，避免在配置重建或监听回调中捕获过期闭包
  const latestLeftRef = useRef(leftText);
  const latestRightRef = useRef(rightText);
  const onChangeLeftRef = useRef(onChangeLeft);
  const onChangeRightRef = useRef(onChangeRight);

  latestLeftRef.current = leftText;
  latestRightRef.current = rightText;
  onChangeLeftRef.current = onChangeLeft;
  onChangeRightRef.current = onChangeRight;

  const diffConfig = useMemo(
    () =>
      buildCodeMirrorDiffConfig({
        ignoreWhitespace,
        ignoreBlankLines,
        ignoreCase,
        ignoreLineEndings
      }),
    [ignoreWhitespace, ignoreBlankLines, ignoreCase, ignoreLineEndings]
  );

  useImperativeHandle(
    ref,
    () => ({
      goToNextDiff() {
        if (viewMode === "split" && mergeViewRef.current) {
          const targetView = mergeViewRef.current.a.hasFocus
            ? mergeViewRef.current.a
            : mergeViewRef.current.b;
          goToNextChunk(targetView);
          targetView.focus();
          return;
        }
        if (viewMode === "unified" && unifiedViewRef.current) {
          goToNextChunk(unifiedViewRef.current);
          unifiedViewRef.current.focus();
        }
      },
      goToPrevDiff() {
        if (viewMode === "split" && mergeViewRef.current) {
          const targetView = mergeViewRef.current.a.hasFocus
            ? mergeViewRef.current.a
            : mergeViewRef.current.b;
          goToPreviousChunk(targetView);
          targetView.focus();
          return;
        }
        if (viewMode === "unified" && unifiedViewRef.current) {
          goToPreviousChunk(unifiedViewRef.current);
          unifiedViewRef.current.focus();
        }
      }
    }),
    [viewMode]
  );

  // 当视图模式、比对选项、语言或外部文本替换版本变化时，构建/重建编辑器实例
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    container.innerHTML = "";
    mergeViewRef.current?.destroy();
    mergeViewRef.current = null;
    unifiedViewRef.current?.destroy();
    unifiedViewRef.current = null;

    const collapseConfig = collapseUnchanged ? { margin: 3, minSize: 4 } : undefined;

    if (viewMode === "split") {
      const leftExtensions: Extension[] = [
        ...buildBaseExtensions(
          language,
          wordWrap,
          showWhitespace,
          pick(
            "Paste or type left (original) text here, or drop a file into the left pane...",
            "在此粘贴或输入左侧（原始）文本，或将文件拖入左栏..."
          )
        ),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) {
            return;
          }
          const next = update.state.doc.toString();
          latestLeftRef.current = next;
          onChangeLeftRef.current(next);
        })
      ];

      const rightExtensions: Extension[] = [
        ...buildBaseExtensions(
          language,
          wordWrap,
          showWhitespace,
          pick(
            "Paste or type right (modified) text here, or drop a file into the right pane...",
            "在此粘贴或输入右侧（修改后）文本，或将文件拖入右栏..."
          )
        ),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) {
            return;
          }
          const next = update.state.doc.toString();
          latestRightRef.current = next;
          onChangeRightRef.current(next);
        })
      ];

      const view = new MergeView({
        parent: container,
        a: {
          doc: latestLeftRef.current,
          extensions: leftExtensions
        },
        b: {
          doc: latestRightRef.current,
          extensions: rightExtensions
        },
        orientation: "a-b",
        revertControls: revertDirection,
        highlightChanges: true,
        gutter: true,
        collapseUnchanged: collapseConfig,
        diffConfig
      });

      mergeViewRef.current = view;
    } else {
      let lastKnownOriginal = latestLeftRef.current;

      const unifiedExtensions: Extension[] = [
        ...buildBaseExtensions(
          language,
          wordWrap,
          showWhitespace,
          pick(
            "Edit right (target) text here; red deleted blocks above are from the original left text...",
            "在此编辑右侧（目标）文本，上方红色删除块为左侧原文..."
          )
        ),
        ...unifiedMergeView({
          original: latestLeftRef.current,
          highlightChanges: true,
          gutter: true,
          allowInlineDiffs: true,
          collapseUnchanged: collapseConfig,
          diffConfig,
          mergeControls: (type, action) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = `cm-unified-merge-btn ${type}`;
            button.textContent =
              type === "accept" ? pick("Accept Right", "采纳右侧") : pick("Revert to Left", "还原为左侧");
            button.title =
              type === "accept"
                ? pick(
                    "Sync this hunk's right content into the left original",
                    "将该差异块的右侧内容同步到左侧原文"
                  )
                : pick(
                    "Discard changes in this hunk and restore left original",
                    "撤销该差异块修改，恢复为左侧原文"
                  );
            button.addEventListener("click", action);
            return button;
          }
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const nextRight = update.state.doc.toString();
            latestRightRef.current = nextRight;
            onChangeRightRef.current(nextRight);
          }

          // 当用户在行内视图点击「采纳右侧」时，original 文档会随之变化，需同步回左侧状态
          const currentOriginal = getOriginalDoc(update.state).toString();
          if (currentOriginal !== lastKnownOriginal) {
            lastKnownOriginal = currentOriginal;
            latestLeftRef.current = currentOriginal;
            onChangeLeftRef.current(currentOriginal);
          }
        })
      ];

      const view = new EditorView({
        parent: container,
        doc: latestRightRef.current,
        extensions: unifiedExtensions
      });

      unifiedViewRef.current = view;
    }

    return () => {
      mergeViewRef.current?.destroy();
      mergeViewRef.current = null;
      unifiedViewRef.current?.destroy();
      unifiedViewRef.current = null;
    };
  }, [
    viewMode,
    revertDirection,
    language,
    collapseUnchanged,
    wordWrap,
    showWhitespace,
    diffConfig,
    externalSyncVersion,
    pick
  ]);

  return (
    <div
      ref={containerRef}
      className={`text-diff-cm-host ${viewMode === "unified" ? "is-unified" : "is-split"}`}
    />
  );
});
