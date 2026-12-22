/**
 * 英文默认翻译字典（作为类型基准，所有语言文件必须与其保持完全一致的键结构）
 */
export const en = {
  app: {
    subtitle: "Desktop Utility Suite",
    expandSidebar: "Expand navigation sidebar",
    collapseSidebar: "Collapse sidebar",
    toolNavAria: "Tool navigation"
  },
  categories: {
    media: "Audio & Video",
    files: "File Management",
    image: "Image Processing"
  },
  tools: {
    "audio-splitter": {
      name: "Audio Splitter",
      shortDesc: "Visual waveform markers for multi-range extraction, split points, and equal-duration slicing"
    },
    "file-finder": {
      name: "Fast File Finder",
      shortDesc: "macOS Spotlight search + direct scan fallback with inline filters, QuickLook, and batch actions"
    },
    "folder-bookmarks": {
      name: "Folder Bookmarks",
      shortDesc: "Organize frequent folders with pinning, quick open, multi-terminal launch, and backup"
    },
    "batch-rename": {
      name: "Batch Rename",
      shortDesc: "Combine prefix, replace, regex, and numbering rules with live preview and one-click undo"
    },
    "text-diff": {
      name: "Text Diff",
      shortDesc: "Side-by-side editing with live diff highlights, chunk merge, multi-encoding I/O, and patch copy"
    },
    "image-watermark": {
      name: "Image Watermark",
      shortDesc: "Live text watermark preview with drag positioning, tiled overlay, presets, and batch export"
    },
    settings: {
      name: "System Settings",
      shortDesc: "Inspect Python / ffmpeg environment, configure custom paths, language, and app version"
    }
  },
  common: {
    browse: "Browse",
    open: "Open",
    save: "Save",
    saving: "Saving...",
    cancel: "Cancel",
    delete: "Delete",
    clear: "Clear",
    reset: "Reset",
    refresh: "Refresh",
    copy: "Copy",
    copied: "Copied",
    close: "Close",
    confirm: "Confirm",
    loading: "Loading...",
    unknown: "Unknown"
  },
  job: {
    submitFailed: "Failed to start task",
    running: "Processing...",
    succeeded: "Completed",
    failed: "Failed"
  },
  settings: {
    title: "System Status & Settings",
    desc: "Check Python Worker and media dependency (ffmpeg / ffprobe) status, configure custom binary paths, language, and version info.",
    recheckEnv: "Re-check Environment",
    savedMsg: "Settings saved and environment re-checked.",
    languageCardTitle: "Language",
    languageLabel: "Interface Language",
    languageHint: "English is the default language. Changes take effect immediately.",
    langEn: "English",
    langZh: "简体中文 (Simplified Chinese)",
    envCardTitle: "Runtime Environment Check",
    checkingEnv: "Checking runtime environment...",
    ffmpegStatusReady: "ffmpeg ready",
    ffmpegStatusMissing: "ffmpeg not configured",
    pythonWorker: "Python Worker ({version})",
    ffmpegMissingHint: "Not detected. Install ffmpeg or specify a custom binary path below.",
    ffprobeMissingHint: "Not detected. Usually installed alongside ffmpeg.",
    dataDir: "Data & Config Directory",
    customPathCardTitle: "Custom Dependency Paths (leave blank to auto-detect from PATH)",
    ffmpegPathLabel: "ffmpeg Executable Path",
    ffmpegPathPlaceholder: "e.g. /opt/homebrew/bin/ffmpeg (leave blank for auto-detection)",
    ffprobePathLabel: "ffprobe Executable Path",
    ffprobePathPlaceholder: "Leave blank to auto-detect next to ffmpeg or in PATH",
    selectBinaryTitle: "Select {field} executable",
    saveConfig: "Save Configuration",
    aboutCardTitle: "About & Version",
    appVersionLabel: "Application Version",
    authorLabel: "Author",
    platformLabel: "Operating System"
  }
} as const;

type DeepStringRecord<T> = {
  [K in keyof T]: T[K] extends string ? string : DeepStringRecord<T[K]>;
};

export type TranslationDict = DeepStringRecord<typeof en>;
