import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BookmarkPlus,
  Bold,
  CheckCircle2,
  FolderOpen,
  Grid2x2,
  ImagePlus,
  Italic,
  LayoutGrid,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X
} from "lucide-react";
import { useI18n } from "../../i18n";
import { openPath, saveWatermarkedImage, scanImagePaths } from "../../lib/api";
import type {
  ImageFileInfo,
  WatermarkAnchor,
  WatermarkConfig,
  WatermarkExportOptions,
  WatermarkOutputFormat,
  WatermarkPositionRatio,
  WatermarkPreset
} from "../../types";
import {
  BUILTIN_PRESETS,
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_WATERMARK_CONFIG,
  FONT_OPTIONS,
  QUICK_COLORS,
  getBuiltinPresets,
  loadCustomPresets,
  saveCustomPresets
} from "./presets";
import { WatermarkPreviewCanvas } from "./WatermarkPreviewCanvas";
import { renderAndEncodeImage } from "./watermarkRenderer";

interface ImageWatermarkToolProps {
  /** 当前工具页是否处于可见激活状态（用于控制窗口级文件拖拽响应） */
  isActive: boolean;
}

interface ExportProgressState {
  running: boolean;
  current: number;
  total: number;
  currentFile: string;
  succeeded: number;
  failed: number;
  cancelled: boolean;
  outputDirs: string[];
  errors: Array<{ fileName: string; reason: string }>;
}

const ANCHOR_ITEMS: Array<{ value: WatermarkAnchor; label: string; labelEn: string }> = [
  { value: "top-left", label: "左上", labelEn: "TL" },
  { value: "top-center", label: "上中", labelEn: "TC" },
  { value: "top-right", label: "右上", labelEn: "TR" },
  { value: "middle-left", label: "左中", labelEn: "ML" },
  { value: "middle-center", label: "居中", labelEn: "C" },
  { value: "middle-right", label: "右中", labelEn: "MR" },
  { value: "bottom-left", label: "左下", labelEn: "BL" },
  { value: "bottom-center", label: "下中", labelEn: "BC" },
  { value: "bottom-right", label: "右下", labelEn: "BR" }
];

const INITIAL_EXPORT_STATE: ExportProgressState = {
  running: false,
  current: 0,
  total: 0,
  currentFile: "",
  succeeded: 0,
  failed: 0,
  cancelled: false,
  outputDirs: [],
  errors: []
};

/**
 * 图片加水印工具主工作台：
 * - 支持单张/批量图片导入、目录扫描与窗口拖拽
 * - 前端 Canvas 实时所见即所得预览，支持单点九宫格/画布拖拽与全屏斜纹平铺
 * - 导出与预览共用同一套渲染逻辑，自动防重名写盘、不覆盖原图
 */
export function ImageWatermarkTool({ isActive }: ImageWatermarkToolProps) {
  const { pick, locale } = useI18n();
  const [images, setImages] = useState<ImageFileInfo[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [dimensionsMap, setDimensionsMap] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [includeSubdirs, setIncludeSubdirs] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [config, setConfig] = useState<WatermarkConfig>(DEFAULT_WATERMARK_CONFIG);
  const [exportOptions, setExportOptions] = useState<WatermarkExportOptions>(
    DEFAULT_EXPORT_OPTIONS
  );

  // 预设管理状态
  const [customPresets, setCustomPresets] = useState<WatermarkPreset[]>(() =>
    loadCustomPresets()
  );
  const [activePresetId, setActivePresetId] = useState<string>(BUILTIN_PRESETS[0].id);
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");

  // 批量导出状态与取消标记
  const [exportState, setExportState] = useState<ExportProgressState>(INITIAL_EXPORT_STATE);
  const cancelRequestedRef = useRef(false);

  const builtinPresets = useMemo(() => getBuiltinPresets(locale), [locale]);

  const allPresets = useMemo(
    () => [...builtinPresets, ...customPresets],
    [builtinPresets, customPresets]
  );

  const selectedImage = useMemo(() => {
    if (images.length === 0) {
      return null;
    }
    return images.find((img) => img.path === selectedPath) ?? images[0];
  }, [images, selectedPath]);

  const mergeScannedImages = useCallback(
    (incoming: ImageFileInfo[]) => {
      if (incoming.length === 0) {
        setImportError(
          pick(
            "No supported image files found (supports JPG / PNG / WebP / BMP / GIF)",
            "未找到支持的图片文件（支持 JPG / PNG / WebP / BMP / GIF）"
          )
        );
        return;
      }
      setImportError(null);
      setImages((prev) => {
        const existingPaths = new Set(prev.map((item) => item.path));
        const added = incoming.filter((item) => !existingPaths.has(item.path));
        const next = [...prev, ...added];
        setSelectedPath((current) => current ?? next[0]?.path ?? null);
        return next;
      });
    },
    [pick]
  );

  // 监听 Tauri 原生文件拖拽事件（仅在当前工具激活时生效）
  useEffect(() => {
    if (!isActive) {
      setIsDragOver(false);
      return;
    }

    let unlisten: (() => void) | null = null;
    let disposed = false;

    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          setIsDragOver(true);
        } else if (event.payload.type === "leave") {
          setIsDragOver(false);
        } else if (event.payload.type === "drop") {
          setIsDragOver(false);
          const droppedPaths = event.payload.paths;
          if (droppedPaths && droppedPaths.length > 0) {
            try {
              const scanned = await scanImagePaths(droppedPaths, includeSubdirs);
              mergeScannedImages(scanned);
            } catch (error) {
              setImportError(error instanceof Error ? error.message : String(error));
            }
          }
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // 非 Tauri 浏览器预览环境下静默跳过
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isActive, includeSubdirs, mergeScannedImages]);

  const handleSelectFiles = useCallback(async () => {
    const selected = await open({
      multiple: true,
      title: pick("Select images to watermark", "选择要加水印的图片"),
      filters: [
        {
          name: pick("Image Files", "图片文件"),
          extensions: ["jpg", "jpeg", "png", "webp", "bmp", "gif"]
        }
      ]
    });
    if (!selected) {
      return;
    }
    const list = Array.isArray(selected) ? selected : [selected];
    try {
      const scanned = await scanImagePaths(list, false);
      mergeScannedImages(scanned);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  }, [mergeScannedImages, pick]);

  const handleSelectDirectory = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select folder containing images", "选择包含图片的文件夹")
    });
    if (!selected || Array.isArray(selected)) {
      return;
    }
    try {
      const scanned = await scanImagePaths([selected], includeSubdirs);
      mergeScannedImages(scanned);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  }, [includeSubdirs, mergeScannedImages, pick]);

  const handleSelectOutputDir = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: pick("Select output directory for watermarked images", "选择水印图片输出目录")
    });
    if (!selected || Array.isArray(selected)) {
      return;
    }
    setExportOptions((prev) => ({ ...prev, outputDir: selected }));
  }, [pick]);

  const handleRemoveImage = useCallback((pathToRemove: string) => {
    setImages((prev) => {
      const next = prev.filter((item) => item.path !== pathToRemove);
      setSelectedPath((current) => {
        if (current !== pathToRemove) {
          return current;
        }
        return next[0]?.path ?? null;
      });
      return next;
    });
  }, []);

  const handleClearImages = useCallback(() => {
    setImages([]);
    setSelectedPath(null);
    setImportError(null);
    setExportState(INITIAL_EXPORT_STATE);
  }, []);

  const handleDimensionsLoaded = useCallback(
    (path: string, width: number, height: number) => {
      setDimensionsMap((prev) => {
        const existing = prev[path];
        if (existing && existing.width === width && existing.height === height) {
          return prev;
        }
        return { ...prev, [path]: { width, height } };
      });
    },
    []
  );

  const updateConfig = useCallback(
    <K extends keyof WatermarkConfig>(key: K, value: WatermarkConfig[K]) => {
      setConfig((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const handleChangeCustomPosition = useCallback(
    (pos: WatermarkPositionRatio | null) => {
      setConfig((prev) => ({ ...prev, customPosition: pos }));
    },
    []
  );

  const handleSelectAnchor = useCallback((anchor: WatermarkAnchor) => {
    setConfig((prev) => ({
      ...prev,
      anchor,
      customPosition: null
    }));
  }, []);

  const handleApplyPreset = useCallback(
    (presetId: string) => {
      const target = allPresets.find((item) => item.id === presetId);
      if (!target) {
        return;
      }
      setActivePresetId(presetId);
      setConfig({ ...target.config });
    },
    [allPresets]
  );

  const handleConfirmSavePreset = useCallback(() => {
    const trimmedName = newPresetName.trim();
    if (!trimmedName) {
      return;
    }
    const created: WatermarkPreset = {
      id: `custom-${Date.now()}`,
      name: trimmedName,
      builtin: false,
      config: { ...config }
    };
    const next = [...customPresets, created];
    setCustomPresets(next);
    saveCustomPresets(next);
    setActivePresetId(created.id);
    setNewPresetName("");
    setSavingPreset(false);
  }, [config, customPresets, newPresetName]);

  const handleDeleteCustomPreset = useCallback(
    (presetId: string) => {
      const next = customPresets.filter((item) => item.id !== presetId);
      setCustomPresets(next);
      saveCustomPresets(next);
      if (activePresetId === presetId) {
        setActivePresetId(BUILTIN_PRESETS[0].id);
      }
    },
    [activePresetId, customPresets]
  );

  const handleResetConfig = useCallback(() => {
    setConfig({ ...DEFAULT_WATERMARK_CONFIG });
    setActivePresetId(BUILTIN_PRESETS[0].id);
  }, []);

  const handleStartExport = useCallback(async () => {
    if (images.length === 0 || !config.text.trim() || exportState.running) {
      return;
    }

    cancelRequestedRef.current = false;
    const outputDirSet = new Set<string>();
    const errors: Array<{ fileName: string; reason: string }> = [];
    let succeeded = 0;
    let failed = 0;

    setExportState({
      running: true,
      current: 0,
      total: images.length,
      currentFile: images[0].name,
      succeeded: 0,
      failed: 0,
      cancelled: false,
      outputDirs: [],
      errors: []
    });

    for (let index = 0; index < images.length; index += 1) {
      if (cancelRequestedRef.current) {
        break;
      }

      const item = images[index];
      setExportState((prev) => ({
        ...prev,
        current: index,
        currentFile: item.name
      }));

      try {
        const { bytes, extension } = await renderAndEncodeImage({
          imageSrc: convertFileSrc(item.path),
          sourceExtension: item.extension,
          config,
          format: exportOptions.format,
          quality: exportOptions.quality
        });

        const saved = await saveWatermarkedImage({
          sourcePath: item.path,
          outputDir: exportOptions.outputDir,
          suffix: exportOptions.suffix,
          extension,
          data: bytes
        });

        succeeded += 1;
        outputDirSet.add(saved.outputDir);
      } catch (error) {
        failed += 1;
        errors.push({
          fileName: item.name,
          reason: error instanceof Error ? error.message : String(error)
        });
      }

      setExportState({
        running: true,
        current: index + 1,
        total: images.length,
        currentFile: item.name,
        succeeded,
        failed,
        cancelled: false,
        outputDirs: Array.from(outputDirSet),
        errors: [...errors]
      });

      // 让出主线程一帧，确保进度条流畅更新且取消按钮可及时响应
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }

    setExportState((prev) => ({
      ...prev,
      running: false,
      cancelled: cancelRequestedRef.current
    }));
  }, [config, exportOptions, exportState.running, images]);

  const handleCancelExport = useCallback(() => {
    cancelRequestedRef.current = true;
  }, []);

  const exportPercent =
    exportState.total > 0
      ? Math.round((exportState.current / exportState.total) * 100)
      : 0;

  const canExport =
    images.length > 0 && config.text.trim().length > 0 && !exportState.running;

  const showQualitySlider =
    exportOptions.format === "jpeg" ||
    exportOptions.format === "webp" ||
    exportOptions.format === "original";

  return (
    <div className="tool-page wm-page">
      <header className="page-header">
        <div>
          <h1>{pick("Image Watermark", "图片加水印")}</h1>
          <p className="page-desc">
            {pick(
              "Batch import, live canvas preview, single-point drag or full-screen diagonal tiling, with non-destructive export",
              "支持批量导入、实时画布预览、单点拖拽与全屏斜纹平铺，自动防重名导出不覆盖原图"
            )}
          </p>
        </div>

        <div className="header-actions">
          <label
            className="checkbox-inline"
            title={pick(
              "Recursively scan subfolders when importing or dropping directories",
              "导入文件夹或拖拽文件夹时递归扫描子目录"
            )}
          >
            <input
              type="checkbox"
              checked={includeSubdirs}
              onChange={(e) => setIncludeSubdirs(e.target.checked)}
            />
            {pick("Include subfolders", "包含子目录")}
          </label>
          <button type="button" className="btn-secondary" onClick={handleSelectFiles}>
            <ImagePlus size={16} />
            {pick("Select Images", "选择图片")}
          </button>
          <button type="button" className="btn-secondary" onClick={handleSelectDirectory}>
            <FolderOpen size={16} />
            {pick("Import Folder", "导入目录")}
          </button>
          {images.length > 0 && (
            <button
              type="button"
              className="btn-secondary"
              onClick={handleClearImages}
              disabled={exportState.running}
            >
              <Trash2 size={16} />
              {pick("Clear", "清空")}
            </button>
          )}
        </div>
      </header>

      {importError && <div className="alert error">{importError}</div>}

      <div className="wm-workspace">
        {/* 左侧主视区：预览画布 + 批量图片队列 + 导出进度 */}
        <div className="wm-stage-column">
          <section
            className={`card wm-preview-card ${isDragOver ? "drag-over" : ""}`}
          >
            {selectedImage ? (
              <WatermarkPreviewCanvas
                imageFile={selectedImage}
                config={config}
                onChangeCustomPosition={handleChangeCustomPosition}
                onDimensionsLoaded={handleDimensionsLoaded}
              />
            ) : (
              <div className="wm-drop-empty" onClick={handleSelectFiles}>
                <div className="wm-drop-icon">
                  <ImagePlus size={30} />
                </div>
                <div className="wm-drop-title">
                  {isDragOver
                    ? pick("Release to import images", "松开鼠标即可导入图片")
                    : pick(
                        "Drag images or folders here, or click to select images",
                        "拖拽图片或文件夹到这里，或点击选择图片"
                      )}
                </div>
                <div className="wm-drop-sub">
                  {pick(
                    "Supports JPG / PNG / WebP / BMP / GIF; font size scales automatically with each image's short side",
                    "支持 JPG / PNG / WebP / BMP / GIF，批量处理时自动按图片短边比例自适应字号"
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 已导入图片队列 */}
          {images.length > 0 && (
            <section className="card wm-queue-card">
              <div className="card-header">
                <h2>
                  {pick(`Images (${images.length})`, `待处理图片（${images.length} 张）`)}
                </h2>
                <span className="muted-text">
                  {pick("Click to switch live preview", "点击切换实时预览")}
                </span>
              </div>

              <div className="wm-queue-strip">
                {images.map((item) => {
                  const active = selectedImage?.path === item.path;
                  const dims = dimensionsMap[item.path];
                  return (
                    <div
                      key={item.path}
                      className={`wm-thumb-item ${active ? "active" : ""}`}
                      onClick={() => setSelectedPath(item.path)}
                      title={item.path}
                    >
                      <div className="wm-thumb-box">
                        <img
                          src={convertFileSrc(item.path)}
                          alt={item.name}
                          loading="lazy"
                        />
                        <button
                          type="button"
                          className="wm-thumb-remove"
                          title={pick("Remove from list", "移出列表")}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveImage(item.path);
                          }}
                          disabled={exportState.running}
                        >
                          <X size={12} />
                        </button>
                      </div>
                      <div className="wm-thumb-name">{item.name}</div>
                      {dims && (
                        <div className="wm-thumb-dim">
                          {dims.width}×{dims.height}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 导出进度与结果面板 */}
          {(exportState.running || exportState.total > 0) && (
            <section className="card wm-progress-card">
              <div className="wm-progress-header">
                <div className="wm-progress-title">
                  {exportState.running ? (
                    <>
                      <span className="status-dot running" />
                      <span>
                        {pick(
                          `Processing (${exportState.current}/${exportState.total}): ${exportState.currentFile}`,
                          `正在处理 (${exportState.current}/${exportState.total})：${exportState.currentFile}`
                        )}
                      </span>
                    </>
                  ) : exportState.cancelled ? (
                    <span>
                      {pick(
                        `Export cancelled (${exportState.succeeded} completed)`,
                        `已中止导出（已完成 ${exportState.succeeded} 张）`
                      )}
                    </span>
                  ) : (
                    <>
                      <CheckCircle2 size={16} className="wm-icon-success" />
                      <span>
                        {pick(
                          `Export completed: ${exportState.succeeded} succeeded${
                            exportState.failed > 0 ? `, ${exportState.failed} failed` : ""
                          }`,
                          `导出完成：成功 ${exportState.succeeded} 张${
                            exportState.failed > 0 ? `，失败 ${exportState.failed} 张` : ""
                          }`
                        )}
                      </span>
                    </>
                  )}
                </div>

                <div className="wm-progress-actions">
                  {exportState.running ? (
                    <button
                      type="button"
                      className="btn-secondary wm-btn-sm"
                      onClick={handleCancelExport}
                    >
                      <Square size={13} />
                      {pick("Cancel", "取消")}
                    </button>
                  ) : (
                    exportState.outputDirs.length > 0 && (
                      <button
                        type="button"
                        className="btn-secondary wm-btn-sm"
                        onClick={() => openPath(exportState.outputDirs[0])}
                      >
                        <FolderOpen size={14} />
                        {pick("Open Output Folder", "打开输出目录")}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="progress-track">
                <div
                  className={`progress-fill ${
                    !exportState.running && exportState.failed === 0 && !exportState.cancelled
                      ? "succeeded"
                      : ""
                  }`}
                  style={{ width: `${exportPercent}%` }}
                />
              </div>

              {exportState.errors.length > 0 && (
                <div className="wm-error-list">
                  {exportState.errors.map((err, idx) => (
                    <div key={`${err.fileName}-${idx}`} className="wm-error-row">
                      <strong>{err.fileName}</strong>
                      {pick(": ", "：")}
                      {err.reason}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* 右侧控制面板：预设 + 文案样式 + 排布 + 导出 */}
        <aside className="wm-controls-column">
          {/* 1. 预设模板 */}
          <section className="card wm-panel-card">
            <div className="card-header">
              <h2>{pick("Presets", "预设模板")}</h2>
              <div className="wm-inline-actions">
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setSavingPreset((v) => !v)}
                >
                  <BookmarkPlus size={14} />
                  {pick("Save Current", "保存当前")}
                </button>
                <button
                  type="button"
                  className="btn-link"
                  onClick={handleResetConfig}
                  title={pick("Reset to default watermark settings", "恢复默认水印参数")}
                >
                  <RotateCcw size={13} />
                  {pick("Reset", "重置")}
                </button>
              </div>
            </div>

            {savingPreset && (
              <div className="wm-save-preset-row">
                <input
                  type="text"
                  placeholder={pick("Preset name, e.g. Social Post", "输入预设名称，如：小红书图注")}
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      handleConfirmSavePreset();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn-primary wm-btn-sm"
                  onClick={handleConfirmSavePreset}
                  disabled={!newPresetName.trim()}
                >
                  {pick("Save", "保存")}
                </button>
              </div>
            )}

            <div className="wm-preset-chips">
              {allPresets.map((preset) => {
                const active = activePresetId === preset.id;
                return (
                  <div
                    key={preset.id}
                    className={`wm-preset-chip ${active ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className="wm-preset-chip-btn"
                      onClick={() => handleApplyPreset(preset.id)}
                    >
                      {preset.name}
                    </button>
                    {!preset.builtin && (
                      <button
                        type="button"
                        className="wm-preset-del"
                        title={pick("Delete custom preset", "删除自定义预设")}
                        onClick={() => handleDeleteCustomPreset(preset.id)}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* 2. 水印文案与字体 */}
          <section className="card wm-panel-card">
            <div className="card-header">
              <h2>{pick("Text & Font", "文案与字体")}</h2>
            </div>

            <label className="field-block">
              <span>{pick("Watermark Text (multi-line supported)", "水印文字（支持换行）")}</span>
              <textarea
                className="wm-textarea"
                rows={2}
                placeholder={pick(
                  "Enter watermark text, press Enter for new lines...",
                  "输入水印内容，回车可添加多行..."
                )}
                value={config.text}
                onChange={(e) => updateConfig("text", e.target.value)}
              />
            </label>

            <div className="wm-two-col">
              <label className="field-block">
                <span>{pick("Font Preset", "字体预设")}</span>
                <select
                  value={config.fontFamily}
                  onChange={(e) => updateConfig("fontFamily", e.target.value)}
                >
                  {FONT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {locale === "zh-CN" ? opt.label : opt.labelEn}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>{pick("Custom Local Font (optional)", "自定义本机字体名（可选）")}</span>
                <input
                  type="text"
                  placeholder={pick("e.g. Inter or Arial", "如：FZShuSong-Z01")}
                  value={config.customFontFamily}
                  onChange={(e) => updateConfig("customFontFamily", e.target.value)}
                />
              </label>
            </div>

            <div className="wm-style-row">
              <div className="wm-toggle-group">
                <button
                  type="button"
                  className={`wm-toggle-btn ${config.fontWeight === "bold" ? "active" : ""}`}
                  onClick={() =>
                    updateConfig(
                      "fontWeight",
                      config.fontWeight === "bold" ? "normal" : "bold"
                    )
                  }
                  title={pick("Bold", "加粗")}
                >
                  <Bold size={14} />
                  {pick("Bold", "加粗")}
                </button>
                <button
                  type="button"
                  className={`wm-toggle-btn ${config.fontStyle === "italic" ? "active" : ""}`}
                  onClick={() =>
                    updateConfig(
                      "fontStyle",
                      config.fontStyle === "italic" ? "normal" : "italic"
                    )
                  }
                  title={pick("Italic", "斜体")}
                >
                  <Italic size={14} />
                  {pick("Italic", "斜体")}
                </button>
              </div>

              <label className="wm-slider-inline">
                <span>
                  {pick(
                    `Line Height ${config.lineHeight.toFixed(2)}`,
                    `行距 ${config.lineHeight.toFixed(2)}`
                  )}
                </span>
                <input
                  type="range"
                  min={0.9}
                  max={2.4}
                  step={0.05}
                  value={config.lineHeight}
                  onChange={(e) => updateConfig("lineHeight", Number(e.target.value))}
                />
              </label>
            </div>
          </section>

          {/* 3. 尺寸、色彩与效果 */}
          <section className="card wm-panel-card">
            <div className="card-header">
              <h2>{pick("Size, Color & Effects", "尺寸、色彩与可读性")}</h2>
              <div className="wm-segmented-sm">
                <button
                  type="button"
                  className={config.sizeMode === "relative" ? "active" : ""}
                  onClick={() => updateConfig("sizeMode", "relative")}
                >
                  {pick("Relative", "自适应比例")}
                </button>
                <button
                  type="button"
                  className={config.sizeMode === "fixed" ? "active" : ""}
                  onClick={() => updateConfig("sizeMode", "fixed")}
                >
                  {pick("Fixed px", "固定像素")}
                </button>
              </div>
            </div>

            {config.sizeMode === "relative" ? (
              <label className="wm-slider-field">
                <div className="wm-slider-label">
                  <span>{pick("Relative Size (% of short side)", "相对字号（占图片短边）")}</span>
                  <strong>{config.relativeSize.toFixed(1)}%</strong>
                </div>
                <input
                  type="range"
                  min={1.2}
                  max={18}
                  step={0.2}
                  value={config.relativeSize}
                  onChange={(e) => updateConfig("relativeSize", Number(e.target.value))}
                />
              </label>
            ) : (
              <label className="wm-slider-field">
                <div className="wm-slider-label">
                  <span>{pick("Fixed Font Size", "固定字号")}</span>
                  <strong>{config.fixedSize} px</strong>
                </div>
                <input
                  type="range"
                  min={12}
                  max={240}
                  step={1}
                  value={config.fixedSize}
                  onChange={(e) => updateConfig("fixedSize", Number(e.target.value))}
                />
              </label>
            )}

            <div className="wm-color-row">
              <label className="wm-color-picker">
                <span>{pick("Color", "颜色")}</span>
                <input
                  type="color"
                  value={config.color}
                  onChange={(e) => updateConfig("color", e.target.value)}
                />
                <code>{config.color.toUpperCase()}</code>
              </label>

              <div className="wm-swatch-list">
                {QUICK_COLORS.map((swatch) => (
                  <button
                    key={swatch.value}
                    type="button"
                    className={`wm-swatch ${
                      config.color.toLowerCase() === swatch.value ? "active" : ""
                    }`}
                    style={{ backgroundColor: swatch.value }}
                    title={locale === "zh-CN" ? swatch.label : swatch.labelEn}
                    onClick={() => updateConfig("color", swatch.value)}
                  />
                ))}
              </div>
            </div>

            <div className="wm-two-col">
              <label className="wm-slider-field">
                <div className="wm-slider-label">
                  <span>{pick("Transparency", "透明度")}</span>
                  <strong>{Math.round((1 - config.opacity) * 100)}%</strong>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round((1 - config.opacity) * 100)}
                  onChange={(e) =>
                    updateConfig(
                      "opacity",
                      Number((1 - Number(e.target.value) / 100).toFixed(2))
                    )
                  }
                />
              </label>

              <label className="wm-slider-field">
                <div className="wm-slider-label">
                  <span>{pick("Rotation", "旋转角度")}</span>
                  <strong>{config.rotation}°</strong>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={config.rotation}
                  onChange={(e) => updateConfig("rotation", Number(e.target.value))}
                />
              </label>
            </div>

            {/* 阴影设置 */}
            <div className="wm-effect-box">
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={config.shadowEnabled}
                  onChange={(e) => updateConfig("shadowEnabled", e.target.checked)}
                />
                {pick("Enable Text Shadow", "启用文字阴影")}
              </label>
              {config.shadowEnabled && (
                <div className="wm-effect-grid">
                  <label className="wm-color-mini">
                    <span>{pick("Color", "色")}</span>
                    <input
                      type="color"
                      value={config.shadowColor}
                      onChange={(e) => updateConfig("shadowColor", e.target.value)}
                    />
                  </label>
                  <label className="wm-slider-mini">
                    <span>{pick(`Blur ${config.shadowBlur}`, `模糊 ${config.shadowBlur}`)}</span>
                    <input
                      type="range"
                      min={0}
                      max={24}
                      step={1}
                      value={config.shadowBlur}
                      onChange={(e) => updateConfig("shadowBlur", Number(e.target.value))}
                    />
                  </label>
                  <label className="wm-slider-mini">
                    <span>
                      {pick(`Offset X ${config.shadowOffsetX}`, `偏移X ${config.shadowOffsetX}`)}
                    </span>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={config.shadowOffsetX}
                      onChange={(e) =>
                        updateConfig("shadowOffsetX", Number(e.target.value))
                      }
                    />
                  </label>
                  <label className="wm-slider-mini">
                    <span>
                      {pick(`Offset Y ${config.shadowOffsetY}`, `偏移Y ${config.shadowOffsetY}`)}
                    </span>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={config.shadowOffsetY}
                      onChange={(e) =>
                        updateConfig("shadowOffsetY", Number(e.target.value))
                      }
                    />
                  </label>
                </div>
              )}
            </div>

            {/* 描边设置 */}
            <div className="wm-effect-box">
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={config.strokeEnabled}
                  onChange={(e) => updateConfig("strokeEnabled", e.target.checked)}
                />
                {pick("Enable Text Stroke", "启用文字描边")}
              </label>
              {config.strokeEnabled && (
                <div className="wm-effect-grid wm-effect-grid-2">
                  <label className="wm-color-mini">
                    <span>{pick("Stroke Color", "描边色")}</span>
                    <input
                      type="color"
                      value={config.strokeColor}
                      onChange={(e) => updateConfig("strokeColor", e.target.value)}
                    />
                  </label>
                  <label className="wm-slider-mini">
                    <span>
                      {pick(`Width ${config.strokeWidth}`, `粗细 ${config.strokeWidth}`)}
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={10}
                      step={0.5}
                      value={config.strokeWidth}
                      onChange={(e) => updateConfig("strokeWidth", Number(e.target.value))}
                    />
                  </label>
                </div>
              )}
            </div>
          </section>

          {/* 4. 排布与位置 */}
          <section className="card wm-panel-card">
            <div className="card-header">
              <h2>{pick("Layout", "排布方式")}</h2>
              <div className="wm-segmented-sm">
                <button
                  type="button"
                  className={config.layoutMode === "single" ? "active" : ""}
                  onClick={() => updateConfig("layoutMode", "single")}
                >
                  <Grid2x2 size={13} />
                  {pick("Single", "单点定位")}
                </button>
                <button
                  type="button"
                  className={config.layoutMode === "tile" ? "active" : ""}
                  onClick={() => updateConfig("layoutMode", "tile")}
                >
                  <LayoutGrid size={13} />
                  {pick("Tile", "全屏平铺")}
                </button>
              </div>
            </div>

            {config.layoutMode === "single" ? (
              <div className="wm-single-layout-body">
                <div
                  className="wm-anchor-grid"
                  role="group"
                  aria-label={pick("9-grid anchor position", "九宫格位置")}
                >
                  {ANCHOR_ITEMS.map((item) => {
                    const active =
                      !config.customPosition && config.anchor === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        className={`wm-anchor-btn ${active ? "active" : ""}`}
                        onClick={() => handleSelectAnchor(item.value)}
                      >
                        {locale === "zh-CN" ? item.label : item.labelEn}
                      </button>
                    );
                  })}
                </div>

                <div className="wm-margin-sliders">
                  <label className="wm-slider-field">
                    <div className="wm-slider-label">
                      <span>{pick("Horizontal Margin", "水平边距")}</span>
                      <strong>{config.marginX}%</strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      step={0.5}
                      value={config.marginX}
                      onChange={(e) => {
                        setConfig((prev) => ({
                          ...prev,
                          marginX: Number(e.target.value),
                          customPosition: null
                        }));
                      }}
                    />
                  </label>

                  <label className="wm-slider-field">
                    <div className="wm-slider-label">
                      <span>{pick("Vertical Margin", "垂直边距")}</span>
                      <strong>{config.marginY}%</strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      step={0.5}
                      value={config.marginY}
                      onChange={(e) => {
                        setConfig((prev) => ({
                          ...prev,
                          marginY: Number(e.target.value),
                          customPosition: null
                        }));
                      }}
                    />
                  </label>
                </div>
              </div>
            ) : (
              <div className="wm-tile-controls">
                <div className="wm-two-col">
                  <label className="wm-slider-field">
                    <div className="wm-slider-label">
                      <span>{pick("Horizontal Gap", "水平间距")}</span>
                      <strong>{config.tileGapX.toFixed(1)}×</strong>
                    </div>
                    <input
                      type="range"
                      min={1.1}
                      max={4.5}
                      step={0.1}
                      value={config.tileGapX}
                      onChange={(e) => updateConfig("tileGapX", Number(e.target.value))}
                    />
                  </label>

                  <label className="wm-slider-field">
                    <div className="wm-slider-label">
                      <span>{pick("Vertical Gap", "垂直间距")}</span>
                      <strong>{config.tileGapY.toFixed(1)}×</strong>
                    </div>
                    <input
                      type="range"
                      min={1.2}
                      max={6}
                      step={0.1}
                      value={config.tileGapY}
                      onChange={(e) => updateConfig("tileGapY", Number(e.target.value))}
                    />
                  </label>
                </div>

                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={config.tileStagger}
                    onChange={(e) => updateConfig("tileStagger", e.target.checked)}
                  />
                  {pick("Stagger odd rows (more balanced look)", "奇数行交错排布（更均匀美观）")}
                </label>
              </div>
            )}
          </section>

          {/* 5. 导出设置与执行 */}
          <section className="card wm-panel-card">
            <div className="card-header">
              <h2>{pick("Export Settings", "导出设置")}</h2>
            </div>

            <div className="field-block">
              <span>
                {pick(
                  "Output Directory (defaults to source folder / watermarked)",
                  "输出目录（留空则导出至源目录 / watermarked）"
                )}
              </span>
              <div className="wm-dir-row">
                <input
                  type="text"
                  placeholder={pick(
                    "Default: <source folder>/watermarked",
                    "默认：源图所在目录/watermarked"
                  )}
                  value={exportOptions.outputDir}
                  onChange={(e) =>
                    setExportOptions((prev) => ({ ...prev, outputDir: e.target.value }))
                  }
                />
                <button
                  type="button"
                  className="btn-secondary wm-btn-sm"
                  onClick={handleSelectOutputDir}
                >
                  {pick("Browse", "选择")}
                </button>
              </div>
            </div>

            <div className="wm-two-col">
              <label className="field-block">
                <span>{pick("Filename Suffix", "文件名后缀")}</span>
                <input
                  type="text"
                  placeholder="_watermarked"
                  value={exportOptions.suffix}
                  onChange={(e) =>
                    setExportOptions((prev) => ({ ...prev, suffix: e.target.value }))
                  }
                />
              </label>

              <label className="field-block">
                <span>{pick("Output Format", "导出格式")}</span>
                <select
                  value={exportOptions.format}
                  onChange={(e) =>
                    setExportOptions((prev) => ({
                      ...prev,
                      format: e.target.value as WatermarkOutputFormat
                    }))
                  }
                >
                  <option value="original">{pick("Keep Original", "保持原格式")}</option>
                  <option value="jpeg">{pick("JPG (Smaller size)", "JPG（体积小）")}</option>
                  <option value="png">{pick("PNG (Lossless / Alpha)", "PNG（无损透明）")}</option>
                  <option value="webp">{pick("WebP (High compression)", "WebP（高压缩）")}</option>
                </select>
              </label>
            </div>

            {showQualitySlider && (
              <label className="wm-slider-field">
                <div className="wm-slider-label">
                  <span>{pick("JPG / WebP Quality", "JPG / WebP 压缩画质")}</span>
                  <strong>{Math.round(exportOptions.quality * 100)}%</strong>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1}
                  step={0.01}
                  value={exportOptions.quality}
                  onChange={(e) =>
                    setExportOptions((prev) => ({
                      ...prev,
                      quality: Number(e.target.value)
                    }))
                  }
                />
              </label>
            )}

            <button
              type="button"
              className="btn-primary wm-export-btn"
              onClick={handleStartExport}
              disabled={!canExport}
            >
              <Play size={16} />
              {exportState.running
                ? pick(
                    `Exporting (${exportState.current}/${exportState.total})...`,
                    `正在导出 (${exportState.current}/${exportState.total})...`
                  )
                : images.length > 0
                  ? pick(
                      `Start Batch Export (${images.length} image${images.length > 1 ? "s" : ""})`,
                      `开始批量导出（${images.length} 张）`
                    )
                  : pick("Import images first", "请先导入图片")}
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
