"""批量重命名工具单元测试（覆盖规则组合、冲突检测、循环重命名与一键撤销）"""

from __future__ import annotations

from pathlib import Path

import pytest

from scripts.tools.batch_rename import (
    apply_rename,
    list_rename_history,
    preview_rename,
    scan_directory,
    undo_rename,
)


def test_scan_and_preview_rules(tmp_path: Path) -> None:
    (tmp_path / "Track A.MP3").write_text("a", encoding="utf-8")
    (tmp_path / "Track B.MP3").write_text("b", encoding="utf-8")
    (tmp_path / ".hidden").write_text("h", encoding="utf-8")

    scanned = scan_directory(str(tmp_path))
    assert scanned["count"] == 2

    file_paths = [f["path"] for f in scanned["files"]]
    preview = preview_rename(
        file_paths=file_paths,
        rules={
            "findText": "Track ",
            "replaceText": "Audio_",
            "caseMode": "lower",
            "prefix": "2026_",
            "numberingEnabled": True,
            "numberingPosition": "suffix",
            "numberingStart": 1,
            "numberingStep": 1,
            "numberingPadding": 2,
            "numberingSeparator": "_",
            "extMode": "lower",
        },
    )
    assert preview["canApply"] is True
    assert preview["changedCount"] == 2
    assert [i["targetName"] for i in preview["items"]] == [
        "2026_audio_a_01.mp3",
        "2026_audio_b_02.mp3",
    ]


def test_conflict_detection(tmp_path: Path) -> None:
    f1 = tmp_path / "a.txt"
    f2 = tmp_path / "b.txt"
    f1.write_text("1", encoding="utf-8")
    f2.write_text("2", encoding="utf-8")

    # 正则把全部主干替换成同一个词，必定触发批次内冲突
    preview = preview_rename(
        file_paths=[str(f1), str(f2)],
        rules={
            "findText": ".*",
            "replaceText": "same",
            "useRegex": True,
        },
    )
    assert preview["canApply"] is False
    assert preview["conflictCount"] == 2


def test_apply_cyclic_rename_and_undo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # 将历史文件隔离在临时目录，避免污染项目目录
    monkeypatch.setenv("MTOTOTOOLS_DATA_DIR", str(tmp_path / "data"))

    f1 = tmp_path / "1.txt"
    f2 = tmp_path / "2.txt"
    f1.write_text("content-1", encoding="utf-8")
    f2.write_text("content-2", encoding="utf-8")

    # 1.txt -> 2.txt, 2.txt -> 3.txt（顺序重命名会撞车，两阶段中转应完美通过）
    result = apply_rename(
        file_paths=[str(f1), str(f2)],
        rules={
            "findText": r"\d+",
            "replaceText": "",
            "useRegex": True,
            "numberingEnabled": True,
            "numberingStart": 2,
            "numberingPadding": 1,
            "numberingSeparator": "",
        },
    )
    assert result["renamedCount"] == 2
    assert not f1.exists()
    assert (tmp_path / "2.txt").read_text(encoding="utf-8") == "content-1"
    assert (tmp_path / "3.txt").read_text(encoding="utf-8") == "content-2"

    # 检查历史并执行一键撤销
    history = list_rename_history()
    assert len(history["records"]) == 1
    assert history["records"][0]["undone"] is False

    undo_res = undo_rename()
    assert undo_res["restoredCount"] == 2
    assert (tmp_path / "1.txt").read_text(encoding="utf-8") == "content-1"
    assert (tmp_path / "2.txt").read_text(encoding="utf-8") == "content-2"
    assert not (tmp_path / "3.txt").exists()
