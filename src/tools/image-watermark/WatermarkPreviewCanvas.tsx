import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Move, RotateCcw } from "lucide-react";
import { useI18n } from "../../i18n";
import type {
  ImageFileInfo,
  WatermarkConfig,
  WatermarkPositionRatio
} from "../../types";
import { loadHtmlImage, renderWatermarkOnCanvas } from "./watermarkRenderer";

interface WatermarkPreviewCanvasProps {
  imageFile: ImageFileInfo;
  config: WatermarkConfig;
  onChangeCustomPosition: (pos: WatermarkPositionRatio | null) => void;
  onDimensionsLoaded?: (path: string, width: number, height: number) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 水印实时预览画布组件：
 * - 与最终导出共用 renderWatermarkOnCanvas，确保所见即所得
 * - 单点定位模式下支持在画布上直接按下拖拽定位水印中心（按相对比例坐标存储）
 */
export function WatermarkPreviewCanvas({
  imageFile,
  config,
  onChangeCustomPosition,
  onDimensionsLoaded
}: WatermarkPreviewCanvasProps) {
  const { pick } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);
  const draggingRef = useRef(false);

  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const redraw = useCallback(
    (img: HTMLImageElement | null, currentConfig: WatermarkConfig) => {
      const canvas = canvasRef.current;
      if (!canvas || !img) {
        return;
      }
      renderWatermarkOnCanvas(canvas, img, currentConfig);
    },
    []
  );

  // 切换当前图片时加载原图并触发首次绘制
  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    loadedImgRef.current = null;

    const src = convertFileSrc(imageFile.path);
    loadHtmlImage(src)
      .then((img) => {
        if (cancelled) {
          return;
        }
        loadedImgRef.current = img;
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        setDimensions({ width, height });
        onDimensionsLoaded?.(imageFile.path, width, height);
        redraw(img, config);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setDimensions(null);
        setLoadError(error instanceof Error ? error.message : String(error));
      });

    return () => {
      cancelled = true;
    };
    // 仅在切换图片文件时重新解码加载；配置变化由下方独立 effect 触发重绘
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageFile.path]);

  // 水印参数变更时即时重绘
  useEffect(() => {
    if (loadedImgRef.current) {
      redraw(loadedImgRef.current, config);
    }
  }, [config, redraw]);

  const updatePositionFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
      const x = Math.max(0.02, Math.min(0.98, (clientX - rect.left) / rect.width));
      const y = Math.max(0.02, Math.min(0.98, (clientY - rect.top) / rect.height));
      onChangeCustomPosition({ x, y });
    },
    [onChangeCustomPosition]
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (config.layoutMode !== "single") {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      draggingRef.current = true;
      setIsDragging(true);
      updatePositionFromPointer(event.clientX, event.clientY);
    },
    [config.layoutMode, updatePositionFromPointer]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (!draggingRef.current) {
        return;
      }
      updatePositionFromPointer(event.clientX, event.clientY);
    },
    [updatePositionFromPointer]
  );

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (!draggingRef.current) {
        return;
      }
      draggingRef.current = false;
      setIsDragging(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    []
  );

  return (
    <div className="wm-preview-wrap">
      <div className="wm-preview-toolbar">
        <div className="wm-preview-meta">
          <span className="wm-preview-filename" title={imageFile.path}>
            {imageFile.name}
          </span>
          {dimensions && (
            <span className="wm-meta-tag">
              {dimensions.width} × {dimensions.height}
            </span>
          )}
          <span className="wm-meta-tag">{formatFileSize(imageFile.sizeBytes)}</span>
        </div>

        <div className="wm-preview-hint">
          {config.layoutMode === "single" ? (
            <>
              <Move size={13} />
              <span>
                {config.customPosition
                  ? pick(
                      `Custom position (${Math.round(config.customPosition.x * 100)}%, ${Math.round(config.customPosition.y * 100)}%)`,
                      `自由位置 (${Math.round(config.customPosition.x * 100)}%, ${Math.round(config.customPosition.y * 100)}%)`
                    )
                  : pick(
                      "Click or drag on canvas to position",
                      "可在画布上点击或拖拽调整位置"
                    )}
              </span>
              {config.customPosition && (
                <button
                  type="button"
                  className="btn-link wm-reset-pos-btn"
                  onClick={() => onChangeCustomPosition(null)}
                  title={pick("Reset to 9-grid anchor position", "恢复九宫格锚点定位")}
                >
                  <RotateCcw size={12} />
                  {pick("Reset Anchor", "回到锚点")}
                </button>
              )}
            </>
          ) : (
            <span>{pick("Full-screen diagonal tile preview", "全屏斜纹平铺预览")}</span>
          )}
        </div>
      </div>

      <div className="wm-canvas-stage">
        {loadError ? (
          <div className="alert error">{loadError}</div>
        ) : (
          <canvas
            ref={canvasRef}
            className={`wm-preview-canvas ${
              config.layoutMode === "single" ? "draggable" : ""
            } ${isDragging ? "dragging" : ""}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        )}
      </div>
    </div>
  );
}
