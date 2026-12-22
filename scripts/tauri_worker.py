"""
mtototools Python Worker 统一入口。
接收来自 Tauri Rust 壳的 JSON 请求（通过 --stdin 或 --request），分发至各工具模块，
并通过 stdout 输出 JSON-line 协议事件。
"""

from __future__ import annotations

import argparse
import json
import sys
import traceback
from pathlib import Path
from typing import Any

# 确保无论从哪个工作目录启动，都能正确导入 scripts 包
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from scripts.app_config import get_system_status, load_settings, save_settings
from scripts.tools.audio_splitter import probe_and_waveform, split_audio
from scripts.tools.batch_rename import (
    apply_rename,
    list_rename_history,
    preview_rename,
    scan_directory,
    undo_rename,
)
from scripts.worker_protocol import emit_error, emit_log, emit_progress, emit_result


def dispatch_command(request: dict[str, Any]) -> Any:
    """根据 command 字段分发至具体工具或系统命令"""
    command = str(request.get("command") or "").strip()
    if not command:
        raise ValueError("Missing required field: command")

    if command == "system_status":
        return get_system_status()

    if command == "get_settings":
        return load_settings()

    if command == "update_settings":
        settings = request.get("settings")
        if not isinstance(settings, dict):
            raise ValueError("settings must be an object")
        return save_settings(settings)

    # ---- 音视频工具：音频拆分 / 片段提取 ----
    if command == "audio_probe_and_waveform":
        input_path = str(request.get("inputPath") or "").strip()
        peaks_count = int(request.get("peaksCount", 360))
        return probe_and_waveform(input_path=input_path, peaks_count=peaks_count)

    if command == "audio_split":
        return split_audio(
            input_path=str(request.get("inputPath") or ""),
            split_mode=str(request.get("splitMode") or "ranges"),
            export_mode=str(request.get("exportMode") or "copy"),
            output_dir=str(request.get("outputDir") or ""),
            output_format=str(request.get("outputFormat") or "mp3"),
            bitrate=str(request.get("bitrate") or "192k"),
            ranges=request.get("ranges"),
            split_points=request.get("splitPoints"),
            chunk_seconds=request.get("chunkSeconds"),
            on_progress=emit_progress,
            on_log=emit_log,
        )

    # ---- 文件管理工具：批量重命名 ----
    if command == "batch_rename_scan_dir":
        return scan_directory(
            input_dir=str(request.get("inputDir") or ""),
            include_subdirs=bool(request.get("includeSubdirs", False)),
            include_hidden=bool(request.get("includeHidden", False)),
        )

    if command == "batch_rename_preview":
        return preview_rename(
            file_paths=list(request.get("filePaths") or []),
            rules=dict(request.get("rules") or {}),
        )

    if command == "batch_rename_apply":
        return apply_rename(
            file_paths=list(request.get("filePaths") or []),
            rules=dict(request.get("rules") or {}),
            on_progress=emit_progress,
            on_log=emit_log,
        )

    if command == "batch_rename_history":
        return list_rename_history()

    if command == "batch_rename_undo":
        batch_id = request.get("batchId")
        return undo_rename(batch_id=str(batch_id) if batch_id else None)

    raise ValueError(f"Unknown command: {command}")


def main() -> int:
    parser = argparse.ArgumentParser(description="mtototools Python Worker")
    parser.add_argument("--stdin", action="store_true", help="Read JSON request from stdin")
    parser.add_argument("--request", type=str, default="", help="Pass JSON request via command-line argument")
    args = parser.parse_args()

    try:
        raw_text = sys.stdin.read() if args.stdin else args.request
        if not raw_text.strip():
            raise ValueError("Worker request body is empty")
        request = json.loads(raw_text)
        if not isinstance(request, dict):
            raise ValueError("Worker request must be a JSON object")

        result = dispatch_command(request)
        emit_result(result)
        return 0
    except Exception as exc:  # noqa: BLE001 - 顶层 Worker 入口需兜底将所有异常转化为协议错误事件
        emit_error(str(exc), traceback.format_exc())
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
