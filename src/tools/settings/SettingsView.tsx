import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { CheckCircle2, FolderOpen, Globe, Info, RefreshCw, Save, XCircle } from "lucide-react";
import { useI18n } from "../../i18n";
import type { Locale } from "../../i18n";
import { openPath, updateSettings } from "../../lib/api";
import type { SystemStatus } from "../../types";

interface SettingsViewProps {
  systemStatus: SystemStatus | null;
  onRefreshStatus: () => Promise<void>;
}

/**
 * 系统状态自检、外部工具路径配置、界面语言与版本信息页
 */
export function SettingsView({ systemStatus, onRefreshStatus }: SettingsViewProps) {
  const { locale, setLocale, dict, format } = useI18n();
  const [ffmpegPath, setFfmpegPath] = useState("");
  const [ffprobePath, setFfprobePath] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const envHealthy = Boolean(systemStatus?.ffmpegAvailable && systemStatus?.ffprobeAvailable);

  useEffect(() => {
    if (systemStatus?.settings) {
      setFfmpegPath(systemStatus.settings.ffmpegPath || "");
      setFfprobePath(systemStatus.settings.ffprobePath || "");
    }
  }, [systemStatus]);

  const handleBrowseBinary = useCallback(
    async (field: "ffmpeg" | "ffprobe") => {
      const selected = await open({
        multiple: false,
        title: format(dict.settings.selectBinaryTitle, { field })
      });
      if (selected && !Array.isArray(selected)) {
        if (field === "ffmpeg") {
          setFfmpegPath(selected);
        } else {
          setFfprobePath(selected);
        }
      }
    },
    [dict.settings.selectBinaryTitle, format]
  );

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
      setMessage(dict.settings.savedMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [ffmpegPath, ffprobePath, onRefreshStatus, dict.settings.savedMsg]);

  const handleSelectLocale = useCallback(
    (nextLocale: Locale) => {
      setLocale(nextLocale);
    },
    [setLocale]
  );

  return (
    <div className="tool-page">
      <header className="page-header">
        <div>
          <h1>{dict.settings.title}</h1>
          <p className="page-desc">{dict.settings.desc}</p>
        </div>
        <button type="button" className="btn-secondary" onClick={onRefreshStatus}>
          <RefreshCw size={15} />
          <span>{dict.settings.recheckEnv}</span>
        </button>
      </header>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <section className="card">
        <div className="card-title-row">
          <h3 className="card-title">{dict.settings.envCardTitle}</h3>
          <span className={`env-pill ${systemStatus ? (envHealthy ? "ok" : "warn") : ""}`}>
            <span className="env-dot" />
            <span>
              {systemStatus
                ? envHealthy
                  ? dict.settings.ffmpegStatusReady
                  : dict.settings.ffmpegStatusMissing
                : dict.settings.checkingEnv}
            </span>
          </span>
        </div>

        {!systemStatus ? (
          <div className="muted">{dict.settings.checkingEnv}</div>
        ) : (
          <div className="status-grid">
            <div className="status-item">
              <div className="status-head">
                <CheckCircle2 size={18} className="icon-ok" />
                <strong>
                  {format(dict.settings.pythonWorker, { version: systemStatus.pythonVersion })}
                </strong>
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
                  : dict.settings.ffmpegMissingHint}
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
                  : dict.settings.ffprobeMissingHint}
              </div>
            </div>

            <div className="status-item">
              <div className="status-head">
                <strong>{dict.settings.dataDir}</strong>
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => openPath(systemStatus.dataDir)}
                >
                  <FolderOpen size={13} />
                  <span>{dict.common.open}</span>
                </button>
              </div>
              <div className="mono small muted">{systemStatus.dataDir}</div>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <h3 className="card-title">{dict.settings.customPathCardTitle}</h3>
        <div className="settings-form">
          <div className="field-group">
            <label className="field-label">{dict.settings.ffmpegPathLabel}</label>
            <div className="dir-picker-row">
              <input
                type="text"
                value={ffmpegPath}
                onChange={(e) => setFfmpegPath(e.target.value)}
                placeholder={dict.settings.ffmpegPathPlaceholder}
              />
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleBrowseBinary("ffmpeg")}
              >
                {dict.common.browse}
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">{dict.settings.ffprobePathLabel}</label>
            <div className="dir-picker-row">
              <input
                type="text"
                value={ffprobePath}
                onChange={(e) => setFfprobePath(e.target.value)}
                placeholder={dict.settings.ffprobePathPlaceholder}
              />
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleBrowseBinary("ffprobe")}
              >
                {dict.common.browse}
              </button>
            </div>
          </div>

          <div className="action-bar">
            <button type="button" className="btn-primary" onClick={handleSave} disabled={saving}>
              <Save size={15} />
              <span>{saving ? dict.common.saving : dict.settings.saveConfig}</span>
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-title-row">
          <h3 className="card-title">
            <Globe size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
            {dict.settings.languageCardTitle}
          </h3>
        </div>
        <div className="settings-form">
          <div className="field-group">
            <label className="field-label">{dict.settings.languageLabel}</label>
            <div className="lang-switcher">
              <button
                type="button"
                className={locale === "en" ? "btn-primary" : "btn-secondary"}
                onClick={() => handleSelectLocale("en")}
              >
                {dict.settings.langEn}
              </button>
              <button
                type="button"
                className={locale === "zh-CN" ? "btn-primary" : "btn-secondary"}
                onClick={() => handleSelectLocale("zh-CN")}
              >
                {dict.settings.langZh}
              </button>
            </div>
            <div className="small muted">{dict.settings.languageHint}</div>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-title-row">
          <h3 className="card-title">
            <Info size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
            {dict.settings.aboutCardTitle}
          </h3>
        </div>
        <div className="status-grid">
          <div className="status-item">
            <div className="status-head">
              <strong>{dict.settings.appVersionLabel}</strong>
            </div>
            <div className="mono small">mtototools v{__APP_VERSION__}</div>
            <div className="small muted">
              {dict.settings.authorLabel}: renx
            </div>
          </div>
          <div className="status-item">
            <div className="status-head">
              <strong>{dict.settings.platformLabel}</strong>
            </div>
            <div className="mono small muted">
              {systemStatus?.platform || dict.common.unknown}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
