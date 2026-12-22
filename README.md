# mtototools

English | [简体中文](./README.zh-CN.md)

A fast, local-first desktop utility suite built with **Tauri v2 + React + TypeScript + Rust + Python Worker**.

## Features

### Audio & Video
- **Audio Splitter**:
  - Three splitting modes: custom multi-range extraction, split-point slicing, and equal-duration segmentation.
  - Built-in audio player and lightweight waveform visualization with click-to-seek, keyboard marker shortcuts, and two-way sync with `HH:MM:SS.ms` inputs.
  - Supports lossless fast export (stream copy) and accurate re-encoding (`MP3`, `WAV`, `M4A`, `FLAC`).

### File Management
- **Fast File Finder**:
  - Powered by macOS Spotlight (`mdfind`) with an automatic Rust directory-scan fallback.
  - Supports inline query filters, category/size/modified-time filtering, regex matching, QuickLook preview, reveal in Finder, move to Trash, and one-click send to Batch Rename.
- **Folder Bookmarks**:
  - Organize frequently used directories by color-coded categories, with pinning, notes, search, list/grid view, and path validation.
  - Quick open in system file manager or launch directly in your preferred terminal (Terminal, iTerm2, Warp, Alacritty, Kitty, WezTerm, Ghostty, etc.).
  - Supports single/batch folder backup (with cache-directory exclusion, live progress, cancellation, and backup history) and JSON import/export.
- **Batch Rename**:
  - Combine prefix, suffix, find/replace (including regex), case normalization, sequential numbering, and extension rules.
  - Real-time before/after preview with duplicate/invalid-character detection and one-click batch undo.
- **Text Diff**:
  - Dual-pane side-by-side and unified diff powered by CodeMirror 6 Merge, with in-place editing, chunk-level merge, syntax highlighting, and patch copy.
  - Supports multi-encoding detection and preservation (UTF-8, GBK, UTF-16) and line-ending handling (LF / CRLF).

### Image Processing
- **Image Watermark**:
  - Real-time canvas preview for text watermarks supporting single-point drag positioning, 9-grid anchor alignment, and full-canvas staggered diagonal tiling.
  - Customizable typography, opacity, rotation, drop shadow, stroke, reusable presets, and safe batch export (`Original`, `JPEG`, `PNG`, `WebP`) without overwriting source files.

### System & Settings
- **Environment Diagnostics**: Inspect Python Worker, `ffmpeg`, and `ffprobe` availability and configure custom binary paths.
- **Bilingual UI**: English by default with instant switching to Simplified Chinese (`简体中文`).
- **Version Management**: Unified Semantic Versioning across frontend, Tauri, and Rust manifests.

## Tech Stack

- **Desktop Shell & Native Commands**: Tauri v2 (Rust)
- **Frontend UI**: React 19, TypeScript, Vite, CodeMirror 6, Lucide Icons
- **Media & Batch Worker**: Python >= 3.10 (standard library only) + `ffmpeg` / `ffprobe`

## Prerequisites

- **Node.js** >= 18
- **Rust / Cargo** (stable toolchain)
- **Python** >= 3.10
- **ffmpeg** and **ffprobe** (required for Audio Splitter; custom paths can be configured in *System & Settings*)

## Getting Started

```bash
# Install frontend dependencies
npm install

# Run desktop app in development mode
npm run tauri:dev

# Type-check and build frontend bundle
npm run build

# Build production desktop installers
npm run tauri:build

# Run Python unit tests
pytest
```

## Version Management

Application versions are synchronized across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` via [scripts/bump_version.py](./scripts/bump_version.py).

```bash
# Verify all version manifests are in sync
npm run version:check

# Bump version (supports patch | minor | major | explicit SemVer)
npm run version:bump -- patch
npm run version:bump -- 0.2.0
```

See [CHANGELOG.md](./CHANGELOG.md) for release history.
