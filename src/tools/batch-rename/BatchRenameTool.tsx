import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  FilePlus2,
  FolderOpen,
  Play,
  RotateCcw,
  Trash2,
  Undo2
} from "lucide-react";
import { JobProgressPanel } from "../../components/common/JobProgressPanel";
import { useToolJob } from "../../hooks/useToolJob";
import { useI18n } from "../../i18n";
import {
  getRenameHistory,
  previewBatchRename,
  scanRenameDirectory,
  undoBatchRename
} from "../../lib/api";
import type {
  BatchRenameRules,
  RenameApplyResult,
  RenameHistoryRecord,
  RenamePreviewResult
} from "../../types";

const DEFAULT_RULES: BatchRenameRules = {
  findText: "",
  replaceText: "",
  useRegex: false,
  caseSensitive: true,
  caseMode: "keep",
  prefix: "",
  suffix: "",
  numberingEnabled: false,
  numberingPosition: "suffix",
  numberingStart: 1,
  numberingStep: 1,
  numberingPadding: 2,
  numberingSeparator: "_",
  extMode: "keep",
  customExt: ""
};

interface BatchRenameToolProps {
  incomingPaths?: string[];
  onConsumeIncomingPaths?: () => void;
}

/**
 * 批量重命名工具主界面：支持目录/多选导入、规则组合、实时对照预览、执行改名与一键撤销。
 */
export function BatchRenameTool({
  incomingPaths,
  onConsumeIncomingPaths
}: BatchRenameToolProps = {}) {
  const { pick } = useI18n();
  const [filePaths, setFilePaths] = useState<string[]>([]);
  const [rules, setRules] = useState<BatchRenameRules>(DEFAULT_RULES);
  const [includeSubdirs, setIncludeSubdirs] = useState(false);

  const [preview, setPreview] = useState<RenamePreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [history, setHistory] = useState<RenameHistoryRecord[]>([]);
  const [undoMessage, setUndoMessage] = useState<string | null>(null);

  const { job, isRunning, submitError, startJob, resetJob } =
    useToolJob<RenameApplyResult>("batch_rename_apply");

  const refreshHistory = useCallback(async () => {
    try {
      const res = await getRenameHistory();
      setHistory(res.records);
    } catch {
      // 历史读取失败不阻塞主流程
    }
  }, []);

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  // 接收来自「极速文件查找」等工具跨页传入的文件路径
  useEffect(() => {
    if (!incomingPaths || incomingPaths.length === 0) {
      return;
    }
    resetJob();
    setUndoMessage(null);
    setFilePaths((prev) => Array.from(new Set([...prev, ...incomingPaths])));
    onConsumeIncomingPaths?.();
  }, [incomingPaths, onConsumeIncomingPaths, resetJob]);

  // 文件列表或规则变化时防抖请求后端实时预览与冲突检测
  useEffect(() => {
    if (filePaths.length === 0) {
      setPreview(null);
      setPreviewError(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const res = await previewBatchRename(filePaths, rules);
        setPreview(res);
        setPreviewError(null);
      } catch (error) {
        setPreviewError(error instanceof Error ? error.message : String(error));
      }
    }, 150);

    return () => window.clearTimeout(timer);
  }, [filePaths, rules]);

  // 改名任务完成后同步更新文件路径列表为新路径，并刷新撤销历史
  useEffect(() => {
    if (job?.status === "succeeded" && job.result) {
      const mapping = new Map(job.result.mappings.map((m) => [m.from, m.to]));
      setFilePaths((prev) => prev.map((p) => mapping.get(p) ?? p));
      refreshHistory();
    }
  }, [job, refreshHistory]);

  const handleImportDirectory = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select Folder to Batch Rename", "选择要批量重命名的文件夹")
    });
    if (!selected || Array.isArray(selected)) {
      return;
    }
    resetJob();
    setUndoMessage(null);
    try {
      const scanned = await scanRenameDirectory(selected, includeSubdirs, false);
      setFilePaths(scanned.files.map((f) => f.path));
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : String(error));
    }
  }, [includeSubdirs, resetJob, pick]);

  const handleImportFiles = useCallback(async () => {
    const selected = await open({
      multiple: true,
      title: pick("Select Files to Batch Rename", "选择要批量重命名的文件")
    });
    if (!selected) {
      return;
    }
    resetJob();
    setUndoMessage(null);
    const list = Array.isArray(selected) ? selected : [selected];
    setFilePaths((prev) => Array.from(new Set([...prev, ...list])));
  }, [resetJob, pick]);

  const handleUpdateRule = useCallback(
    <K extends keyof BatchRenameRules>(key: K, value: BatchRenameRules[K]) => {
      setRules((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const handleApply = useCallback(async () => {
    if (!preview?.canApply) {
      return;
    }
    setUndoMessage(null);
    await startJob({
      filePaths,
      rules
    });
  }, [preview, filePaths, rules, startJob]);

  const handleUndoLatest = useCallback(async (batchId?: string) => {
    setUndoMessage(null);
    setPreviewError(null);
    try {
      const res = await undoBatchRename(batchId);
      setUndoMessage(
        pick(
          `Undid batch ${res.batchId} and restored ${res.restoredCount} files.`,
          `已成功撤销批次 ${res.batchId}，还原了 ${res.restoredCount} 个文件。`
        )
      );
      await refreshHistory();
      // 清空当前旧路径列表，提示用户按需重新导入或刷新
      setFilePaths([]);
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : String(error));
    }
  }, [refreshHistory, pick]);

  const latestUndoable = history.find((item) => !item.undone);

  return (
    <div className="tool-page">
      <header className="page-header">
        <div>
          <h1>{pick("Batch Rename", "批量重命名")}</h1>
          <p className="page-desc">
            {pick(
              "Find & replace (with regex), prefixes/suffixes, casing, and auto-numbering with live conflict detection and one-click undo.",
              "支持查找替换（含正则）、前缀/后缀、大小写规范与自动序号递增，改名前实时检测冲突并支持一键撤销。"
            )}
          </p>
        </div>
        <div className="header-actions">
          {latestUndoable && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => handleUndoLatest(latestUndoable.batchId)}
              title={pick("Restore the last batch rename", "还原最近一次批量重命名")}
            >
              <Undo2 size={15} />
              <span>
                {pick(
                  `Undo Last Rename (${latestUndoable.count})`,
                  `撤销上次改名 (${latestUndoable.count}项)`
                )}
              </span>
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={handleImportFiles}>
            <FilePlus2 size={15} />
            <span>{pick("Add Files", "添加文件")}</span>
          </button>
          <button type="button" className="btn-primary" onClick={handleImportDirectory}>
            <FolderOpen size={15} />
            <span>{pick("Import Folder", "导入目录")}</span>
          </button>
        </div>
      </header>

      {undoMessage && <div className="alert success">{undoMessage}</div>}
      {previewError && <div className="alert error">{previewError}</div>}

      {/* 规则编排面板 */}
      <section className="card">
        <div className="section-toolbar">
          <h3 className="card-title">{pick("Rename Rules", "重命名规则")}</h3>
          <div className="inline-controls">
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={includeSubdirs}
                onChange={(e) => setIncludeSubdirs(e.target.checked)}
              />
              <span>{pick("Include subfolders when importing a folder", "导入目录时包含子目录")}</span>
            </label>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => setRules(DEFAULT_RULES)}
            >
              <RotateCcw size={13} />
              <span>{pick("Reset Rules", "重置规则")}</span>
            </button>
          </div>
        </div>

        <div className="rules-grid">
          {/* 查找替换 */}
          <div className="rule-block">
            <div className="rule-block-title">{pick("1. Find & Replace", "1. 查找与替换")}</div>
            <div className="rule-fields">
              <label className="field-stack">
                <span>{pick("Find", "查找内容")}</span>
                <input
                  type="text"
                  value={rules.findText}
                  onChange={(e) => handleUpdateRule("findText", e.target.value)}
                  placeholder={pick("Plain text or regular expression", "支持普通文本或正则表达式")}
                />
              </label>
              <label className="field-stack">
                <span>{pick("Replace With", "替换为")}</span>
                <input
                  type="text"
                  value={rules.replaceText}
                  onChange={(e) => handleUpdateRule("replaceText", e.target.value)}
                  placeholder={pick("Leave blank to delete matched text", "留空表示删除匹配文本")}
                />
              </label>
              <div className="checkbox-row">
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={rules.useRegex}
                    onChange={(e) => handleUpdateRule("useRegex", e.target.checked)}
                  />
                  <span>{pick("Regex", "正则模式")}</span>
                </label>
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={rules.caseSensitive}
                    onChange={(e) => handleUpdateRule("caseSensitive", e.target.checked)}
                  />
                  <span>{pick("Case Sensitive", "区分大小写")}</span>
                </label>
              </div>
            </div>
          </div>

          {/* 前缀后缀与大小写 */}
          <div className="rule-block">
            <div className="rule-block-title">{pick("2. Prefix / Suffix & Casing", "2. 前缀 / 后缀与大小写")}</div>
            <div className="rule-fields">
              <div className="two-col">
                <label className="field-stack">
                  <span>{pick("Prefix", "前缀")}</span>
                  <input
                    type="text"
                    value={rules.prefix}
                    onChange={(e) => handleUpdateRule("prefix", e.target.value)}
                    placeholder={pick("e.g. 2026_", "如 2026_")}
                  />
                </label>
                <label className="field-stack">
                  <span>{pick("Suffix (before extension)", "后缀（扩展名前）")}</span>
                  <input
                    type="text"
                    value={rules.suffix}
                    onChange={(e) => handleUpdateRule("suffix", e.target.value)}
                    placeholder={pick("e.g. _final", "如 _final")}
                  />
                </label>
              </div>
              <div className="two-col">
                <label className="field-stack">
                  <span>{pick("Name Casing", "主干大小写")}</span>
                  <select
                    value={rules.caseMode}
                    onChange={(e) =>
                      handleUpdateRule("caseMode", e.target.value as BatchRenameRules["caseMode"])
                    }
                  >
                    <option value="keep">{pick("Keep Original", "保持原样")}</option>
                    <option value="lower">{pick("lowercase", "全部小写")}</option>
                    <option value="upper">{pick("UPPERCASE", "全部大写")}</option>
                    <option value="title">{pick("Title Case", "首字母大写")}</option>
                  </select>
                </label>
                <label className="field-stack">
                  <span>{pick("Extension", "扩展名处理")}</span>
                  <select
                    value={rules.extMode}
                    onChange={(e) =>
                      handleUpdateRule("extMode", e.target.value as BatchRenameRules["extMode"])
                    }
                  >
                    <option value="keep">{pick("Keep Original", "保持原样")}</option>
                    <option value="lower">{pick("lowercase", "转小写")}</option>
                    <option value="upper">{pick("UPPERCASE", "转大写")}</option>
                    <option value="custom">{pick("Custom", "统一指定")}</option>
                  </select>
                </label>
              </div>
              {rules.extMode === "custom" && (
                <label className="field-stack">
                  <span>{pick("Custom Extension (without dot)", "自定义扩展名（不含点号）")}</span>
                  <input
                    type="text"
                    value={rules.customExt}
                    onChange={(e) => handleUpdateRule("customExt", e.target.value)}
                    placeholder={pick("e.g. mp3", "例如 mp3")}
                  />
                </label>
              )}
            </div>
          </div>

          {/* 自动序号 */}
          <div className="rule-block">
            <div className="rule-block-title">
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={rules.numberingEnabled}
                  onChange={(e) => handleUpdateRule("numberingEnabled", e.target.checked)}
                />
                <span>{pick("3. Auto Numbering", "3. 自动序号递增")}</span>
              </label>
            </div>
            <div className={`rule-fields ${!rules.numberingEnabled ? "dimmed" : ""}`}>
              <div className="two-col">
                <label className="field-stack">
                  <span>{pick("Position", "位置")}</span>
                  <select
                    value={rules.numberingPosition}
                    disabled={!rules.numberingEnabled}
                    onChange={(e) =>
                      handleUpdateRule(
                        "numberingPosition",
                        e.target.value as BatchRenameRules["numberingPosition"]
                      )
                    }
                  >
                    <option value="suffix">{pick("Append to End", "追加到末尾")}</option>
                    <option value="prefix">{pick("Prepend to Start", "添加到开头")}</option>
                  </select>
                </label>
                <label className="field-stack">
                  <span>{pick("Separator", "分隔符")}</span>
                  <input
                    type="text"
                    disabled={!rules.numberingEnabled}
                    value={rules.numberingSeparator}
                    onChange={(e) => handleUpdateRule("numberingSeparator", e.target.value)}
                  />
                </label>
              </div>
              <div className="three-col">
                <label className="field-stack">
                  <span>{pick("Start", "起始值")}</span>
                  <input
                    type="number"
                    disabled={!rules.numberingEnabled}
                    value={rules.numberingStart}
                    onChange={(e) => handleUpdateRule("numberingStart", Number(e.target.value) || 0)}
                  />
                </label>
                <label className="field-stack">
                  <span>{pick("Step", "步长")}</span>
                  <input
                    type="number"
                    min={1}
                    disabled={!rules.numberingEnabled}
                    value={rules.numberingStep}
                    onChange={(e) =>
                      handleUpdateRule("numberingStep", Math.max(1, Number(e.target.value) || 1))
                    }
                  />
                </label>
                <label className="field-stack">
                  <span>{pick("Zero Padding", "补零位数")}</span>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    disabled={!rules.numberingEnabled}
                    value={rules.numberingPadding}
                    onChange={(e) =>
                      handleUpdateRule(
                        "numberingPadding",
                        Math.max(1, Math.min(8, Number(e.target.value) || 1))
                      )
                    }
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 实时预览对照表 */}
      <section className="card">
        <div className="section-toolbar">
          <div className="preview-summary">
            <h3 className="card-title">{pick("Live Rename Preview", "实时改名预览")}</h3>
            {preview && (
              <div className="meta-badges">
                <span className="badge">{pick(`Total ${preview.total}`, `共 ${preview.total} 项`)}</span>
                <span className="badge primary">
                  {pick(`Will Change ${preview.changedCount}`, `将变更 ${preview.changedCount} 项`)}
                </span>
                {preview.conflictCount > 0 && (
                  <span className="badge danger">
                    {pick(`Conflicts ${preview.conflictCount}`, `冲突 ${preview.conflictCount} 项`)}
                  </span>
                )}
                {preview.invalidCount > 0 && (
                  <span className="badge danger">
                    {pick(`Invalid ${preview.invalidCount}`, `非法 ${preview.invalidCount} 项`)}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="inline-controls">
            {filePaths.length > 0 && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setFilePaths([]);
                  resetJob();
                }}
              >
                <Trash2 size={13} />
                <span>{pick("Clear List", "清空列表")}</span>
              </button>
            )}
            <button
              type="button"
              className="btn-primary"
              disabled={!preview?.canApply || isRunning}
              onClick={handleApply}
            >
              <Play size={14} />
              <span>{isRunning ? pick("Renaming...", "正在重命名...") : pick("Apply Batch Rename", "执行批量重命名")}</span>
            </button>
          </div>
        </div>

        {!preview ? (
          <div className="muted-box">
            {pick(
              'Click "Import Folder" or "Add Files" in the top-right corner to preview rename results in real time.',
              "请点击右上角「导入目录」或「添加文件」，即可在此实时预览改名前后效果。"
            )}
          </div>
        ) : (
          <div className="result-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{pick("Original Name", "原文件名")}</th>
                  <th>{pick("New Name", "新文件名")}</th>
                  <th>{pick("Status", "状态")}</th>
                </tr>
              </thead>
              <tbody>
                {preview.items.map((item) => (
                  <tr key={item.sourcePath} className={`row-${item.status}`}>
                    <td className="mono">{item.sourceName}</td>
                    <td className={`mono ${item.changed ? "changed-name" : ""}`}>
                      {item.targetName}
                    </td>
                    <td>
                      {item.status === "ok" && (
                        <span className="status-tag ok">{pick("Will Rename", "将修改")}</span>
                      )}
                      {item.status === "unchanged" && (
                        <span className="status-tag neutral">{pick("Unchanged", "无变化")}</span>
                      )}
                      {(item.status === "conflict" || item.status === "invalid") && (
                        <span className="status-tag danger">{item.reason}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <JobProgressPanel job={job} submitError={submitError} />
    </div>
  );
}
