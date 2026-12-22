import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  AudioProbeResult,
  BackupTaskItem,
  BatchRenameRules,
  FileSearchRequest,
  FileSearchResponse,
  FinderPresets,
  FolderBookmarksStore,
  ImageFileInfo,
  PathValidationItem,
  RenameHistoryResult,
  RenamePreviewResult,
  RenameUndoResult,
  SavedImageResult,
  ScanDirectoryResult,
  SystemStatus,
  TerminalApp,
  TextFileReadResult,
  TextFileWriteResult,
  ToolJob,
  TrashResult
} from "../types";

/**
 * 获取当前系统与外部依赖（Python / ffmpeg / ffprobe）状态
 */
export function getSystemStatus(): Promise<SystemStatus> {
  return invoke<SystemStatus>("system_status");
}

/**
 * 读取应用设置
 */
export function getSettings(): Promise<AppSettings> {
  return invoke<AppSettings>("get_settings");
}

/**
 * 更新应用设置
 */
export function updateSettings(settings: Partial<AppSettings>): Promise<AppSettings> {
  return invoke<AppSettings>("update_settings", { settings });
}

/**
 * 调用系统文件管理器打开指定文件或目录
 */
export function openPath(path: string): Promise<void> {
  return invoke<void>("open_path", { path });
}

/**
 * 调用同步类工具命令
 */
export function invokeToolSync<T>(command: string, payload: Record<string, unknown>): Promise<T> {
  return invoke<T>("invoke_tool_sync", { command, payload });
}

/**
 * 启动异步长耗时工具任务，返回任务 ID
 */
export function runToolJob(
  tool: string,
  payload: Record<string, unknown>
): Promise<{ jobId: string }> {
  return invoke<{ jobId: string }>("run_tool_job", { tool, payload });
}

/**
 * 查询单个异步任务的最新快照
 */
export function getJob<T = unknown>(jobId: string): Promise<ToolJob<T>> {
  return invoke<ToolJob<T>>("get_job", { jobId });
}

// ---- 具体工具便捷封装 ----

/**
 * 读取音频元信息与波形峰值数组
 */
export function probeAudioAndWaveform(
  inputPath: string,
  peaksCount = 360
): Promise<AudioProbeResult> {
  return invokeToolSync<AudioProbeResult>("audio_probe_and_waveform", {
    inputPath,
    peaksCount
  });
}

/**
 * 扫描目录获取待重命名文件列表
 */
export function scanRenameDirectory(
  inputDir: string,
  includeSubdirs = false,
  includeHidden = false
): Promise<ScanDirectoryResult> {
  return invokeToolSync<ScanDirectoryResult>("batch_rename_scan_dir", {
    inputDir,
    includeSubdirs,
    includeHidden
  });
}

/**
 * 获取批量重命名实时预览与冲突检测结果
 */
export function previewBatchRename(
  filePaths: string[],
  rules: BatchRenameRules
): Promise<RenamePreviewResult> {
  return invokeToolSync<RenamePreviewResult>("batch_rename_preview", {
    filePaths,
    rules
  });
}

/**
 * 查询批量重命名历史记录
 */
export function getRenameHistory(): Promise<RenameHistoryResult> {
  return invokeToolSync<RenameHistoryResult>("batch_rename_history", {});
}

/**
 * 撤销最近一次或指定批次的批量重命名
 */
export function undoBatchRename(batchId?: string): Promise<RenameUndoResult> {
  return invokeToolSync<RenameUndoResult>("batch_rename_undo", {
    batchId: batchId ?? null
  });
}

// ---- 图片处理工具 Rust 命令封装 ----

/**
 * 扫描一组文件或目录路径，返回支持的图片文件列表
 */
export function scanImagePaths(
  paths: string[],
  includeSubdirs = false
): Promise<ImageFileInfo[]> {
  return invoke<ImageFileInfo[]>("scan_image_paths", {
    paths,
    includeSubdirs
  });
}

/**
 * 将渲染完成的图片字节数据安全写入本地磁盘（自动防重名、不覆盖原图）
 */
export function saveWatermarkedImage(params: {
  sourcePath: string;
  outputDir: string;
  suffix: string;
  extension: string;
  data: Uint8Array;
}): Promise<SavedImageResult> {
  return invoke<SavedImageResult>("save_watermarked_image", {
    sourcePath: params.sourcePath,
    outputDir: params.outputDir.trim() ? params.outputDir.trim() : null,
    suffix: params.suffix,
    extension: params.extension,
    data: Array.from(params.data)
  });
}

// ---- 文件查找工具 Rust 命令封装 ----

/**
 * 获取用户主目录、桌面、下载目录等常用搜索起点
 */
export function getFinderPresets(): Promise<FinderPresets> {
  return invoke<FinderPresets>("get_finder_presets");
}

/**
 * 执行文件查找（macOS Spotlight 主引擎 + Rust 目录直扫兜底）
 */
export function searchFiles(request: FileSearchRequest): Promise<FileSearchResponse> {
  return invoke<FileSearchResponse>("search_files", { request });
}

/**
 * 在 macOS Finder / 系统文件管理器中定位并高亮文件
 */
export function revealInFinder(path: string): Promise<void> {
  return invoke<void>("reveal_in_finder", { path });
}

/**
 * 调用 macOS 原生 QuickLook 快速预览文件
 */
export function quickLookFile(path: string): Promise<void> {
  return invoke<void>("quick_look_file", { path });
}

/**
 * 将选中的文件安全移至系统废纸篓
 */
export function moveToTrash(paths: string[]): Promise<TrashResult> {
  return invoke<TrashResult>("move_to_trash", { paths });
}

// ---- 文本差异比对工具 Rust 命令封装 ----

/**
 * 安全读取本地文本文件（≤ 10MB、二进制拦截、UTF-8/GBK/UTF-16 编码与换行符识别）
 */
export function readTextFile(path: string): Promise<TextFileReadResult> {
  return invoke<TextFileReadResult>("read_text_file", { path });
}

/**
 * 将编辑或合并后的文本写回本地文件（支持保持原编码与换行符）
 */
export function writeTextFile(params: {
  path: string;
  content: string;
  encoding?: string;
  lineEnding?: string;
}): Promise<TextFileWriteResult> {
  return invoke<TextFileWriteResult>("write_text_file", {
    path: params.path,
    content: params.content,
    encoding: params.encoding ?? null,
    lineEnding: params.lineEnding ?? null
  });
}

// ---- 文件夹收藏工具 Rust 命令封装 ----

/**
 * 读取本地持久化的文件夹收藏配置
 */
export function loadFolderBookmarks(): Promise<FolderBookmarksStore> {
  return invoke<FolderBookmarksStore>("load_folder_bookmarks");
}

/**
 * 原子保存文件夹收藏配置到本地 JSON
 */
export function saveFolderBookmarks(
  store: FolderBookmarksStore
): Promise<FolderBookmarksStore> {
  return invoke<FolderBookmarksStore>("save_folder_bookmarks", { store });
}

/**
 * 批量校验文件夹路径是否存在且为有效目录
 */
export function validateFolderPaths(paths: string[]): Promise<PathValidationItem[]> {
  return invoke<PathValidationItem[]>("validate_folder_paths", { paths });
}

/**
 * 自动探测本机已安装的常见命令行终端工具
 */
export function listAvailableTerminals(): Promise<TerminalApp[]> {
  return invoke<TerminalApp[]>("list_available_terminals");
}

/**
 * 在指定命令行终端中打开目标文件夹
 */
export function openInTerminal(path: string, terminalId?: string | null): Promise<void> {
  return invoke<void>("open_in_terminal", {
    path,
    terminalId: terminalId ?? null
  });
}

/**
 * 导出文件夹收藏配置到指定 JSON 文件
 */
export function exportFolderBookmarks(
  store: FolderBookmarksStore,
  targetPath: string
): Promise<void> {
  return invoke<void>("export_folder_bookmarks", { store, targetPath });
}

/**
 * 从指定 JSON 文件导入并校验收藏配置
 */
export function importFolderBookmarks(sourcePath: string): Promise<FolderBookmarksStore> {
  return invoke<FolderBookmarksStore>("import_folder_bookmarks", { sourcePath });
}

/**
 * 启动后台异步文件夹备份任务，返回任务 ID
 */
export function startFolderBackup(params: {
  mode: "single" | "batch";
  items: BackupTaskItem[];
  skipCacheDirs: boolean;
}): Promise<string> {
  return invoke<string>("start_folder_backup", {
    mode: params.mode,
    items: params.items,
    skipCacheDirs: params.skipCacheDirs
  });
}

/**
 * 取消正在运行的文件夹备份任务
 */
export function cancelFolderBackup(jobId: string): Promise<void> {
  return invoke<void>("cancel_folder_backup", { jobId });
}
