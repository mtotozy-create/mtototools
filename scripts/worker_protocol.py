"""
Tauri <-> Python Worker JSON-line 通信协议辅助函数。
所有事件通过 stdout 单行 JSON 输出，供 Rust 壳实时解析并推送至前端。
"""

from __future__ import annotations

import json
import sys
from typing import Any


def emit_event(payload: dict[str, Any]) -> None:
    """向 stdout 写入单行 JSON 事件并立即刷新缓冲区"""
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def emit_log(message: str, level: str = "info") -> None:
    """发送一条日志事件"""
    emit_event({
        "type": "log",
        "level": level,
        "message": message,
    })


def emit_progress(percent: int, message: str) -> None:
    """发送进度更新事件（0~100）"""
    clamped = max(0, min(100, int(percent)))
    emit_event({
        "type": "progress",
        "percent": clamped,
        "message": message,
    })


def emit_result(result: Any) -> None:
    """发送成功结果事件"""
    emit_event({
        "type": "result",
        "ok": True,
        "result": result,
    })


def emit_error(error: str, traceback_text: str | None = None) -> None:
    """发送错误结果事件"""
    payload: dict[str, Any] = {
        "type": "result",
        "ok": False,
        "error": error,
    }
    if traceback_text:
        payload["traceback"] = traceback_text
    emit_event(payload)
