import { useCallback, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  FileAudio,
  FolderOpen,
  Plus,
  Scissors,
  Trash2,
  ExternalLink
} from "lucide-react";
import { JobProgressPanel } from "../../components/common/JobProgressPanel";
import { useToolJob } from "../../hooks/useToolJob";
import { useI18n } from "../../i18n";
import { openPath, probeAudioAndWaveform } from "../../lib/api";
import { formatFileSize, formatSeconds, parseTimeText } from "../../lib/time";
import type {
  AudioExportMode,
  AudioOutputFormat,
  AudioProbeResult,
  AudioRangeItem,
  AudioSplitMode,
  AudioSplitResult
} from "../../types";
import { type HighlightRegion, WaveformPlayer } from "./WaveformPlayer";

const AUDIO_EXTENSIONS = ["mp3", "wav", "m4a", "flac", "ogg", "aac", "wma", "opus"];

function createId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 音频拆分 / 片段提取工具主界面
 */
export function AudioSplitterTool() {
  const { pick } = useI18n();
  const [probe, setProbe] = useState<AudioProbeResult | null>(null);
  const [loadingProbe, setLoadingProbe] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [splitMode, setSplitMode] = useState<AudioSplitMode>("ranges");
  const [ranges, setRanges] = useState<AudioRangeItem[]>([]);
  const [activeRangeId, setActiveRangeId] = useState<string | null>(null);

  const [splitPoints, setSplitPoints] = useState<string[]>([]);
  const [newPointText, setNewPointText] = useState("00:01:00.000");

  const [chunkSeconds, setChunkSeconds] = useState<number>(300);

  const [exportMode, setExportMode] = useState<AudioExportMode>("copy");
  const [outputFormat, setOutputFormat] = useState<AudioOutputFormat>("mp3");
  const [bitrate, setBitrate] = useState<string>("192k");
  const [outputDir, setOutputDir] = useState<string>("");

  const { job, isRunning, submitError, startJob, resetJob } =
    useToolJob<AudioSplitResult>("audio_split");

  const handleSelectAudio = useCallback(async () => {
    const selected = await open({
      multiple: false,
      title: pick("Select Audio File to Split", "选择要拆分的音频文件"),
      filters: [{ name: pick("Audio Files", "音频文件"), extensions: AUDIO_EXTENSIONS }]
    });
    if (!selected || Array.isArray(selected)) {
      return;
    }

    setLoadingProbe(true);
    setProbeError(null);
    resetJob();
    try {
      const result = await probeAudioAndWaveform(selected, 360);
      setProbe(result);
      const firstId = createId();
      const defaultEnd = formatSeconds(Math.min(result.metadata.duration, 30));
      setRanges([
        {
          id: firstId,
          start: "00:00:00.000",
          end: result.metadata.duration > 30 ? defaultEnd : formatSeconds(result.metadata.duration),
          name: ""
        }
      ]);
      setActiveRangeId(firstId);
      setSplitPoints([]);
      // 默认固定时长不超过音频总时长的一半
      if (result.metadata.duration < 300) {
        setChunkSeconds(Math.max(5, Math.floor(result.metadata.duration / 2)));
      }
    } catch (error) {
      setProbeError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingProbe(false);
    }
  }, [resetJob, pick]);

  const handleSelectOutputDir = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select Output Directory", "选择导出目录")
    });
    if (selected && !Array.isArray(selected)) {
      setOutputDir(selected);
    }
  }, [pick]);

  const handleAddRange = useCallback(() => {
    const duration = probe?.metadata.duration ?? 60;
    const lastRange = ranges[ranges.length - 1];
    const lastEnd = lastRange ? parseTimeText(lastRange.end) ?? 0 : 0;
    const nextStart = Math.min(lastEnd, Math.max(0, duration - 1));
    const nextEnd = Math.min(duration, nextStart + 30);
    const id = createId();
    setRanges((prev) => [
      ...prev,
      {
        id,
        start: formatSeconds(nextStart),
        end: formatSeconds(nextEnd > nextStart ? nextEnd : duration),
        name: ""
      }
    ]);
    setActiveRangeId(id);
  }, [probe, ranges]);

  const handleUpdateRange = useCallback(
    (id: string, field: "start" | "end" | "name", value: string) => {
      setRanges((prev) =>
        prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
      );
    },
    []
  );

  const handleRemoveRange = useCallback(
    (id: string) => {
      setRanges((prev) => {
        const next = prev.filter((item) => item.id !== id);
        if (activeRangeId === id) {
          setActiveRangeId(next[0]?.id ?? null);
        }
        return next;
      });
    },
    [activeRangeId]
  );

  const handleSetRangeTimeFromPlayer = useCallback(
    (field: "start" | "end", seconds: number) => {
      const formatted = formatSeconds(seconds);
      setRanges((prev) => {
        if (prev.length === 0) {
          const id = createId();
          setActiveRangeId(id);
          return [
            {
              id,
              start: field === "start" ? formatted : "00:00:00.000",
              end: field === "end" ? formatted : formatSeconds(probe?.metadata.duration ?? seconds),
              name: ""
            }
          ];
        }
        const targetId = activeRangeId ?? prev[0].id;
        return prev.map((item) => (item.id === targetId ? { ...item, [field]: formatted } : item));
      });
    },
    [activeRangeId, probe]
  );

  const handleAddSplitPoint = useCallback((seconds: number) => {
    const formatted = formatSeconds(seconds);
    setSplitPoints((prev) => {
      const merged = [...prev, formatted];
      return merged.sort((a, b) => (parseTimeText(a) ?? 0) - (parseTimeText(b) ?? 0));
    });
  }, []);

  const handleAddSplitPointManual = useCallback(() => {
    const parsed = parseTimeText(newPointText);
    if (parsed === null || !probe) {
      return;
    }
    if (parsed <= 0 || parsed >= probe.metadata.duration) {
      return;
    }
    handleAddSplitPoint(parsed);
  }, [newPointText, probe, handleAddSplitPoint]);

  const handleRemoveSplitPoint = useCallback((index: number) => {
    setSplitPoints((prev) => prev.filter((_, idx) => idx !== index));
  }, []);

  // 计算波形高亮区域与分割点数值，供 WaveformPlayer 实时渲染
  const highlightRegions = useMemo<HighlightRegion[]>(() => {
    if (!probe || splitMode !== "ranges") {
      return [];
    }
    const result: HighlightRegion[] = [];
    for (const item of ranges) {
      const start = parseTimeText(item.start);
      const end = parseTimeText(item.end);
      if (start === null || end === null || end <= start) {
        continue;
      }
      result.push({
        start,
        end,
        active: item.id === activeRangeId
      });
    }
    return result;
  }, [probe, splitMode, ranges, activeRangeId]);

  const numericSplitPoints = useMemo<number[]>(() => {
    if (!probe) {
      return [];
    }
    if (splitMode === "split_points") {
      return splitPoints
        .map((pt) => parseTimeText(pt))
        .filter((v): v is number => v !== null && v > 0 && v < probe.metadata.duration);
    }
    if (splitMode === "fixed_duration" && chunkSeconds >= 1) {
      const points: number[] = [];
      for (let cursor = chunkSeconds; cursor < probe.metadata.duration - 0.05; cursor += chunkSeconds) {
        points.push(cursor);
        if (points.length >= 200) {
          break;
        }
      }
      return points;
    }
    return [];
  }, [probe, splitMode, splitPoints, chunkSeconds]);

  const estimatedFixedCount = useMemo(() => {
    if (!probe || chunkSeconds < 1) {
      return 0;
    }
    return Math.ceil(probe.metadata.duration / chunkSeconds);
  }, [probe, chunkSeconds]);

  const handleStartSplit = useCallback(async () => {
    if (!probe) {
      return;
    }
    await startJob({
      inputPath: probe.metadata.path,
      splitMode,
      exportMode,
      outputDir,
      outputFormat,
      bitrate,
      ranges: ranges.map(({ start, end, name }) => ({ start, end, name })),
      splitPoints,
      chunkSeconds
    });
  }, [probe, splitMode, exportMode, outputDir, outputFormat, bitrate, ranges, splitPoints, chunkSeconds, startJob]);

  const splitResult = job?.status === "succeeded" ? job.result : null;

  return (
    <div className="tool-page">
      <header className="page-header">
        <div>
          <h1>{pick("Audio Splitter / Clip Extractor", "音频拆分 / 片段提取")}</h1>
          <p className="page-desc">
            {pick(
              "Visualize waveforms with playback and markers. Supports custom ranges, split points, and fixed-duration splitting.",
              "支持可视化波形试听打点，提供自定义多区间提取、按分割点切分与固定时长等分三种模式。"
            )}
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={handleSelectAudio} disabled={loadingProbe}>
          <FileAudio size={16} />
          <span>{probe ? pick("Change Audio File", "更换音频文件") : pick("Select Audio File", "选择音频文件")}</span>
        </button>
      </header>

      {probeError && <div className="alert error">{probeError}</div>}

      {!probe && !loadingProbe && (
        <section className="card empty-drop-card">
          <FileAudio size={40} className="empty-icon" />
          <h3>{pick("Select an audio file to start splitting", "选择一个音频文件开始拆分")}</h3>
          <p className="muted">
            {pick(
              "Supports MP3, WAV, M4A, FLAC, OGG, AAC, OPUS, and more",
              "支持 MP3、WAV、M4A、FLAC、OGG、AAC、OPUS 等主流格式"
            )}
          </p>
          <button type="button" className="btn-primary" onClick={handleSelectAudio}>
            {pick("Select Audio File", "选择音频文件")}
          </button>
        </section>
      )}

      {loadingProbe && (
        <section className="card loading-card">
          {pick(
            "Reading audio metadata and generating waveform preview...",
            "正在读取音频元信息并生成轻量波形预览，请稍候..."
          )}
        </section>
      )}

      {probe && !loadingProbe && (
        <>
          {/* 音频元信息与波形播放器 */}
          <section className="card">
            <div className="file-meta-bar">
              <div>
                <div className="file-name">{probe.metadata.fileName}</div>
                <div className="file-path muted">{probe.metadata.path}</div>
              </div>
              <div className="meta-badges">
                <span className="badge">
                  {pick("Duration", "时长")} {formatSeconds(probe.metadata.duration, false)}
                </span>
                <span className="badge">{probe.metadata.codec.toUpperCase() || probe.metadata.extension.toUpperCase()}</span>
                {probe.metadata.sampleRate > 0 && (
                  <span className="badge">{(probe.metadata.sampleRate / 1000).toFixed(1)} kHz</span>
                )}
                <span className="badge">{formatFileSize(probe.metadata.sizeBytes)}</span>
              </div>
            </div>

            <WaveformPlayer
              filePath={probe.metadata.path}
              duration={probe.metadata.duration}
              peaks={probe.peaks}
              regions={highlightRegions}
              splitPoints={numericSplitPoints}
              showRangeActions={splitMode === "ranges"}
              showSplitPointAction={splitMode === "split_points"}
              onSetStart={(sec) => handleSetRangeTimeFromPlayer("start", sec)}
              onSetEnd={(sec) => handleSetRangeTimeFromPlayer("end", sec)}
              onAddSplitPoint={handleAddSplitPoint}
            />
          </section>

          {/* 拆分模式与参数面板 */}
          <section className="card">
            <div className="segmented-tabs">
              <button
                type="button"
                className={`tab-btn ${splitMode === "ranges" ? "active" : ""}`}
                onClick={() => setSplitMode("ranges")}
              >
                {pick("Custom Ranges", "自定义区间提取")}
              </button>
              <button
                type="button"
                className={`tab-btn ${splitMode === "split_points" ? "active" : ""}`}
                onClick={() => setSplitMode("split_points")}
              >
                {pick("Split Points", "按分割点切分")}
              </button>
              <button
                type="button"
                className={`tab-btn ${splitMode === "fixed_duration" ? "active" : ""}`}
                onClick={() => setSplitMode("fixed_duration")}
              >
                {pick("Fixed Duration", "按固定时长等分")}
              </button>
            </div>

            {splitMode === "ranges" && (
              <div className="mode-body">
                <div className="section-toolbar">
                  <span className="muted">
                    {pick("Click a row to edit; press ", "点击某一行设为当前编辑段，试听时按 ")}
                    <code>[</code> / <code>]</code>
                    {pick(" during playback to set start/end times", " 可快速填入起止时间")}
                  </span>
                  <button type="button" className="btn-secondary btn-sm" onClick={handleAddRange}>
                    <Plus size={14} />
                    <span>{pick("Add Clip", "添加片段")}</span>
                  </button>
                </div>

                <div className="range-list">
                  {ranges.map((item, idx) => {
                    const startSec = parseTimeText(item.start);
                    const endSec = parseTimeText(item.end);
                    const valid =
                      startSec !== null &&
                      endSec !== null &&
                      endSec > startSec &&
                      endSec <= probe.metadata.duration + 0.05;
                    const isActive = item.id === activeRangeId;

                    return (
                      <div
                        key={item.id}
                        className={`range-row ${isActive ? "active" : ""} ${!valid ? "invalid" : ""}`}
                        onClick={() => setActiveRangeId(item.id)}
                      >
                        <span className="range-index">#{idx + 1}</span>
                        <label className="field-inline">
                          <span>{pick("Start", "开始")}</span>
                          <input
                            type="text"
                            value={item.start}
                            onChange={(e) => handleUpdateRange(item.id, "start", e.target.value)}
                            placeholder="00:00:00.000"
                          />
                        </label>
                        <label className="field-inline">
                          <span>{pick("End", "结束")}</span>
                          <input
                            type="text"
                            value={item.end}
                            onChange={(e) => handleUpdateRange(item.id, "end", e.target.value)}
                            placeholder="00:01:00.000"
                          />
                        </label>
                        <label className="field-inline grow">
                          <span>{pick("Clip Name (optional)", "片段名（可选）")}</span>
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) => handleUpdateRange(item.id, "name", e.target.value)}
                            placeholder={pick("Leave blank to auto-name by time range", "留空自动按起止时间命名")}
                          />
                        </label>
                        <span className="range-duration">
                          {valid && startSec !== null && endSec !== null
                            ? `${(endSec - startSec).toFixed(1)}s`
                            : pick("Invalid time", "时间无效")}
                        </span>
                        <button
                          type="button"
                          className="icon-btn danger"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveRange(item.id);
                          }}
                          disabled={ranges.length <= 1}
                          title={pick("Delete clip", "删除该片段")}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {splitMode === "split_points" && (
              <div className="mode-body">
                <div className="section-toolbar">
                  <span className="muted">
                    {pick("Press ", "在波形处试听并按 ")}
                    <code>M</code>
                    {pick(
                      " during playback to drop a split point, or enter a time on the right",
                      " 键打分割点，或在右侧手动输入时间点添加"
                    )}
                  </span>
                  <div className="inline-add-group">
                    <input
                      type="text"
                      value={newPointText}
                      onChange={(e) => setNewPointText(e.target.value)}
                      placeholder="HH:MM:SS.mmm"
                    />
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={handleAddSplitPointManual}
                    >
                      <Plus size={14} />
                      <span>{pick("Add Split Point", "添加分割点")}</span>
                    </button>
                  </div>
                </div>

                {splitPoints.length === 0 ? (
                  <div className="muted-box">
                    {pick(
                      "No split points added yet. Adding N split points splits the audio into N + 1 segments.",
                      "暂未添加分割点。添加 N 个分割点后，音频将被切分为 N + 1 段。"
                    )}
                  </div>
                ) : (
                  <div className="chip-list">
                    {splitPoints.map((pt, idx) => (
                      <div key={`${pt}-${idx}`} className="point-chip">
                        <span>{pick(`Split Point #${idx + 1}: ${pt}`, `分割点 #${idx + 1}: ${pt}`)}</span>
                        <button
                          type="button"
                          className="chip-remove"
                          onClick={() => handleRemoveSplitPoint(idx)}
                          title={pick("Remove split point", "移除分割点")}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {splitMode === "fixed_duration" && (
              <div className="mode-body">
                <div className="fixed-duration-row">
                  <label className="field-inline">
                    <span>{pick("Segment Duration (sec)", "每段时长（秒）")}</span>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, Math.ceil(probe.metadata.duration))}
                      value={chunkSeconds}
                      onChange={(e) => setChunkSeconds(Math.max(1, Number(e.target.value) || 1))}
                    />
                  </label>
                  <div className="preset-buttons">
                    {[
                      { label: pick("30s", "30 秒"), sec: 30 },
                      { label: pick("1 min", "1 分钟"), sec: 60 },
                      { label: pick("5 min", "5 分钟"), sec: 300 },
                      { label: pick("10 min", "10 分钟"), sec: 600 }
                    ].map((preset) => (
                      <button
                        key={preset.sec}
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => setChunkSeconds(preset.sec)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="muted">
                  {pick(
                    `Total duration ${formatSeconds(probe.metadata.duration, false)}, estimated `,
                    `当前音频总长 ${formatSeconds(probe.metadata.duration, false)}，预计等分为 `
                  )}
                  <strong>{estimatedFixedCount}</strong>
                  {pick(" segments.", " 段。")}
                </div>
              </div>
            )}
          </section>

          {/* 导出设置面板 */}
          <section className="card">
            <h3 className="card-title">{pick("Export Settings", "导出设置")}</h3>
            <div className="export-grid">
              <div className="field-group">
                <label className="field-label">{pick("Encoding Strategy", "编码策略")}</label>
                <div className="radio-group">
                  <label className="radio-card">
                    <input
                      type="radio"
                      name="exportMode"
                      checked={exportMode === "copy"}
                      onChange={() => setExportMode("copy")}
                    />
                    <div>
                      <div className="radio-title">{pick("Lossless Fast (Recommended)", "无损快速（推荐）")}</div>
                      <div className="radio-desc">
                        {pick(
                          "Stream copy in original format — instant with zero quality loss",
                          "原格式流拷贝，秒级完成、零音质损失"
                        )}
                      </div>
                    </div>
                  </label>
                  <label className="radio-card">
                    <input
                      type="radio"
                      name="exportMode"
                      checked={exportMode === "reencode"}
                      onChange={() => setExportMode("reencode")}
                    />
                    <div>
                      <div className="radio-title">{pick("Exact Re-encode", "精确重编码")}</div>
                      <div className="radio-desc">
                        {pick(
                          "Millisecond-accurate cuts with format conversion",
                          "毫秒级精准切割，支持转换输出格式"
                        )}
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {exportMode === "reencode" && (
                <div className="reencode-row">
                  <label className="field-inline">
                    <span>{pick("Output Format", "输出格式")}</span>
                    <select
                      value={outputFormat}
                      onChange={(e) => setOutputFormat(e.target.value as AudioOutputFormat)}
                    >
                      <option value="mp3">MP3</option>
                      <option value="wav">{pick("WAV (Lossless)", "WAV (无损)")}</option>
                      <option value="m4a">M4A (AAC)</option>
                      <option value="flac">{pick("FLAC (Lossless)", "FLAC (无损)")}</option>
                    </select>
                  </label>

                  {(outputFormat === "mp3" || outputFormat === "m4a") && (
                    <label className="field-inline">
                      <span>{pick("Bitrate", "比特率")}</span>
                      <select value={bitrate} onChange={(e) => setBitrate(e.target.value)}>
                        <option value="128k">128 kbps</option>
                        <option value="192k">{pick("192 kbps (Recommended)", "192 kbps (推荐)")}</option>
                        <option value="256k">256 kbps</option>
                        <option value="320k">320 kbps</option>
                      </select>
                    </label>
                  )}
                </div>
              )}

              <div className="field-group">
                <label className="field-label">{pick("Output Directory", "输出目录")}</label>
                <div className="dir-picker-row">
                  <input
                    type="text"
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    placeholder={pick("Leave blank to save alongside the original audio file", "留空则默认保存到原音频所在目录")}
                  />
                  <button type="button" className="btn-secondary" onClick={handleSelectOutputDir}>
                    <FolderOpen size={15} />
                    <span>{pick("Choose Folder", "选择目录")}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="action-bar">
              <button
                type="button"
                className="btn-primary btn-lg"
                onClick={handleStartSplit}
                disabled={isRunning}
              >
                <Scissors size={16} />
                <span>{isRunning ? pick("Splitting & Exporting...", "正在拆分导出...") : pick("Start Split & Export", "开始拆分并导出")}</span>
              </button>
            </div>
          </section>

          <JobProgressPanel job={job} submitError={submitError} />

          {splitResult && (
            <section className="card">
              <div className="section-toolbar">
                <h3 className="card-title">
                  {pick(`Export Results (${splitResult.count} segments)`, `导出结果（共 ${splitResult.count} 段）`)}
                </h3>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => openPath(splitResult.outputDir)}
                >
                  <FolderOpen size={14} />
                  <span>{pick("Open Output Folder", "打开输出目录")}</span>
                </button>
              </div>
              <div className="result-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{pick("File Name", "文件名")}</th>
                      <th>{pick("Range", "区间")}</th>
                      <th>{pick("Duration", "时长")}</th>
                      <th>{pick("Size", "大小")}</th>
                      <th>{pick("Action", "操作")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {splitResult.outputs.map((item) => (
                      <tr key={item.path}>
                        <td>{item.index}</td>
                        <td className="mono">{item.name}</td>
                        <td className="mono">
                          {formatSeconds(item.start, false)} - {formatSeconds(item.end, false)}
                        </td>
                        <td>{item.duration.toFixed(2)}s</td>
                        <td>{formatFileSize(item.sizeBytes)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn-link"
                            onClick={() => openPath(item.path)}
                          >
                            <ExternalLink size={13} />
                            <span>{pick("Open", "打开")}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
