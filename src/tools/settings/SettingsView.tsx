import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { CheckCircle2, FolderOpen, RefreshCw, Save, XCircle } from "lucide-react";
import { openPath, updateSettings } from "../../lib/api";
import { ROADMAP_TOOLS } from "../../registry/tools";
import type { SystemStatus } from "../../types";

interface SettingsViewProps {
  systemStatus: SystemStatus | null;
  onRefreshStatus: () => Promise<void>;
}

/**
 * 系统状态自检、外部工具路径配置与后续路线图展示页
 */
export function SettingsView({ systemStatus, onRefreshStatus }: SettingsViewProps) {
  const [ffmpegPath, setFfmpegPath] = useState("");
  const [ffprobePath, setFfprobePath] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (systemStatus?.settings) {
      setFfmpegPath(systemStatus.settings.ffmpegPath || "");
      setFfprobePath(systemStatus.settings.ffprobePath || "");
    }
  }, [systemStatus]);

  const handleBrowseBinary = useCallback(async (field: "ffmpeg" | "ffprobe") => {
    const selected = await open({
      multiple: false,
      title: `选择 ${field} 可执行文件`
    });
    if (selected && !Array.isArray(selected)) {
      if (field === "ffmpeg") {
        setFfmpegPath(selected);
      } else {
        setFfprobePath(selected);
      }
    }
  }, []);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await updateSettings({
        ffmpegPath,
        ffprobePath
      });
      await onRefreshStatus();
      setMessage("设置已保存，并已重新检测依赖环境。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [ffmpegPath, ffprobePath, onRefreshStatus]);

  return (
    <div className="tool-page">
      <header className="page-header">
        <div>
          <h1>系统状态与设置</h1>
          <p className="page-desc">
            查看 Python Worker 与音视频依赖（ffmpeg / ffprobe）健康状态，配置自定义路径。
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={onRefreshStatus}>
          <RefreshCw size={15} />
          <span>重新检测环境</span>
        </button>
      </header>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <section className="card">
        <h3 className="card-title">运行环境自检</h3>
        {!systemStatus ? (
          <div className="muted">正在检测运行环境...</div>
        ) : (
          <div className="status-grid">
            <div className="status-item">
              <div className="status-head">
                <CheckCircle2 size={18} className="icon-ok" />
                <strong>Python Worker ({systemStatus.pythonVersion})</strong>
              </div>
              <div className="mono small muted">{systemStatus.pythonExecutable}</div>
            </div>

            <div className="status-item">
              <div className="status-head">
                {systemStatus.ffmpegAvailable ? (
                  <CheckCircle2 size={18} className="icon-ok" />
                ) : (
                  <XCircle size={18} className="icon-danger" />
                )}
                <strong>ffmpeg</strong>
              </div>
              <div className="mono small muted">
                {systemStatus.ffmpegAvailable
                  ? systemStatus.ffmpegPath
                  : "未检测到，请安装 ffmpeg 或在下方手动指定路径"}
              </div>
              {systemStatus.ffmpegVersion && (
                <div className="small muted">{systemStatus.ffmpegVersion}</div>
              )}
            </div>

            <div className="status-item">
              <div className="status-head">
                {systemStatus.ffprobeAvailable ? (
                  <CheckCircle2 size={18} className="icon-ok" />
                ) : (
                  <XCircle size={18} className="icon-danger" />
                )}
                <strong>ffprobe</strong>
              </div>
              <div className="mono small muted">
                {systemStatus.ffprobeAvailable
                  ? systemStatus.ffprobePath
                  : "未检测到，通常随 ffmpeg 一同安装"}
              </div>
            </div>

            <div className="status-item">
              <div className="status-head">
                <strong>数据与配置目录</strong>
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => openPath(systemStatus.dataDir)}
                >
                  <FolderOpen size={13} />
                  <span>打开</span>
                </button>
              </div>
              <div className="mono small muted">{systemStatus.dataDir}</div>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <h3 className="card-title">自定义依赖路径（留空自动探测系统 PATH）</h3>
        <div className="settings-form">
          <div className="field-group">
            <label className="field-label">ffmpeg 可执行文件路径</label>
            <div className="dir-picker-row">
              <input
                type="text"
                value={ffmpegPath}
                onChange={(e) => setFfmpegPath(e.target.value)}
                placeholder="例如 /opt/homebrew/bin/ffmpeg（留空自动探测）"
              />
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleBrowseBinary("ffmpeg")}
              >
                浏览
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">ffprobe 可执行文件路径</label>
            <div className="dir-picker-row">
              <input
                type="text"
                value={ffprobePath}
                onChange={(e) => setFfprobePath(e.target.value)}
                placeholder="留空时自动从 ffmpeg 同目录或 PATH 探测"
              />
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleBrowseBinary("ffprobe")}
              >
                浏览
              </button>
            </div>
          </div>

          <div className="action-bar">
            <button type="button" className="btn-primary" onClick={handleSave} disabled={saving}>
              <Save size={15} />
              <span>{saving ? "保存中..." : "保存配置"}</span>
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <h3 className="card-title">工具集后续规划路线图</h3>
        <div className="roadmap-grid">
          {ROADMAP_TOOLS.map((item) => (
            <div key={item.name} className="roadmap-item">
              <div className="roadmap-head">
                <span className="badge">{item.category}</span>
                <span className="badge primary">{item.phase}</span>
              </div>
              <div className="roadmap-title">{item.name}</div>
              <div className="muted small">{item.description}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
