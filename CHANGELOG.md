# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-21

### Added
- **Audio Splitter**: Waveform preview, multi-range extraction, split-point slicing, equal-duration splitting, stream-copy and re-encode export (`MP3`, `WAV`, `M4A`, `FLAC`).
- **Fast File Finder**: macOS Spotlight (`mdfind`) search with Rust direct-scan fallback, inline filters, QuickLook preview, Trash support, and Batch Rename handoff.
- **Folder Bookmarks**: Category organization, pinning, path validation, multi-terminal launch, JSON import/export, and single/batch folder backup with history.
- **Batch Rename**: Prefix/suffix, find/replace (regex), case conversion, numbering, extension rules, live conflict preview, and batch undo.
- **Text Diff**: CodeMirror 6 side-by-side and unified diff with in-place editing, chunk merge, multi-encoding I/O, and patch export.
- **Image Watermark**: Real-time text watermark canvas with drag positioning, 9-grid anchors, staggered tiling, presets, and batch export.
- **Internationalization (i18n)**: Bilingual English (default) and Simplified Chinese interface with runtime language switching in System & Settings.
- **Version Management**: Unified version sync/check script (`scripts/bump_version.py`) across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`, plus in-app version display.

### Changed
- Moved **System & Settings** entry to the bottom-left sidebar footer with version badge, and relocated `ffmpeg` environment status into the System & Settings view.
- Rewrote `README.md` (English) and added `README.zh-CN.md` (Simplified Chinese).

### Removed
- Removed the in-app "Future Roadmap" section from System & Settings.
