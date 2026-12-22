import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Pause, Play, RotateCcw, Scissors, Flag } from "lucide-react";
import { useI18n } from "../../i18n";
import { formatSeconds } from "../../lib/time";

export interface HighlightRegion {
  start: number;
  end: number;
  active?: boolean;
}

interface WaveformPlayerProps {
  filePath: string;
  duration: number;
  peaks: number[];
  regions: HighlightRegion[];
  splitPoints: number[];
  showRangeActions: boolean;
  showSplitPointAction: boolean;
  onSetStart?: (seconds: number) => void;
  onSetEnd?: (seconds: number) => void;
  onAddSplitPoint?: (seconds: number) => void;
}

/**
 * 轻量 Canvas 波形预览与本地音频播放组件。
 * 支持点击波形精准跳转、高亮已选区间与分割点、以及快捷键打点。
 */
export function WaveformPlayer({
  filePath,
  duration,
  peaks,
  regions,
  splitPoints,
  showRangeActions,
  showSplitPointAction,
  onSetStart,
  onSetEnd,
  onAddSplitPoint
}: WaveformPlayerProps) {
  const { pick } = useI18n();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  // 通过 Tauri Asset Protocol 转换本地文件路径，实现零拷贝流式播放
  const audioSrc = useMemo(() => (filePath ? convertFileSrc(filePath) : ""), [filePath]);

  // 切换音频文件时重置播放进度
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [filePath]);

  // 播放时使用 requestAnimationFrame 高频刷新播放头位置，保证波形指针丝滑
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    let rafId = 0;
    const tick = () => {
      if (audioRef.current) {
        setCurrentTime(audioRef.current.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // 绘制波形、高亮区间、分割点与播放指针
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || duration <= 0) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 720;
    const height = canvas.clientHeight || 116;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    // 1. 背景网格中线
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();

    // 2. 高亮区间阴影
    for (const region of regions) {
      const startX = Math.max(0, Math.min(width, (region.start / duration) * width));
      const endX = Math.max(startX, Math.min(width, (region.end / duration) * width));
      ctx.fillStyle = region.active ? "rgba(37, 99, 235, 0.2)" : "rgba(37, 99, 235, 0.1)";
      ctx.fillRect(startX, 0, endX - startX, height);

      ctx.strokeStyle = region.active ? "#2563eb" : "rgba(37, 99, 235, 0.45)";
      ctx.lineWidth = region.active ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(startX, height);
      ctx.moveTo(endX, 0);
      ctx.lineTo(endX, height);
      ctx.stroke();
    }

    // 3. 波形柱状图（对最大峰值做轻度归一化，保证低音量音频也清晰可见）
    const barCount = peaks.length;
    if (barCount > 0) {
      const maxPeak = Math.max(...peaks, 0.05);
      const stepX = width / barCount;
      const barWidth = Math.max(1.2, stepX * 0.68);
      const playedX = (currentTime / duration) * width;

      for (let i = 0; i < barCount; i += 1) {
        const normalized = peaks[i] / maxPeak;
        const barHeight = Math.max(3, normalized * (height - 18));
        const x = i * stepX;
        const y = (height - barHeight) / 2;
        ctx.fillStyle = x <= playedX ? "#2563eb" : "#94a3b8";
        ctx.fillRect(x, y, barWidth, barHeight);
      }
    }

    // 4. 分割点竖线标记
    for (const point of splitPoints) {
      const x = Math.max(0, Math.min(width, (point / duration) * width));
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 5. 当前播放头竖线
    const playheadX = Math.max(0, Math.min(width, (currentTime / duration) * width));
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, height);
    ctx.stroke();

    ctx.restore();
  }, [peaks, duration, currentTime, regions, splitPoints]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (audio.paused) {
      audio.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, []);

  const seekTo = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, Math.min(duration, seconds));
      setCurrentTime(clamped);
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
    },
    [duration]
  );

  const handleCanvasClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || duration <= 0) {
        return;
      }
      const ratio = (event.clientX - rect.left) / rect.width;
      seekTo(ratio * duration);
    },
    [duration, seekTo]
  );

  // 键盘快捷键：Space 播放/暂停，[ 设起点，] 设终点，M 添加分割点（在输入框内自动忽略）
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        togglePlay();
      } else if (event.key === "[" && showRangeActions && onSetStart) {
        event.preventDefault();
        onSetStart(currentTime);
      } else if (event.key === "]" && showRangeActions && onSetEnd) {
        event.preventDefault();
        onSetEnd(currentTime);
      } else if ((event.key === "m" || event.key === "M") && showSplitPointAction && onAddSplitPoint) {
        event.preventDefault();
        onAddSplitPoint(currentTime);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [togglePlay, currentTime, showRangeActions, showSplitPointAction, onSetStart, onSetEnd, onAddSplitPoint]);

  return (
    <div className="waveform-box">
      <audio
        ref={audioRef}
        src={audioSrc}
        preload="metadata"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
      />

      <canvas
        ref={canvasRef}
        className="waveform-canvas"
        onClick={handleCanvasClick}
        title={pick("Click anywhere on the waveform to seek", "点击波形任意位置跳转播放进度")}
      />

      <div className="player-toolbar">
        <div className="player-controls">
          <button type="button" className="btn-primary btn-sm" onClick={togglePlay}>
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            <span>{isPlaying ? pick("Pause", "暂停") : pick("Preview", "试听")}</span>
          </button>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => seekTo(0)}
            title={pick("Back to start", "回到开头")}
          >
            <RotateCcw size={14} />
          </button>
          <span className="time-readout">
            {formatSeconds(currentTime)} / {formatSeconds(duration)}
          </span>
        </div>

        <div className="player-actions">
          {showRangeActions && onSetStart && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => onSetStart(currentTime)}
              title={pick("Shortcut [", "快捷键 [")}
            >
              <Scissors size={14} />
              <span>{pick("Set Start [", "设为当前段起点 [")}</span>
            </button>
          )}
          {showRangeActions && onSetEnd && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => onSetEnd(currentTime)}
              title={pick("Shortcut ]", "快捷键 ]")}
            >
              <Scissors size={14} />
              <span>{pick("Set End ]", "设为当前段终点 ]")}</span>
            </button>
          )}
          {showSplitPointAction && onAddSplitPoint && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => onAddSplitPoint(currentTime)}
              title={pick("Shortcut M", "快捷键 M")}
            >
              <Flag size={14} />
              <span>{pick("Add Split Point (M)", "在此打分割点 (M)")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
