"""
应用配置与系统环境探测模块。
负责读取/保存用户配置，以及探测 Python、ffmpeg、ffprobe 的可用状态与路径。
"""

from __future__ import annotations

import json
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

DEFAULT_SETTINGS: dict[str, Any] = {
    "ffmpegPath": "",
    "ffprobePath": "",
    "defaultOutputDir": "",
    "theme": "light",
}

# 常见安装路径兜底（解决 macOS GUI 启动时 PATH 不含 /opt/homebrew/bin 的问题）
COMMON_BIN_DIRS = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
]


def get_app_data_dir() -> Path:
    """
    获取应用数据存储目录。
    开发模式下优先使用项目根目录，打包后使用系统用户配置目录。
    """
    override = os.getenv("MTOTOTOOLS_DATA_DIR")
    if override:
        path = Path(override)
        path.mkdir(parents=True, exist_ok=True)
        return path

    project_root = Path(__file__).resolve().parent.parent
    if (project_root / "package.json").exists():
        return project_root

    system_name = platform.system()
    if system_name == "Darwin":
        base = Path.home() / "Library" / "Application Support" / "mtototools"
    elif system_name == "Windows":
        appdata = os.getenv("APPDATA") or str(Path.home())
        base = Path(appdata) / "mtototools"
    else:
        base = Path.home() / ".config" / "mtototools"

    base.mkdir(parents=True, exist_ok=True)
    return base


def get_settings_path() -> Path:
    """返回配置文件路径"""
    return get_app_data_dir() / "app_settings.json"


def load_settings() -> dict[str, Any]:
    """加载应用设置，缺失字段使用默认值补全"""
    settings = dict(DEFAULT_SETTINGS)
    settings_file = get_settings_path()
    if settings_file.exists():
        try:
            raw = json.loads(settings_file.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for key in DEFAULT_SETTINGS:
                    if key in raw and isinstance(raw[key], str):
                        settings[key] = raw[key].strip()
        except (OSError, ValueError):
            # 配置文件损坏时回退至默认配置，避免阻塞启动
            pass
    return settings


def save_settings(new_settings: dict[str, Any]) -> dict[str, Any]:
    """保存应用设置并返回合并后的完整配置"""
    merged = load_settings()
    for key in DEFAULT_SETTINGS:
        if key in new_settings and isinstance(new_settings[key], str):
            merged[key] = new_settings[key].strip()

    settings_file = get_settings_path()
    settings_file.parent.mkdir(parents=True, exist_ok=True)
    settings_file.write_text(
        json.dumps(merged, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return merged


def resolve_binary(binary_name: str, configured_path: str = "") -> str | None:
    """
    解析外部可执行文件路径（如 ffmpeg / ffprobe）。
    优先顺序：用户自定义路径 -> 环境变量 -> 系统 PATH -> 常见安装目录。
    """
    candidates: list[str] = []
    if configured_path.strip():
        candidates.append(configured_path.strip())

    env_key = f"MTOTOTOOLS_{binary_name.upper()}"
    env_val = os.getenv(env_key, "").strip()
    if env_val:
        candidates.append(env_val)

    which_path = shutil.which(binary_name)
    if which_path:
        candidates.append(which_path)

    for directory in COMMON_BIN_DIRS:
        candidate = os.path.join(directory, binary_name)
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            candidates.append(candidate)

    for item in candidates:
        if os.path.isfile(item) and os.access(item, os.X_OK):
            return item

    return None


def _probe_binary_version(binary_path: str) -> str | None:
    """探测二进制文件的首行版本信息"""
    try:
        completed = subprocess.run(
            [binary_path, "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if completed.returncode == 0:
            first_line = (completed.stdout or "").splitlines()
            if first_line:
                return first_line[0].strip()
    except (OSError, subprocess.SubprocessError):
        return None
    return None


def get_ffmpeg_binaries(settings: dict[str, Any] | None = None) -> tuple[str | None, str | None]:
    """获取当前可用的 ffmpeg 与 ffprobe 路径"""
    cfg = settings if settings is not None else load_settings()
    ffmpeg_path = resolve_binary("ffmpeg", cfg.get("ffmpegPath", ""))
    ffprobe_path = resolve_binary("ffprobe", cfg.get("ffprobePath", ""))

    # 若仅配置了 ffmpeg 路径，尝试从其同目录推断 ffprobe
    if ffmpeg_path and not ffprobe_path:
        sibling_name = "ffprobe.exe" if platform.system() == "Windows" else "ffprobe"
        sibling = Path(ffmpeg_path).parent / sibling_name
        if sibling.is_file() and os.access(str(sibling), os.X_OK):
            ffprobe_path = str(sibling)

    return ffmpeg_path, ffprobe_path


def get_system_status() -> dict[str, Any]:
    """汇总当前运行环境状态（Python、ffmpeg、ffprobe 与配置目录）"""
    settings = load_settings()
    ffmpeg_path, ffprobe_path = get_ffmpeg_binaries(settings)

    ffmpeg_version = _probe_binary_version(ffmpeg_path) if ffmpeg_path else None
    ffprobe_version = _probe_binary_version(ffprobe_path) if ffprobe_path else None

    return {
        "platform": platform.system(),
        "pythonVersion": platform.python_version(),
        "pythonExecutable": sys.executable,
        "ffmpegAvailable": bool(ffmpeg_path and ffmpeg_version),
        "ffmpegPath": ffmpeg_path or "",
        "ffmpegVersion": ffmpeg_version or "",
        "ffprobeAvailable": bool(ffprobe_path and ffprobe_version),
        "ffprobePath": ffprobe_path or "",
        "ffprobeVersion": ffprobe_version or "",
        "dataDir": str(get_app_data_dir()),
        "settings": settings,
    }
