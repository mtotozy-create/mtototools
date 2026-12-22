/**
 * mtototools 全局前端类型定义
 */

export type ToolCategoryId = "media" | "files" | "image";

export type ToolId =
  | "audio-splitter"
  | "file-finder"
  | "folder-bookmarks"
  | "batch-rename"
  | "text-diff"
  | "image-watermark"
  | "settings";

export interface AppSettings {
  ffmpegPath: string;
  ffprobePath: string;
  defaultOutputDir: string;
  theme: "light" | "dark" | string;
}

export interface SystemStatus {
  platform: string;
  pythonVersion: string;
  pythonExecutable: string;
  ffmpegAvailable: boolean;
  ffmpegPath: string;
  ffmpegVersion: string;
  ffprobeAvailable: boolean;
  ffprobePath: string;
  ffprobeVersion: string;
  dataDir: string;
  settings: AppSettings;
}

export type JobStatus = "running" | "succeeded" | "failed";

export interface JobLog {
  level: string;
  message: string;
  timestamp: string;
}

export interface ToolJob<TResult = unknown> {
  id: string;
  tool: string;
  status: JobStatus;
  progress: number;
  message: string;
  logs: JobLog[];
  result: TResult | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

// ---- 音频拆分工具类型 ----

export type AudioSplitMode = "ranges" | "split_points" | "fixed_duration";
export type AudioExportMode = "copy" | "reencode";
export type AudioOutputFormat = "mp3" | "wav" | "m4a" | "flac";

export interface AudioMetadata {
  path: string;
  fileName: string;
  stem: string;
  extension: string;
  sizeBytes: number;
  duration: number;
  formatName: string;
  codec: string;
  sampleRate: number;
  channels: number;
  bitRate: number;
}

export interface AudioProbeResult {
  metadata: AudioMetadata;
  peaks: number[];
}

export interface AudioRangeItem {
  id: string;
  start: string;
  end: string;
  name: string;
}

export interface AudioSplitOutputItem {
  index: number;
  name: string;
  path: string;
  start: number;
  end: number;
  duration: number;
  sizeBytes: number;
}

export interface AudioSplitResult {
  sourcePath: string;
  outputDir: string;
  exportMode: AudioExportMode;
  count: number;
  outputs: AudioSplitOutputItem[];
}

// ---- 批量重命名工具类型 ----

export interface ScannedFile {
  path: string;
  name: string;
  extension: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface ScanDirectoryResult {
  directory: string;
  count: number;
  files: ScannedFile[];
}

export interface BatchRenameRules {
  findText: string;
  replaceText: string;
  useRegex: boolean;
  caseSensitive: boolean;
  caseMode: "keep" | "lower" | "upper" | "title";
  prefix: string;
  suffix: string;
  numberingEnabled: boolean;
  numberingPosition: "prefix" | "suffix";
  numberingStart: number;
  numberingStep: number;
  numberingPadding: number;
  numberingSeparator: string;
  extMode: "keep" | "lower" | "upper" | "custom";
  customExt: string;
}

export interface RenamePreviewItem {
  sourcePath: string;
  sourceName: string;
  targetPath: string;
  targetName: string;
  changed: boolean;
  status: "ok" | "unchanged" | "conflict" | "invalid";
  reason: string;
}

export interface RenamePreviewResult {
  items: RenamePreviewItem[];
  total: number;
  changedCount: number;
  conflictCount: number;
  invalidCount: number;
  canApply: boolean;
}

export interface RenameApplyResult {
  batchId: string;
  renamedCount: number;
  mappings: Array<{ from: string; to: string }>;
}

export interface RenameHistoryRecord {
  batchId: string;
  createdAt: string;
  count: number;
  undone: boolean;
}

export interface RenameHistoryResult {
  records: RenameHistoryRecord[];
}

export interface RenameUndoResult {
  batchId: string;
  restoredCount: number;
}

// ---- 图片加水印工具类型 ----

export interface ImageFileInfo {
  path: string;
  name: string;
  stem: string;
  extension: string;
  parentDir: string;
  sizeBytes: number;
}

export interface SavedImageResult {
  outputPath: string;
  outputDir: string;
  fileName: string;
  sizeBytes: number;
}

export type WatermarkLayoutMode = "single" | "tile";

export type WatermarkAnchor =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "middle-center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export type WatermarkSizeMode = "relative" | "fixed";

export type WatermarkOutputFormat = "original" | "jpeg" | "png" | "webp";

export interface WatermarkPositionRatio {
  /** 相对画布宽度的中心横坐标（0 ~ 1） */
  x: number;
  /** 相对画布高度的中心纵坐标（0 ~ 1） */
  y: number;
}

export interface WatermarkConfig {
  text: string;
  fontFamily: string;
  customFontFamily: string;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
  sizeMode: WatermarkSizeMode;
  /** 自适应模式：占图片短边的百分比（1 ~ 25） */
  relativeSize: number;
  /** 固定模式：像素字号（12 ~ 320） */
  fixedSize: number;
  lineHeight: number;
  color: string;
  /** 透明度（0.05 ~ 1） */
  opacity: number;
  /** 旋转角度（-180 ~ 180） */
  rotation: number;

  shadowEnabled: boolean;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;

  strokeEnabled: boolean;
  strokeColor: string;
  strokeWidth: number;

  layoutMode: WatermarkLayoutMode;
  anchor: WatermarkAnchor;
  /** 水平边距占画布宽度的百分比（0 ~ 30） */
  marginX: number;
  /** 垂直边距占画布高度的百分比（0 ~ 30） */
  marginY: number;
  /** 用户在画布上手动拖拽后的相对坐标；为 null 时按九宫格锚点定位 */
  customPosition: WatermarkPositionRatio | null;

  /** 全屏平铺水平间距倍数（相对文字块宽度或字号） */
  tileGapX: number;
  /** 全屏平铺垂直间距倍数 */
  tileGapY: number;
  /** 平铺是否启用奇数行交错排布 */
  tileStagger: boolean;
}

export interface WatermarkPreset {
  id: string;
  name: string;
  builtin?: boolean;
  config: WatermarkConfig;
}

export interface WatermarkExportOptions {
  outputDir: string;
  suffix: string;
  format: WatermarkOutputFormat;
  /** JPG / WebP 压缩质量（0.1 ~ 1） */
  quality: number;
}

// ---- 文件查找工具类型 ----

export type FileSearchScope = "home" | "desktop" | "downloads" | "all" | "custom";
export type FileSearchCategory =
  | "all"
  | "document"
  | "image"
  | "media"
  | "archive"
  | "code"
  | "folder";
export type FileSizeFilter = "any" | "lt1mb" | "1to10mb" | "10to100mb" | "gt100mb";
export type FileModifiedFilter = "any" | "today" | "7d" | "30d" | "365d";
export type FileSortBy = "relevance" | "modified" | "size" | "name";
export type FileSortOrder = "asc" | "desc";

export interface FileSearchRequest {
  query: string;
  scope: FileSearchScope;
  customDir: string | null;
  category: FileSearchCategory;
  sizeFilter: FileSizeFilter;
  modifiedFilter: FileModifiedFilter;
  useRegex: boolean;
  includeHidden: boolean;
  sortBy: FileSortBy;
  sortOrder: FileSortOrder;
  limit?: number;
}

export interface FileSearchItem {
  path: string;
  name: string;
  parentDir: string;
  extension: string;
  isDir: boolean;
  sizeBytes: number;
  modifiedMs: number;
  score: number;
}

export interface FileSearchResponse {
  items: FileSearchItem[];
  engine: "spotlight" | "direct_scan" | string;
  rootPath: string;
  totalMatched: number;
  truncated: boolean;
  elapsedMs: number;
  cancelled: boolean;
  notice: string | null;
}

export interface FinderPresets {
  homeDir: string;
  desktopDir: string;
  downloadsDir: string;
}

export interface TrashResult {
  trashedCount: number;
  failed: string[];
}

// ---- 文本差异比对工具类型 ----

export type TextDiffViewMode = "split" | "unified";

export type TextDiffLanguage =
  | "auto"
  | "plain"
  | "json"
  | "javascript"
  | "typescript"
  | "python"
  | "markdown"
  | "html"
  | "css"
  | "yaml"
  | "xml"
  | "sql";

export interface TextFileReadResult {
  path: string;
  name: string;
  extension: string;
  sizeBytes: number;
  encoding: string;
  lineEnding: string;
  content: string;
}

export interface TextFileWriteResult {
  path: string;
  name: string;
  sizeBytes: number;
  encoding: string;
  lineEnding: string;
}

export interface TextDiffOptions {
  viewMode: TextDiffViewMode;
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
  ignoreLineEndings: boolean;
  collapseUnchanged: boolean;
  wordWrap: boolean;
  language: TextDiffLanguage;
}

export interface TextDiffStats {
  chunkCount: number;
  addedLines: number;
  removedLines: number;
  isIdentical: boolean;
}

// ---- 文件夹收藏工具类型 ----

export interface BookmarkCategory {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface FolderBookmark {
  id: string;
  name: string;
  path: string;
  categoryId: string | null;
  note: string;
  pinned: boolean;
  iconColor?: string | null;
  createdAt: string;
  lastOpenedAt: string | null;
  backupDir?: string | null;
  lastBackupAt?: string | null;
  lastBackupOutputPath?: string | null;
}

export interface BackupHistoryEntry {
  bookmarkId: string;
  bookmarkName: string;
  sourcePath: string;
  outputPath: string;
  filesCopied: number;
  bytesCopied: number;
  status: "succeeded" | "failed" | "cancelled" | string;
  error: string | null;
}

export interface BackupHistoryRecord {
  id: string;
  createdAt: string;
  mode: "single" | "batch" | string;
  targetDir: string;
  skipCacheDirs: boolean;
  totalFolders: number;
  succeededFolders: number;
  totalFiles: number;
  totalBytes: number;
  durationMs: number;
  status: "succeeded" | "partial" | "failed" | "cancelled" | string;
  items: BackupHistoryEntry[];
}

export interface FolderBookmarksStore {
  version: number;
  defaultTerminal: string | null;
  defaultBackupDir?: string | null;
  skipCacheDirs?: boolean;
  categories: BookmarkCategory[];
  bookmarks: FolderBookmark[];
  backupHistory?: BackupHistoryRecord[];
}

export interface BackupTaskItem {
  bookmarkId: string;
  bookmarkName: string;
  sourcePath: string;
  targetDir: string;
}

export interface BackupProgressPayload {
  jobId: string;
  status: "scanning" | "running" | "succeeded" | "partial" | "failed" | "cancelled" | string;
  currentFolderName: string;
  currentFolderIndex: number;
  totalFolders: number;
  copiedFiles: number;
  totalFiles: number;
  copiedBytes: number;
  totalBytes: number;
  currentFile: string;
  record: BackupHistoryRecord | null;
  error: string | null;
}

export interface TerminalApp {
  id: string;
  name: string;
  available: boolean;
}

export interface PathValidationItem {
  path: string;
  exists: boolean;
  isDir: boolean;
  resolvedName: string;
}

export type BookmarkSortBy = "lastOpened" | "name" | "createdAt";
export type BookmarkViewMode = "list" | "grid";
