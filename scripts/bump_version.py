"""
mtototools 版本号同步与校验工具。
负责统一管理 package.json、src-tauri/tauri.conf.json 与 src-tauri/Cargo.toml 中的版本号。

用法：
  python3 scripts/bump_version.py --check
  python3 scripts/bump_version.py 0.2.0
  python3 scripts/bump_version.py patch | minor | major
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
PACKAGE_JSON = PROJECT_ROOT / "package.json"
TAURI_CONF = PROJECT_ROOT / "src-tauri" / "tauri.conf.json"
CARGO_TOML = PROJECT_ROOT / "src-tauri" / "Cargo.toml"

SEMVER_PATTERN = re.compile(
    r"^(?P<major>0|[1-9]\d*)\.(?P<minor>0|[1-9]\d*)\.(?P<patch>0|[1-9]\d*)"
    r"(?:-(?P<prerelease>[0-9A-Za-z.-]+))?$"
)
CARGO_VERSION_PATTERN = re.compile(
    r'(?ms)(^\[package\].*?^version\s*=\s*")([^"]+)(")'
)


def read_versions() -> dict[str, str]:
    """读取三处配置文件的当前版本号"""
    pkg = json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))
    tauri = json.loads(TAURI_CONF.read_text(encoding="utf-8"))
    cargo_text = CARGO_TOML.read_text(encoding="utf-8")
    cargo_match = CARGO_VERSION_PATTERN.search(cargo_text)
    if not cargo_match:
        raise ValueError("Unable to locate [package] version in src-tauri/Cargo.toml")

    return {
        "package.json": str(pkg["version"]),
        "src-tauri/tauri.conf.json": str(tauri["version"]),
        "src-tauri/Cargo.toml": cargo_match.group(2),
    }


def compute_next_version(current: str, target: str) -> str:
    """根据显式版本号或 patch/minor/major 计算目标版本号"""
    if SEMVER_PATTERN.match(target):
        return target

    match = SEMVER_PATTERN.match(current)
    if not match:
        raise ValueError(f"Current version '{current}' is not valid SemVer")

    major = int(match.group("major"))
    minor = int(match.group("minor"))
    patch = int(match.group("patch"))

    if target == "major":
        return f"{major + 1}.0.0"
    if target == "minor":
        return f"{major}.{minor + 1}.0"
    if target == "patch":
        return f"{major}.{minor}.{patch + 1}"

    raise ValueError(
        f"Invalid version target '{target}'. Use SemVer (e.g. 0.2.0) or patch/minor/major."
    )


def write_versions(version: str) -> None:
    """将目标版本号同步写入全部三处配置文件"""
    pkg = json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))
    pkg["version"] = version
    PACKAGE_JSON.write_text(
        json.dumps(pkg, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    tauri = json.loads(TAURI_CONF.read_text(encoding="utf-8"))
    tauri["version"] = version
    TAURI_CONF.write_text(
        json.dumps(tauri, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    cargo_text = CARGO_TOML.read_text(encoding="utf-8")
    updated_cargo, count = CARGO_VERSION_PATTERN.subn(
        rf"\g<1>{version}\g<3>",
        cargo_text,
        count=1,
    )
    if count != 1:
        raise ValueError("Failed to update version in src-tauri/Cargo.toml")
    CARGO_TOML.write_text(updated_cargo, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Sync or validate mtototools version across package.json, tauri.conf.json, and Cargo.toml."
    )
    parser.add_argument(
        "target",
        nargs="?",
        help="Explicit SemVer (e.g. 0.2.0) or bump keyword: patch | minor | major",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Validate that all version files are in sync",
    )
    args = parser.parse_args()

    versions = read_versions()
    unique_versions = set(versions.values())

    if args.check or not args.target:
        for file_path, ver in versions.items():
            sys.stdout.write(f"{file_path}: {ver}\n")
        if len(unique_versions) != 1:
            sys.stderr.write("Error: Version mismatch detected across config files.\n")
            return 1
        sys.stdout.write(f"OK: All config files are synced at v{next(iter(unique_versions))}.\n")
        return 0

    current = versions["package.json"]
    next_version = compute_next_version(current, args.target.strip())
    write_versions(next_version)
    sys.stdout.write(f"Updated version: {current} -> {next_version}\n")
    sys.stdout.write("Synced files: package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
