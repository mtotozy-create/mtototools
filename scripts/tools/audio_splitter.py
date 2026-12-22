"""
音频拆分与片段提取后端模块。
支持：
1. ffprobe 读取音频元信息 + ffmpeg 降采样提取轻量波形峰值数组
2. 三种拆分模式：自定义多区间(ranges)、分割点切分(split_points)、固定时长等分(fixed_duration)
3. 两种导出编码策略：无损快速流拷贝(copy)、精确重编码(reencode: mp3/wav/m4a/flac)
"""

from __future__ import annotations

import array
import json
import math
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from scripts.app_config import get_ffmpeg_binaries

ProgressCallback = Callable[[int, str], None]
LogCallback = Callable[[str, str], None]

# 支持的重编码输出格式与对应编码器配置
REENCODE_FORMAT_MAP: dict[str, dict[str, Any]] = {
    "mp3": {"ext": ".mp3", "codec": "libmp3lame", "supports_bitrate": True},
    "wav": {"ext": ".wav", "codec": "pcm_s16le", "supports_bitrate": False},
    "m4a": {"ext": ".m4a", "codec": "aac", "supports_bitrate": True},
    "flac": {"ext": ".flac", "codec": "flac", "supports_bitrate": False},
}

INVALID_FILENAME_RE = re.compile(r'[\\/:*?"<>|\r\n\t]+')


@dataclass(frozen=True)
class AudioSegment:
    """规范化后的单个音频切片区间"""

    index: int
    start: float
    end: float
    name: str


def parse_time_to_seconds(value: str | int | float) -> float:
    """
    将时间字符串或数值解析为秒数（浮点数）。
    支持格式：
    - 纯数字秒数，如 90 / "90.5"
    - MM:SS(.mmm)，如 "01:30" / "01:30.250"
    - HH:MM:SS(.mmm)，如 "00:01:30.500"
    """
    if isinstance(value, (int, float)):
        if math.isnan(value) or math.isinf(value) or value < 0:
            raise ValueError(f"Time value must be a non-negative finite number: {value}")
        return float(value)

    text = str(value).strip()
    if not text:
        raise ValueError("Time cannot be empty")

    if ":" not in text:
        try:
            seconds = float(text)
        except ValueError as exc:
            raise ValueError(f"Invalid time format: {text}") from exc
        if seconds < 0 or math.isnan(seconds) or math.isinf(seconds):
            raise ValueError(f"Time cannot be negative: {text}")
        return seconds

    parts = text.split(":")
    if len(parts) not in (2, 3):
        raise ValueError(f"Invalid time format (expected MM:SS or HH:MM:SS): {text}")

    try:
        if len(parts) == 2:
            hours = 0.0
            minutes = float(parts[0])
            seconds = float(parts[1])
        else:
            hours = float(parts[0])
            minutes = float(parts[1])
            seconds = float(parts[2])
    except ValueError as exc:
        raise ValueError(f"Time contains non-numeric characters: {text}") from exc

    if hours < 0 or minutes < 0 or seconds < 0:
        raise ValueError(f"Time components cannot be negative: {text}")
    if minutes >= 60 or seconds >= 60:
        raise ValueError(f"Minutes or seconds out of 0-59 range: {text}")

    return hours * 3600.0 + minutes * 60.0 + seconds


def format_seconds_for_filename(seconds: float) -> str:
    """将秒数格式化为适合文件名的 HH-MM-SS 字符串"""
    safe = max(0.0, seconds)
    total_secs = int(round(safe))
    hours = total_secs // 3600
    minutes = (total_secs % 3600) // 60
    secs = total_secs % 60
    return f"{hours:02d}-{minutes:02d}-{secs:02d}"


def sanitize_filename(name: str, fallback: str) -> str:
    """清理文件名中的非法字符并防止路径穿越"""
    cleaned = INVALID_FILENAME_RE.sub("_", name.strip()).strip(". ")
    return cleaned or fallback


def resolve_unique_output_path(output_dir: Path, stem: str, ext: str) -> Path:
    """生成不与现有文件冲突的输出文件路径"""
    normalized_ext = ext if ext.startswith(".") else f".{ext}"
    candidate = output_dir / f"{stem}{normalized_ext}"
    counter = 1
    while candidate.exists():
        candidate = output_dir / f"{stem}_{counter}{normalized_ext}"
        counter += 1
    return candidate


def build_segments(
    split_mode: str,
    duration: float,
    source_stem: str,
    ranges: list[dict[str, Any]] | None = None,
    split_points: list[str | int | float] | None = None,
    chunk_seconds: float | None = None,
) -> list[AudioSegment]:
    """
    根据拆分模式构造并校验最终的切片区间列表。
    """
    if duration <= 0:
        raise ValueError("Audio duration must be greater than 0")

    segments: list[AudioSegment] = []

    if split_mode == "ranges":
        raw_ranges = ranges or []
        if not raw_ranges:
            raise ValueError("Please add at least one time range")
        for idx, item in enumerate(raw_ranges, start=1):
            start = parse_time_to_seconds(item.get("start", 0))
            end = parse_time_to_seconds(item.get("end", 0))
            if start >= duration:
                raise ValueError(f"Segment {idx} start time exceeds total audio duration")
            # 允许结尾因浮点取整超出 0.05 秒，自动收敛至总时长
            if end > duration and end - duration <= 0.05:
                end = duration
            if end > duration:
                raise ValueError(f"Segment {idx} end time exceeds total audio duration")
            if end <= start:
                raise ValueError(f"Segment {idx} end time must be greater than start time")

            default_name = (
                f"{source_stem}_{idx:02d}_"
                f"{format_seconds_for_filename(start)}_{format_seconds_for_filename(end)}"
            )
            custom_name = str(item.get("name") or "").strip()
            final_name = sanitize_filename(custom_name, default_name) if custom_name else default_name
            segments.append(AudioSegment(index=idx, start=start, end=end, name=final_name))

    elif split_mode == "split_points":
        raw_points = split_points or []
        parsed_points = sorted({
            round(parse_time_to_seconds(pt), 3)
            for pt in raw_points
        })
        # 过滤位于首尾边界上的无效分割点
        valid_points = [pt for pt in parsed_points if 0.05 < pt < duration - 0.05]
        if not valid_points:
            raise ValueError("Please add at least one valid split point within the audio duration")

        boundaries = [0.0, *valid_points, duration]
        for idx in range(len(boundaries) - 1):
            start = boundaries[idx]
            end = boundaries[idx + 1]
            name = (
                f"{source_stem}_part{idx + 1:02d}_"
                f"{format_seconds_for_filename(start)}_{format_seconds_for_filename(end)}"
            )
            segments.append(AudioSegment(index=idx + 1, start=start, end=end, name=name))

    elif split_mode == "fixed_duration":
        if chunk_seconds is None or chunk_seconds <= 0:
            raise ValueError("Fixed segment duration must be greater than 0 seconds")
        if chunk_seconds < 1.0:
            raise ValueError("Fixed segment duration must be at least 1 second")

        cursor = 0.0
        idx = 1
        while cursor < duration - 0.01:
            end = min(cursor + chunk_seconds, duration)
            if end - cursor < 0.05:
                break
            name = (
                f"{source_stem}_part{idx:02d}_"
                f"{format_seconds_for_filename(cursor)}_{format_seconds_for_filename(end)}"
            )
            segments.append(AudioSegment(index=idx, start=cursor, end=end, name=name))
            cursor = end
            idx += 1

    else:
        raise ValueError(f"Unsupported split mode: {split_mode}")

    if not segments:
        raise ValueError("No valid audio segments were generated")
    return segments


def _require_binaries() -> tuple[str, str]:
    """确保 ffmpeg 与 ffprobe 均可用，不可用时抛出明确指引"""
    ffmpeg_path, ffprobe_path = get_ffmpeg_binaries()
    if not ffmpeg_path or not ffprobe_path:
        raise RuntimeError(
            "No usable ffmpeg / ffprobe found. Please install ffmpeg (e.g., run `brew install ffmpeg` on macOS) "
            "or configure the paths manually in Settings."
        )
    return ffmpeg_path, ffprobe_path


def probe_audio_metadata(input_path: str) -> dict[str, Any]:
    """使用 ffprobe 读取音频基础元信息"""
    source = Path(input_path)
    if not source.is_file():
        raise FileNotFoundError(f"Audio file does not exist: {input_path}")

    _, ffprobe_path = _require_binaries()
    completed = subprocess.run(
        [
            ffprobe_path,
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(source),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if completed.returncode != 0:
        raise RuntimeError(f"Failed to read audio metadata: {completed.stderr.strip() or 'ffprobe execution failed'}")

    try:
        data = json.loads(completed.stdout)
    except ValueError as exc:
        raise RuntimeError("Failed to parse ffprobe output") from exc

    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if audio_stream is None:
        raise ValueError("Selected file does not contain a valid audio stream")

    duration_str = fmt.get("duration") or audio_stream.get("duration") or "0"
    duration = float(duration_str)
    if duration <= 0:
        raise ValueError("Unable to determine valid audio duration")

    bit_rate_raw = fmt.get("bit_rate") or audio_stream.get("bit_rate") or 0
    sample_rate_raw = audio_stream.get("sample_rate") or 0

    return {
        "path": str(source.resolve()),
        "fileName": source.name,
        "stem": source.stem,
        "extension": source.suffix.lstrip(".").lower(),
        "sizeBytes": source.stat().st_size,
        "duration": round(duration, 3),
        "formatName": str(fmt.get("format_name") or ""),
        "codec": str(audio_stream.get("codec_name") or ""),
        "sampleRate": int(sample_rate_raw) if str(sample_rate_raw).isdigit() else 0,
        "channels": int(audio_stream.get("channels") or 0),
        "bitRate": int(bit_rate_raw) if str(bit_rate_raw).isdigit() else 0,
    }


def extract_waveform_peaks(input_path: str, duration: float, peaks_count: int = 360) -> list[float]:
    """
    通过 ffmpeg 将音频降采样为单声道 4000Hz 16-bit PCM，计算指定数量的归一化峰值（0.0 ~ 1.0）。
    采用分块流式计算，避免大文件占用过多内存。
    """
    ffmpeg_path, _ = _require_binaries()
    target_peaks = max(60, min(1000, int(peaks_count)))
    sample_rate = 4000
    expected_samples = max(target_peaks, int(math.ceil(duration * sample_rate)))
    samples_per_bucket = max(1, expected_samples // target_peaks)

    proc = subprocess.Popen(
        [
            ffmpeg_path,
            "-v",
            "error",
            "-i",
            input_path,
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "-",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    peaks: list[float] = []
    bucket_max = 0
    bucket_count = 0
    remainder = b""

    assert proc.stdout is not None
    try:
        while True:
            chunk = proc.stdout.read(32768)
            if not chunk:
                break
            data = remainder + chunk
            even_len = len(data) - (len(data) % 2)
            remainder = data[even_len:]
            if even_len == 0:
                continue

            samples = array.array("h")
            samples.frombytes(data[:even_len])
            for sample in samples:
                amplitude = abs(sample)
                if amplitude > bucket_max:
                    bucket_max = amplitude
                bucket_count += 1
                if bucket_count >= samples_per_bucket:
                    peaks.append(min(1.0, round(bucket_max / 32768.0, 4)))
                    bucket_max = 0
                    bucket_count = 0
    finally:
        proc.stdout.close()

    if bucket_count > 0:
        peaks.append(min(1.0, round(bucket_max / 32768.0, 4)))

    _, stderr_bytes = proc.communicate(timeout=30)
    if proc.returncode != 0 and not peaks:
        stderr_text = stderr_bytes.decode("utf-8", errors="ignore").strip()
        raise RuntimeError(f"Failed to extract audio waveform: {stderr_text}")

    if not peaks:
        return [0.1] * target_peaks

    # 重采样到恰好 target_peaks 个点，便于前端固定宽度绘制
    if len(peaks) == target_peaks:
        return peaks

    resampled: list[float] = []
    ratio = len(peaks) / target_peaks
    for i in range(target_peaks):
        start_idx = int(i * ratio)
        end_idx = max(start_idx + 1, int((i + 1) * ratio))
        window = peaks[start_idx:end_idx]
        resampled.append(max(window) if window else 0.0)
    return resampled


def probe_and_waveform(input_path: str, peaks_count: int = 360) -> dict[str, Any]:
    """一次性返回音频元信息与轻量波形峰值数据"""
    metadata = probe_audio_metadata(input_path)
    peaks = extract_waveform_peaks(metadata["path"], metadata["duration"], peaks_count=peaks_count)
    return {
        "metadata": metadata,
        "peaks": peaks,
    }


def split_audio(
    input_path: str,
    split_mode: str,
    export_mode: str = "copy",
    output_dir: str = "",
    output_format: str = "mp3",
    bitrate: str = "192k",
    ranges: list[dict[str, Any]] | None = None,
    split_points: list[str | int | float] | None = None,
    chunk_seconds: float | None = None,
    on_progress: ProgressCallback | None = None,
    on_log: LogCallback | None = None,
) -> dict[str, Any]:
    """
    执行音频拆分任务，将指定区间导出为独立音频文件。
    """
    ffmpeg_path, _ = _require_binaries()
    metadata = probe_audio_metadata(input_path)
    source = Path(metadata["path"])

    target_dir = Path(output_dir).expanduser().resolve() if output_dir.strip() else source.parent
    target_dir.mkdir(parents=True, exist_ok=True)

    segments = build_segments(
        split_mode=split_mode,
        duration=metadata["duration"],
        source_stem=source.stem,
        ranges=ranges,
        split_points=split_points,
        chunk_seconds=chunk_seconds,
    )

    if export_mode not in ("copy", "reencode"):
        raise ValueError(f"Unsupported export mode: {export_mode}")

    if export_mode == "reencode":
        fmt_key = output_format.lower().strip()
        if fmt_key not in REENCODE_FORMAT_MAP:
            raise ValueError(f"Unsupported output format: {output_format}")
        fmt_spec = REENCODE_FORMAT_MAP[fmt_key]
        out_ext = fmt_spec["ext"]
    else:
        fmt_spec = None
        out_ext = source.suffix or ".mp3"

    total = len(segments)
    if on_log:
        mode_desc = "Lossless Fast (Stream Copy)" if export_mode == "copy" else f"Accurate Re-encode ({output_format.upper()})"
        on_log(f'Preparing to split "{source.name}" into {total} segments (mode: {mode_desc})', "info")

    outputs: list[dict[str, Any]] = []
    for idx, seg in enumerate(segments, start=1):
        seg_duration = round(seg.end - seg.start, 3)
        out_path = resolve_unique_output_path(target_dir, seg.name, out_ext)

        if on_progress:
            percent = int(((idx - 1) / total) * 95)
            on_progress(percent, f"Exporting segment {idx}/{total}: {out_path.name}")

        cmd = [ffmpeg_path, "-y", "-v", "error"]
        if export_mode == "copy":
            # 无损快速模式：-ss 放在 -i 前秒级 seek，配合 -t 精确指定持续时长
            cmd.extend([
                "-ss",
                f"{seg.start:.3f}",
                "-i",
                str(source),
                "-t",
                f"{seg_duration:.3f}",
                "-c",
                "copy",
                "-avoid_negative_ts",
                "make_zero",
                str(out_path),
            ])
        else:
            assert fmt_spec is not None
            # 精确重编码模式：将 -ss 放在 -i 之后实现帧级毫秒精准切割
            cmd.extend([
                "-i",
                str(source),
                "-ss",
                f"{seg.start:.3f}",
                "-t",
                f"{seg_duration:.3f}",
                "-vn",
                "-c:a",
                fmt_spec["codec"],
            ])
            if fmt_spec["supports_bitrate"] and bitrate.strip():
                cmd.extend(["-b:a", bitrate.strip()])
            cmd.append(str(out_path))

        completed = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=False,
        )
        if completed.returncode != 0:
            error_msg = completed.stderr.strip() or f"ffmpeg exited with code {completed.returncode}"
            raise RuntimeError(f"Failed to export segment {idx} ({out_path.name}): {error_msg}")

        size_bytes = out_path.stat().st_size if out_path.exists() else 0
        outputs.append({
            "index": seg.index,
            "name": out_path.name,
            "path": str(out_path),
            "start": round(seg.start, 3),
            "end": round(seg.end, 3),
            "duration": seg_duration,
            "sizeBytes": size_bytes,
        })
        if on_log:
            on_log(f"Exported segment {idx}/{total}: {out_path.name} ({seg_duration:.2f}s)", "info")

    if on_progress:
        on_progress(100, f"All {total} segments exported")

    return {
        "sourcePath": str(source),
        "outputDir": str(target_dir),
        "exportMode": export_mode,
        "count": len(outputs),
        "outputs": outputs,
    }
