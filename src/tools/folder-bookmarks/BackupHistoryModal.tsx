import {
  CheckCircle2,
  Clock,
  FolderOpen,
  History,
  Trash2,
  X,
  XCircle
} from "lucide-react";
import { useI18n, type Locale } from "../../i18n";
import type { BackupHistoryRecord } from "../../types";

interface BackupHistoryModalProps {
  records: BackupHistoryRecord[];
  onClose: () => void;
  onOpenPath: (path: string) => void;
  onClearHistory: () => void;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value >= 100 || unitIdx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIdx]}`;
}

export function formatDuration(ms: number, locale: Locale = "en"): string {
  if (ms < 1000) return `${ms} ms`;
  const sec = ms / 1000;
  if (sec < 60) {
    return locale === "zh-CN" ? `${sec.toFixed(1)} 秒` : `${sec.toFixed(1)}s`;
  }
  const min = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  return locale === "zh-CN" ? `${min} 分 ${remSec} 秒` : `${min}m ${remSec}s`;
}

function formatDateTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(locale === "zh-CN" ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function renderStatusLabel(
  status: string,
  pick: (enText: string, zhText: string) => string
): { text: string; cls: string } {
  switch (status) {
    case "succeeded":
      return { text: pick("Succeeded", "全部成功"), cls: "ok" };
    case "partial":
      return { text: pick("Partial", "部分成功"), cls: "warn" };
    case "cancelled":
      return { text: pick("Cancelled", "已取消"), cls: "muted" };
    default:
      return { text: pick("Failed", "失败"), cls: "error" };
  }
}

/**
 * 文件夹备份历史记录弹窗：展示历次单条/批量备份明细，并支持一键打开备份目录。
 */
export function BackupHistoryModal({
  records,
  onClose,
  onOpenPath,
  onClearHistory
}: BackupHistoryModalProps) {
  const { pick, locale } = useI18n();

  return (
    <div
      className="fb-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={pick("Backup History", "备份历史记录")}
    >
      <div className="fb-modal fb-modal-lg" onClick={(event) => event.stopPropagation()}>
        <div className="fb-modal-header">
          <div className="fb-history-header-title">
            <History size={16} />
            <h2>{pick("Backup History", "备份历史记录")}</h2>
            <span className="fb-content-badge">
              {pick(`${records.length} items`, `${records.length} 条`)}
            </span>
          </div>
          <div className="fb-history-header-actions">
            {records.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost fb-btn-sm"
                onClick={onClearHistory}
                title={pick(
                  "Clear all history records (backed-up folders will not be deleted)",
                  "清空全部历史记录（不会删除已备份的文件夹）"
                )}
              >
                <Trash2 size={13} />
                <span>{pick("Clear History", "清空记录")}</span>
              </button>
            )}
            <button
              type="button"
              className="fb-icon-btn"
              onClick={onClose}
              aria-label={pick("Close dialog", "关闭弹窗")}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="fb-history-body">
          {records.length === 0 ? (
            <div className="fb-empty-state">
              <History size={34} className="fb-empty-icon" />
              <div className="fb-empty-title">
                {pick("No backup history yet", "暂无备份历史")}
              </div>
              <div className="fb-empty-desc">
                {pick(
                  "After running single or batch folder backups, timestamps, snapshot paths, and file stats will be recorded here.",
                  "执行单项或批量文件夹备份后，这里会自动记录每次备份的时间、快照路径与文件统计"
                )}
              </div>
            </div>
          ) : (
            <div className="fb-history-list">
              {records.map((record) => {
                const statusInfo = renderStatusLabel(record.status, pick);
                return (
                  <div key={record.id} className="fb-history-card">
                    <div className="fb-history-card-top">
                      <div className="fb-history-meta-left">
                        <span className={`fb-status-badge ${statusInfo.cls}`}>
                          {statusInfo.text}
                        </span>
                        <span className="fb-pill fb-pill-mode">
                          {record.mode === "batch"
                            ? pick("Batch Backup", "批量备份")
                            : pick("Single Backup", "单项备份")}
                        </span>
                        {record.skipCacheDirs && (
                          <span className="fb-pill fb-pill-cache">
                            {pick("Cache Skipped", "已跳过缓存")}
                          </span>
                        )}
                        <span className="fb-history-time">
                          <Clock size={12} />
                          {formatDateTime(record.createdAt, locale)}
                        </span>
                      </div>

                      <div className="fb-history-stats">
                        <span>
                          {pick(
                            `${record.succeededFolders}/${record.totalFolders} folders`,
                            `${record.succeededFolders}/${record.totalFolders} 目录`
                          )}
                        </span>
                        <span>·</span>
                        <span>
                          {pick(`${record.totalFiles} files`, `${record.totalFiles} 文件`)}
                        </span>
                        <span>·</span>
                        <span>{formatBytes(record.totalBytes)}</span>
                        <span>·</span>
                        <span>{formatDuration(record.durationMs, locale)}</span>
                      </div>
                    </div>

                    <div className="fb-history-entries">
                      {record.items.map((entry, idx) => (
                        <div
                          key={`${record.id}_${entry.bookmarkId}_${idx}`}
                          className="fb-history-entry"
                        >
                          <div className="fb-history-entry-main">
                            {entry.status === "succeeded" ? (
                              <CheckCircle2 size={14} className="fb-entry-ok" />
                            ) : (
                              <XCircle size={14} className="fb-entry-err" />
                            )}
                            <span className="fb-history-entry-name">{entry.bookmarkName}</span>
                            <span
                              className="fb-history-entry-path"
                              title={entry.outputPath || entry.sourcePath}
                            >
                              {entry.outputPath || entry.error || entry.sourcePath}
                            </span>
                          </div>
                          <div className="fb-history-entry-right">
                            <span className="fb-history-entry-stat">
                              {pick(
                                `${entry.filesCopied} files / ${formatBytes(entry.bytesCopied)}`,
                                `${entry.filesCopied} 文件 / ${formatBytes(entry.bytesCopied)}`
                              )}
                            </span>
                            {entry.outputPath && (
                              <button
                                type="button"
                                className="fb-action-btn"
                                onClick={() => onOpenPath(entry.outputPath)}
                                title={pick(
                                  "Open this backup snapshot folder",
                                  "打开此备份快照目录"
                                )}
                              >
                                <FolderOpen size={13} />
                                <span>{pick("Open", "打开")}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
