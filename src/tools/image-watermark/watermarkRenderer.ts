import type {
  WatermarkAnchor,
  WatermarkConfig,
  WatermarkOutputFormat
} from "../../types";

/**
 * 计算当前画布尺寸下的实际文字字号（px）
 */
export function resolveFontSize(
  width: number,
  height: number,
  config: WatermarkConfig
): number {
  if (config.sizeMode === "fixed") {
    return Math.max(8, Math.min(600, config.fixedSize));
  }
  const shortSide = Math.max(1, Math.min(width, height));
  return Math.max(10, (shortSide * config.relativeSize) / 100);
}

/**
 * 构建 Canvas 2D 字体声明字符串
 */
export function buildCanvasFont(fontSize: number, config: WatermarkConfig): string {
  const style = config.fontStyle === "italic" ? "italic" : "normal";
  const weight = config.fontWeight === "bold" ? "700" : "400";
  const custom = config.customFontFamily.trim();
  const family = custom
    ? `"${custom.replace(/"/g, "")}", ${config.fontFamily}`
    : config.fontFamily;
  return `${style} ${weight} ${fontSize}px ${family}`;
}

/**
 * 拆分多行水印文案（保留有效行）
 */
function splitWatermarkLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return [];
  }
  return normalized.split("\n");
}

interface TextBlockMetrics {
  lines: string[];
  fontSize: number;
  lineAdvance: number;
  blockWidth: number;
  blockHeight: number;
}

/**
 * 测量多行水印文本块的整体宽高
 */
function measureTextBlock(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  fontSize: number,
  lineHeight: number
): TextBlockMetrics {
  const lineAdvance = fontSize * Math.max(0.8, lineHeight);
  let maxLineWidth = 0;
  for (const line of lines) {
    const metrics = ctx.measureText(line || " ");
    maxLineWidth = Math.max(maxLineWidth, metrics.width);
  }
  const blockHeight =
    lines.length <= 1 ? fontSize : fontSize + (lines.length - 1) * lineAdvance;

  return {
    lines,
    fontSize,
    lineAdvance,
    blockWidth: Math.max(maxLineWidth, fontSize),
    blockHeight
  };
}

/**
 * 根据九宫格锚点与边距计算水印中心坐标（像素）
 */
function computeAnchorCenter(
  width: number,
  height: number,
  blockWidth: number,
  blockHeight: number,
  anchor: WatermarkAnchor,
  marginXPercent: number,
  marginYPercent: number
): { x: number; y: number } {
  const marginX = (width * marginXPercent) / 100;
  const marginY = (height * marginYPercent) / 100;
  const halfW = blockWidth / 2;
  const halfH = blockHeight / 2;

  let x = width / 2;
  if (anchor.endsWith("left")) {
    x = marginX + halfW;
  } else if (anchor.endsWith("right")) {
    x = width - marginX - halfW;
  }

  let y = height / 2;
  if (anchor.startsWith("top")) {
    y = marginY + halfH;
  } else if (anchor.startsWith("bottom")) {
    y = height - marginY - halfH;
  }

  return { x, y };
}

/**
 * 在当前上下文原点 (0, 0) 居中绘制多行文本（含阴影与描边）
 */
function drawCenteredTextBlock(
  ctx: CanvasRenderingContext2D,
  metrics: TextBlockMetrics,
  config: WatermarkConfig,
  effectScale: number
): void {
  const { lines, lineAdvance, blockHeight, fontSize } = metrics;
  const startY = -blockHeight / 2 + fontSize / 2;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;

  // 若启用阴影，在最外层笔画（描边或填充）上应用，避免描边与填充叠加双倍阴影
  const applyShadow = () => {
    if (config.shadowEnabled) {
      ctx.shadowColor = config.shadowColor;
      ctx.shadowBlur = Math.max(0, config.shadowBlur * effectScale);
      ctx.shadowOffsetX = config.shadowOffsetX * effectScale;
      ctx.shadowOffsetY = config.shadowOffsetY * effectScale;
    } else {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
  };

  const clearShadow = () => {
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };

  if (config.strokeEnabled && config.strokeWidth > 0) {
    applyShadow();
    ctx.strokeStyle = config.strokeColor;
    ctx.lineWidth = Math.max(0.5, config.strokeWidth * effectScale * 2);
    lines.forEach((line, index) => {
      if (line) {
        ctx.strokeText(line, 0, startY + index * lineAdvance);
      }
    });

    // 描边已绘制阴影后，填充不再重复叠阴影，保持字形干净锐利
    clearShadow();
    ctx.fillStyle = config.color;
    lines.forEach((line, index) => {
      if (line) {
        ctx.fillText(line, 0, startY + index * lineAdvance);
      }
    });
  } else {
    applyShadow();
    ctx.fillStyle = config.color;
    lines.forEach((line, index) => {
      if (line) {
        ctx.fillText(line, 0, startY + index * lineAdvance);
      }
    });
  }
}

/**
 * 将源图片与水印统一绘制到目标 Canvas 上。
 * 预览画布与最终导出共用本函数，保证 100% 所见即所得。
 *
 * @param canvas 目标画布
 * @param image 已加载完成的源图片元素
 * @param config 水印配置
 * @param fillBackground 可选背景色（导出 JPEG 时可传入 "#ffffff" 防止透明通道变黑）
 */
export function renderWatermarkOnCanvas(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  config: WatermarkConfig,
  fillBackground?: string
): void {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (width <= 0 || height <= 0) {
    return;
  }

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }

  ctx.clearRect(0, 0, width, height);

  if (fillBackground) {
    ctx.fillStyle = fillBackground;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.drawImage(image, 0, 0, width, height);

  const lines = splitWatermarkLines(config.text);
  const clampedOpacity = Math.max(0, Math.min(1, config.opacity));
  if (lines.length === 0 || clampedOpacity <= 0) {
    return;
  }

  const fontSize = resolveFontSize(width, height, config);
  // 阴影与描边粗细按字号相对 40px 基准缩放，确保不同分辨率图片视觉观感一致
  const effectScale =
    config.sizeMode === "relative" ? Math.max(0.4, fontSize / 40) : 1;

  // NOTE: 先在独立透明离屏图层以 100% 不透明度绘制文字、描边与阴影，
  // 再以 globalAlpha 一次性合成到主画布，避免 macOS WKWebView 中 shadowColor 干扰 globalAlpha
  // 以及半透明时描边与填充重叠变深的问题。
  const layerCanvas = document.createElement("canvas");
  layerCanvas.width = width;
  layerCanvas.height = height;
  const layerCtx = layerCanvas.getContext("2d");
  if (!layerCtx) {
    return;
  }

  layerCtx.save();
  layerCtx.font = buildCanvasFont(fontSize, config);
  layerCtx.globalAlpha = 1;

  const metrics = measureTextBlock(layerCtx, lines, fontSize, config.lineHeight);
  const rad = (config.rotation * Math.PI) / 180;

  if (config.layoutMode === "single") {
    const center = config.customPosition
      ? {
          x: config.customPosition.x * width,
          y: config.customPosition.y * height
        }
      : computeAnchorCenter(
          width,
          height,
          metrics.blockWidth,
          metrics.blockHeight,
          config.anchor,
          config.marginX,
          config.marginY
        );

    layerCtx.translate(center.x, center.y);
    layerCtx.rotate(rad);
    drawCenteredTextBlock(layerCtx, metrics, config, effectScale);
  } else {
    // 全屏平铺：围绕画布中心旋转坐标系，在对角线覆盖范围内均匀铺设
    const diag = Math.hypot(width, height);
    const stepX = Math.max(
      metrics.blockWidth + fontSize * 0.8,
      metrics.blockWidth * Math.max(1.05, config.tileGapX)
    );
    const stepY = Math.max(
      metrics.blockHeight + fontSize * 0.8,
      metrics.blockHeight * Math.max(1.1, config.tileGapY)
    );

    layerCtx.translate(width / 2, height / 2);
    layerCtx.rotate(rad);

    const halfSpan = diag / 2 + Math.max(stepX, stepY);
    let rowIndex = 0;

    for (let y = -halfSpan; y <= halfSpan; y += stepY) {
      const staggerOffset =
        config.tileStagger && rowIndex % 2 === 1 ? stepX / 2 : 0;
      for (let x = -halfSpan - stepX; x <= halfSpan + stepX; x += stepX) {
        layerCtx.save();
        layerCtx.translate(x + staggerOffset, y);
        drawCenteredTextBlock(layerCtx, metrics, config, effectScale);
        layerCtx.restore();
      }
      rowIndex += 1;
    }
  }

  layerCtx.restore();

  ctx.save();
  ctx.globalAlpha = clampedOpacity;
  ctx.drawImage(layerCanvas, 0, 0);
  ctx.restore();

  // 立即释放临时图层缓冲区，防止频繁拖动滑块或批量导出时内存上涨
  layerCanvas.width = 0;
  layerCanvas.height = 0;
}

/**
 * 根据目标导出格式与源扩展名解析 MIME 类型与最终文件扩展名
 */
export function resolveExportMimeAndExt(
  format: WatermarkOutputFormat,
  sourceExtension: string
): { mimeType: string; extension: string; needsOpaqueBg: boolean } {
  const normalizedSource = sourceExtension.toLowerCase();

  if (format === "jpeg") {
    return { mimeType: "image/jpeg", extension: "jpg", needsOpaqueBg: true };
  }
  if (format === "png") {
    return { mimeType: "image/png", extension: "png", needsOpaqueBg: false };
  }
  if (format === "webp") {
    return { mimeType: "image/webp", extension: "webp", needsOpaqueBg: false };
  }

  // format === "original"：按原图格式映射（BMP/GIF 等浏览器不可直接编码格式回退为无损 PNG）
  if (normalizedSource === "jpg" || normalizedSource === "jpeg") {
    return {
      mimeType: "image/jpeg",
      extension: normalizedSource,
      needsOpaqueBg: true
    };
  }
  if (normalizedSource === "webp") {
    return { mimeType: "image/webp", extension: "webp", needsOpaqueBg: false };
  }
  return { mimeType: "image/png", extension: "png", needsOpaqueBg: false };
}

/**
 * 加载本地图片（通过 Tauri convertFileSrc 生成的 asset URL）
 */
export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new Error(
          "Failed to load image. The file may be corrupted or in an unsupported format."
        )
      );
    img.src = src;
  });
}

/**
 * 将单张图片按原始分辨率叠加水印并编码为二进制字节流
 */
export async function renderAndEncodeImage(params: {
  imageSrc: string;
  sourceExtension: string;
  config: WatermarkConfig;
  format: WatermarkOutputFormat;
  quality: number;
}): Promise<{ bytes: Uint8Array; extension: string }> {
  const image = await loadHtmlImage(params.imageSrc);
  const { mimeType, extension, needsOpaqueBg } = resolveExportMimeAndExt(
    params.format,
    params.sourceExtension
  );

  const canvas = document.createElement("canvas");
  renderWatermarkOnCanvas(
    canvas,
    image,
    params.config,
    needsOpaqueBg ? "#ffffff" : undefined
  );

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) {
          resolve(result);
        } else {
          reject(new Error(`Failed to encode as ${extension.toUpperCase()}`));
        }
      },
      mimeType,
      mimeType === "image/png" ? undefined : Math.max(0.1, Math.min(1, params.quality))
    );
  });

  // 主动释放离屏画布内存，避免大批量导出时内存峰值过高
  canvas.width = 0;
  canvas.height = 0;

  const buffer = await blob.arrayBuffer();
  return {
    bytes: new Uint8Array(buffer),
    extension
  };
}
