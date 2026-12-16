"""音频拆分工具单元测试（含真实 ffmpeg 生成测试音频并校验切割结果）"""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from scripts.app_config import get_ffmpeg_binaries
from scripts.tools.audio_splitter import (
    build_segments,
    parse_time_to_seconds,
    probe_and_waveform,
    probe_audio_metadata,
    split_audio,
)


def _generate_test_wav(target: Path, duration_sec: int = 6) -> None:
    """使用 ffmpeg 生成一段标准正弦波 WAV 测试音频"""
    ffmpeg_path, _ = get_ffmpeg_binaries()
    if not ffmpeg_path:
        pytest.skip("当前环境未安装 ffmpeg，跳过真实音频集成测试")
    completed = subprocess.run(
        [
            ffmpeg_path,
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:duration={duration_sec}",
            str(target),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert completed.returncode == 0, completed.stderr


def test_parse_time_to_seconds() -> None:
    assert parse_time_to_seconds(12.5) == 12.5
    assert parse_time_to_seconds("90") == 90.0
    assert parse_time_to_seconds("01:30") == 90.0
    assert parse_time_to_seconds("00:01:30.500") == 90.5
    assert parse_time_to_seconds("01:02:03.25") == 3723.25

    with pytest.raises(ValueError):
        parse_time_to_seconds("-5")
    with pytest.raises(ValueError):
        parse_time_to_seconds("01:65")
    with pytest.raises(ValueError):
        parse_time_to_seconds("invalid")


def test_build_segments_three_modes() -> None:
    # 1. 自定义多区间
    ranges = build_segments(
        split_mode="ranges",
        duration=120.0,
        source_stem="demo",
        ranges=[
            {"start": "00:00:05", "end": "00:00:15", "name": "intro"},
            {"start": "00:01:00", "end": "00:01:30"},
        ],
    )
    assert len(ranges) == 2
    assert ranges[0].name == "intro"
    assert ranges[0].start == 5.0 and ranges[0].end == 15.0
    assert ranges[1].start == 60.0 and ranges[1].end == 90.0

    # 2. 按分割点切分
    by_points = build_segments(
        split_mode="split_points",
        duration=100.0,
        source_stem="demo",
        split_points=["00:30", "01:10"],
    )
    assert [(s.start, s.end) for s in by_points] == [
        (0.0, 30.0),
        (30.0, 70.0),
        (70.0, 100.0),
    ]

    # 3. 按固定时长等分
    by_fixed = build_segments(
        split_mode="fixed_duration",
        duration=100.0,
        source_stem="demo",
        chunk_seconds=40.0,
    )
    assert [(s.start, s.end) for s in by_fixed] == [
        (0.0, 40.0),
        (40.0, 80.0),
        (80.0, 100.0),
    ]


def test_probe_waveform_and_split_integration(tmp_path: Path) -> None:
    wav_path = tmp_path / "sample.wav"
    _generate_test_wav(wav_path, duration_sec=6)

    probe_result = probe_and_waveform(str(wav_path), peaks_count=120)
    assert probe_result["metadata"]["duration"] == pytest.approx(6.0, abs=0.1)
    assert len(probe_result["peaks"]) == 120
    assert max(probe_result["peaks"]) > 0.05

    # 无损快速模式：按多区间提取 2 段
    out_dir = tmp_path / "out_copy"
    copy_res = split_audio(
        input_path=str(wav_path),
        split_mode="ranges",
        export_mode="copy",
        output_dir=str(out_dir),
        ranges=[
            {"start": 0.5, "end": 2.5, "name": "clip_a"},
            {"start": 3.0, "end": 5.5, "name": "clip_b"},
        ],
    )
    assert copy_res["count"] == 2
    clip_a_meta = probe_audio_metadata(copy_res["outputs"][0]["path"])
    assert clip_a_meta["duration"] == pytest.approx(2.0, abs=0.15)

    # 精确重编码模式：按固定时长等分并导出 mp3
    out_mp3_dir = tmp_path / "out_mp3"
    mp3_res = split_audio(
        input_path=str(wav_path),
        split_mode="fixed_duration",
        export_mode="reencode",
        output_dir=str(out_mp3_dir),
        output_format="mp3",
        bitrate="192k",
        chunk_seconds=2.0,
    )
    assert mp3_res["count"] == 3
    for item in mp3_res["outputs"]:
        assert item["path"].endswith(".mp3")
        assert Path(item["path"]).stat().st_size > 1000
