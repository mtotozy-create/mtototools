"""
批量重命名后端模块。
支持：
1. 扫描目录或接收自定义文件列表
2. 组合规则：查找替换（含正则）、大小写规范、前缀/后缀、自动序号递增、扩展名规范
3. 改名前实时预览与冲突/非法字符检测
4. 两阶段临时中转安全重命名（彻底规避循环重命名冲突），持久化历史并支持一键撤销
"""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from scripts.app_config import get_app_data_dir

ProgressCallback = Callable[[int, str], None]
LogCallback = Callable[[str, str], None]

INVALID_NAME_CHARS_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
MAX_HISTORY_RECORDS = 20


def get_history_path() -> Path:
    """获取批量重命名历史记录文件路径"""
    return get_app_data_dir() / "rename_history.json"


def _load_history() -> list[dict[str, Any]]:
    history_file = get_history_path()
    if not history_file.exists():
        return []
    try:
        raw = json.loads(history_file.read_text(encoding="utf-8"))
        return raw if isinstance(raw, list) else []
    except (OSError, ValueError):
        return []


def _save_history(records: list[dict[str, Any]]) -> None:
    history_file = get_history_path()
    history_file.parent.mkdir(parents=True, exist_ok=True)
    trimmed = records[:MAX_HISTORY_RECORDS]
    history_file.write_text(
        json.dumps(trimmed, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def scan_directory(
    input_dir: str,
    include_subdirs: bool = False,
    include_hidden: bool = False,
) -> dict[str, Any]:
    """扫描指定目录下的文件，按路径自然排序返回"""
    root = Path(input_dir).expanduser().resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Directory does not exist: {input_dir}")

    iterator = root.rglob("*") if include_subdirs else root.iterdir()
    files: list[dict[str, Any]] = []

    for entry in iterator:
        if not entry.is_file():
            continue
        if not include_hidden and entry.name.startswith("."):
            continue
        stat = entry.stat()
        files.append({
            "path": str(entry),
            "name": entry.name,
            "extension": entry.suffix.lstrip("."),
            "sizeBytes": stat.st_size,
            "modifiedAt": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
        })

    files.sort(key=lambda item: item["path"].lower())
    return {
        "directory": str(root),
        "count": len(files),
        "files": files,
    }


def _apply_rules_to_filename(source_name: str, index: int, rules: dict[str, Any]) -> tuple[str, str | None]:
    """
    对单个文件名应用组合重命名规则，返回 (新文件名, 错误信息或None)。
    """
    path_obj = Path(source_name)
    stem = path_obj.stem
    suffix = path_obj.suffix  # 包含前导点号，如 ".mp3" 或 ""

    # 1. 查找与替换
    find_text = str(rules.get("findText") or "")
    replace_text = str(rules.get("replaceText") or "")
    use_regex = bool(rules.get("useRegex", False))
    case_sensitive = bool(rules.get("caseSensitive", True))

    if find_text:
        if use_regex:
            flags = 0 if case_sensitive else re.IGNORECASE
            try:
                stem = re.sub(find_text, replace_text, stem, flags=flags)
            except re.error as exc:
                return source_name, f"Invalid regular expression: {exc}"
        else:
            if case_sensitive:
                stem = stem.replace(find_text, replace_text)
            else:
                stem = re.sub(re.escape(find_text), lambda _: replace_text, stem, flags=re.IGNORECASE)

    # 2. 大小写规范
    case_mode = str(rules.get("caseMode") or "keep")
    if case_mode == "lower":
        stem = stem.lower()
    elif case_mode == "upper":
        stem = stem.upper()
    elif case_mode == "title":
        stem = stem.title()

    # 3. 前缀与后缀
    prefix = str(rules.get("prefix") or "")
    suffix_text = str(rules.get("suffix") or "")
    stem = f"{prefix}{stem}{suffix_text}"

    # 4. 自动序号递增
    if bool(rules.get("numberingEnabled", False)):
        start_num = int(rules.get("numberingStart", 1))
        step = max(1, int(rules.get("numberingStep", 1)))
        padding = max(1, min(8, int(rules.get("numberingPadding", 2))))
        separator = str(rules.get("numberingSeparator", "_"))
        position = str(rules.get("numberingPosition") or "suffix")

        seq_value = start_num + index * step
        seq_text = str(seq_value).zfill(padding)
        if position == "prefix":
            stem = f"{seq_text}{separator}{stem}"
        else:
            stem = f"{stem}{separator}{seq_text}"

    # 5. 扩展名处理
    ext_mode = str(rules.get("extMode") or "keep")
    if ext_mode == "lower":
        suffix = suffix.lower()
    elif ext_mode == "upper":
        suffix = suffix.upper()
    elif ext_mode == "custom":
        custom_ext = str(rules.get("customExt") or "").strip().lstrip(".")
        suffix = f".{custom_ext}" if custom_ext else ""

    new_name = f"{stem}{suffix}".strip()
    if not new_name or new_name in (".", ".."):
        return new_name, "New filename cannot be empty"
    if INVALID_NAME_CHARS_RE.search(new_name):
        return new_name, 'Filename contains invalid characters (\\ / : * ? " < > |)'

    return new_name, None


def preview_rename(file_paths: list[str], rules: dict[str, Any]) -> dict[str, Any]:
    """
    生成批量重命名预览结果，并执行完整的合法性与冲突检测。
    """
    resolved_sources: list[Path] = []
    seen_sources: set[str] = set()
    for raw_path in file_paths:
        if not raw_path or not str(raw_path).strip():
            continue
        p = Path(raw_path).expanduser().resolve()
        key = str(p)
        if key not in seen_sources:
            seen_sources.add(key)
            resolved_sources.append(p)

    # 用小写路径集合做跨平台（macOS/Windows 大小写不敏感）重名检测
    source_lower_set = {str(p).lower() for p in resolved_sources}
    target_counts: dict[str, int] = {}
    draft_items: list[dict[str, Any]] = []

    for idx, src in enumerate(resolved_sources):
        if not src.exists():
            draft_items.append({
                "sourcePath": str(src),
                "sourceName": src.name,
                "targetPath": str(src),
                "targetName": src.name,
                "changed": False,
                "status": "invalid",
                "reason": "Source file does not exist",
            })
            continue

        new_name, err = _apply_rules_to_filename(src.name, idx, rules)
        target_path = src.parent / new_name
        changed = target_path.name != src.name

        if err:
            draft_items.append({
                "sourcePath": str(src),
                "sourceName": src.name,
                "targetPath": str(target_path),
                "targetName": new_name,
                "changed": changed,
                "status": "invalid",
                "reason": err,
            })
            continue

        target_key = str(target_path).lower()
        target_counts[target_key] = target_counts.get(target_key, 0) + 1
        draft_items.append({
            "sourcePath": str(src),
            "sourceName": src.name,
            "targetPath": str(target_path),
            "targetName": new_name,
            "changed": changed,
            "status": "ok" if changed else "unchanged",
            "reason": "",
        })

    # 二次遍历：标记批次内重名冲突与外部已存在文件冲突
    changed_count = 0
    conflict_count = 0
    invalid_count = 0

    for item in draft_items:
        if item["status"] == "invalid":
            invalid_count += 1
            continue

        target_key = item["targetPath"].lower()
        source_key = item["sourcePath"].lower()

        if target_counts.get(target_key, 0) > 1:
            item["status"] = "conflict"
            item["reason"] = "Conflicts with another target filename in this batch"
            conflict_count += 1
        elif item["changed"] and Path(item["targetPath"]).exists() and target_key not in source_lower_set:
            # 目标文件在磁盘上已存在且不在本次参与重命名的源列表内
            item["status"] = "conflict"
            item["reason"] = "A file with the same name already exists in the target directory"
            conflict_count += 1
        elif item["changed"] and target_key == source_key:
            # 仅大小写发生变化，在大小写不敏感系统上也允许通过两阶段重命名完成
            changed_count += 1
        elif item["changed"]:
            changed_count += 1

    return {
        "items": draft_items,
        "total": len(draft_items),
        "changedCount": changed_count,
        "conflictCount": conflict_count,
        "invalidCount": invalid_count,
        "canApply": changed_count > 0 and conflict_count == 0 and invalid_count == 0,
    }


def _execute_two_phase_rename(
    pairs: list[tuple[Path, Path]],
    on_progress: ProgressCallback | None = None,
) -> None:
    """
    两阶段原子重命名：先全部改为同目录唯一临时名，再改为最终目标名。
    任一步失败时自动回滚已变更文件，防止部分改名或循环命名撞车。
    """
    if not pairs:
        return

    token = uuid.uuid4().hex[:8]
    staged: list[tuple[Path, Path, Path]] = []  # (src, temp, dst)
    completed: list[tuple[Path, Path]] = []  # (temp, dst)

    total_steps = len(pairs) * 2
    step_index = 0

    try:
        # 阶段 1：src -> temp
        for idx, (src, dst) in enumerate(pairs):
            temp_path = src.parent / f".mtoto_tmp_{token}_{idx}_{src.name}"
            while temp_path.exists():
                temp_path = src.parent / f".mtoto_tmp_{uuid.uuid4().hex[:6]}_{idx}_{src.name}"
            os.rename(src, temp_path)
            staged.append((src, temp_path, dst))
            step_index += 1
            if on_progress:
                on_progress(int((step_index / total_steps) * 90), f"Staging ({idx + 1}/{len(pairs)})")

        # 阶段 2：temp -> dst
        for idx, (src, temp_path, dst) in enumerate(staged):
            os.rename(temp_path, dst)
            completed.append((src, dst))
            step_index += 1
            if on_progress:
                on_progress(int((step_index / total_steps) * 95), f"Renaming ({idx + 1}/{len(pairs)})")

    except OSError as exc:
        # 回滚阶段 2 已完成项：dst -> src
        for orig_src, final_dst in reversed(completed):
            if final_dst.exists() and not orig_src.exists():
                try:
                    os.rename(final_dst, orig_src)
                except OSError:
                    pass
        # 回滚阶段 1 残留临时项：temp -> src
        for orig_src, temp_path, _ in reversed(staged):
            if temp_path.exists() and not orig_src.exists():
                try:
                    os.rename(temp_path, orig_src)
                except OSError:
                    pass
        raise RuntimeError(f"Rename failed, automatic rollback attempted: {exc}") from exc


def apply_rename(
    file_paths: list[str],
    rules: dict[str, Any],
    on_progress: ProgressCallback | None = None,
    on_log: LogCallback | None = None,
) -> dict[str, Any]:
    """校验预览后执行批量重命名，并写入可撤销历史记录"""
    preview = preview_rename(file_paths, rules)
    if preview["conflictCount"] > 0 or preview["invalidCount"] > 0:
        raise ValueError(
            f"Found {preview['conflictCount']} conflict(s) and {preview['invalidCount']} invalid name(s). "
            "Please fix the rules before applying."
        )

    pairs: list[tuple[Path, Path]] = [
        (Path(item["sourcePath"]), Path(item["targetPath"]))
        for item in preview["items"]
        if item["changed"] and item["status"] == "ok"
    ]
    if not pairs:
        raise ValueError("No files need to be renamed")

    if on_log:
        on_log(f"Starting batch rename for {len(pairs)} file(s)", "info")

    _execute_two_phase_rename(pairs, on_progress=on_progress)

    batch_id = uuid.uuid4().hex[:12]
    record = {
        "batchId": batch_id,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "count": len(pairs),
        "undone": False,
        "mappings": [
            {"from": str(src), "to": str(dst)}
            for src, dst in pairs
        ],
    }
    history = _load_history()
    history.insert(0, record)
    _save_history(history)

    if on_progress:
        on_progress(100, f"Renamed {len(pairs)} file(s)")
    if on_log:
        on_log(f"Rename completed (batch ID: {batch_id}); you can undo it anytime", "info")

    return {
        "batchId": batch_id,
        "renamedCount": len(pairs),
        "mappings": record["mappings"],
    }


def list_rename_history() -> dict[str, Any]:
    """返回最近的重命名历史批次"""
    history = _load_history()
    return {
        "records": [
            {
                "batchId": rec.get("batchId", ""),
                "createdAt": rec.get("createdAt", ""),
                "count": rec.get("count", 0),
                "undone": bool(rec.get("undone", False)),
            }
            for rec in history
        ]
    }


def undo_rename(batch_id: str | None = None) -> dict[str, Any]:
    """撤销最近一次（或指定批次）的批量重命名"""
    history = _load_history()
    target_record: dict[str, Any] | None = None

    if batch_id:
        target_record = next((r for r in history if r.get("batchId") == batch_id), None)
    else:
        target_record = next((r for r in history if not r.get("undone")), None)

    if target_record is None:
        raise ValueError("No rename history available to undo")
    if target_record.get("undone"):
        raise ValueError("This batch has already been undone")

    mappings = target_record.get("mappings") or []
    reverse_pairs: list[tuple[Path, Path]] = []
    missing_files: list[str] = []

    for item in mappings:
        current_path = Path(item["to"])
        original_path = Path(item["from"])
        if not current_path.exists():
            missing_files.append(current_path.name)
            continue
        reverse_pairs.append((current_path, original_path))

    if missing_files:
        preview_names = ", ".join(missing_files[:5])
        raise RuntimeError(f"Cannot undo: the following files were moved or deleted: {preview_names}")

    # 校验目标原路径是否被外部新文件占用
    current_set = {str(src).lower() for src, _ in reverse_pairs}
    for _, dst in reverse_pairs:
        if dst.exists() and str(dst).lower() not in current_set:
            raise RuntimeError(f"Cannot undo: another file already exists at original path: {dst.name}")

    _execute_two_phase_rename(reverse_pairs)

    target_record["undone"] = True
    target_record["undoneAt"] = datetime.now(timezone.utc).isoformat()
    _save_history(history)

    return {
        "batchId": target_record["batchId"],
        "restoredCount": len(reverse_pairs),
    }
