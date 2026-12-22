import type { Locale } from "../../i18n";
import type { WatermarkConfig, WatermarkExportOptions, WatermarkPreset } from "../../types";

const CUSTOM_PRESETS_STORAGE_KEY = "mtototools.watermark.customPresets.v1";

export interface FontOption {
  label: string;
  labelEn: string;
  value: string;
}

/**
 * 内置精选常用中英文字体列表（跨 macOS / Windows 优先回退）
 */
export const FONT_OPTIONS: FontOption[] = [
  {
    label: "系统默认无衬线",
    labelEn: "System Sans-Serif",
    value: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", -apple-system, sans-serif'
  },
  {
    label: "苹方 / 微软雅黑",
    labelEn: "PingFang / Microsoft YaHei",
    value: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
  },
  {
    label: "黑体 / 思源黑体",
    labelEn: "Heiti / Noto Sans SC",
    value: '"Noto Sans SC", "Heiti SC", "SimHei", sans-serif'
  },
  {
    label: "宋体 / 思源宋体",
    labelEn: "Songti / Noto Serif SC",
    value: '"Songti SC", "Noto Serif SC", "SimSun", Georgia, serif'
  },
  {
    label: "楷体",
    labelEn: "Kaiti",
    value: '"Kaiti SC", "STKaiti", "KaiTi", serif'
  },
  {
    label: "圆体",
    labelEn: "Yuanti (Rounded)",
    value: '"Yuanti SC", "STYuanti", "Microsoft YaHei", sans-serif'
  },
  {
    label: "等宽代码字体",
    labelEn: "Monospace",
    value: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
  },
  {
    label: "Helvetica / Arial",
    labelEn: "Helvetica / Arial",
    value: '"Helvetica Neue", Helvetica, Arial, sans-serif'
  },
  {
    label: "Georgia 衬线",
    labelEn: "Georgia Serif",
    value: 'Georgia, "Times New Roman", serif'
  }
];

export const QUICK_COLORS = [
  { label: "纯白", labelEn: "White", value: "#ffffff" },
  { label: "纯黑", labelEn: "Black", value: "#0f172a" },
  { label: "浅灰", labelEn: "Light Gray", value: "#cbd5e1" },
  { label: "警戒红", labelEn: "Alert Red", value: "#ef4444" },
  { label: "科技蓝", labelEn: "Tech Blue", value: "#2563eb" },
  { label: "琥珀金", labelEn: "Amber Gold", value: "#f59e0b" }
];

export const DEFAULT_WATERMARK_CONFIG: WatermarkConfig = {
  text: "© mtototools",
  fontFamily: FONT_OPTIONS[0].value,
  customFontFamily: "",
  fontWeight: "bold",
  fontStyle: "normal",
  sizeMode: "relative",
  relativeSize: 4.5,
  fixedSize: 42,
  lineHeight: 1.3,
  color: "#ffffff",
  opacity: 0.72,
  rotation: 0,

  shadowEnabled: true,
  shadowColor: "#000000",
  shadowBlur: 6,
  shadowOffsetX: 2,
  shadowOffsetY: 2,

  strokeEnabled: false,
  strokeColor: "#0f172a",
  strokeWidth: 2,

  layoutMode: "single",
  anchor: "bottom-right",
  marginX: 4,
  marginY: 4,
  customPosition: null,

  tileGapX: 1.8,
  tileGapY: 2.2,
  tileStagger: true
};

export const DEFAULT_EXPORT_OPTIONS: WatermarkExportOptions = {
  outputDir: "",
  suffix: "_watermarked",
  format: "original",
  quality: 0.92
};

/**
 * 按当前语言返回内置常用水印预设模板
 */
export function getBuiltinPresets(locale: Locale = "en"): WatermarkPreset[] {
  const isZh = locale === "zh-CN";
  return [
    {
      id: "builtin-copyright-corner",
      name: isZh ? "版权署名（右下角）" : "Copyright (Bottom-Right)",
      builtin: true,
      config: {
        ...DEFAULT_WATERMARK_CONFIG
      }
    },
    {
      id: "builtin-tile-review",
      name: isZh ? "仅供审核（全屏斜纹）" : "Review Only (Diagonal Tile)",
      builtin: true,
      config: {
        ...DEFAULT_WATERMARK_CONFIG,
        text: isZh ? "仅供内部审核 · 禁止外传" : "INTERNAL REVIEW ONLY · DO NOT SHARE",
        sizeMode: "relative",
        relativeSize: 3.6,
        color: "#ffffff",
        opacity: 0.28,
        rotation: -30,
        shadowEnabled: true,
        shadowBlur: 4,
        shadowOffsetX: 1,
        shadowOffsetY: 1,
        strokeEnabled: false,
        layoutMode: "tile",
        tileGapX: 1.6,
        tileGapY: 2.6,
        tileStagger: true
      }
    },
    {
      id: "builtin-center-minimal",
      name: isZh ? "极简居中（展示稿）" : "Minimal Center (Draft)",
      builtin: true,
      config: {
        ...DEFAULT_WATERMARK_CONFIG,
        text: isZh ? "SAMPLE PREVIEW\n仅作效果预览" : "SAMPLE PREVIEW\nFor preview only",
        sizeMode: "relative",
        relativeSize: 6.5,
        lineHeight: 1.35,
        color: "#ffffff",
        opacity: 0.42,
        rotation: -18,
        shadowEnabled: true,
        shadowBlur: 10,
        shadowOffsetX: 0,
        shadowOffsetY: 3,
        layoutMode: "single",
        anchor: "middle-center",
        customPosition: null
      }
    },
    {
      id: "builtin-high-contrast",
      name: isZh ? "高对比描边角标" : "High-Contrast Stroke Corner",
      builtin: true,
      config: {
        ...DEFAULT_WATERMARK_CONFIG,
        text: "PHOTO BY AUTHOR",
        sizeMode: "relative",
        relativeSize: 4,
        color: "#ffffff",
        opacity: 0.9,
        rotation: 0,
        shadowEnabled: false,
        strokeEnabled: true,
        strokeColor: "#0f172a",
        strokeWidth: 3,
        layoutMode: "single",
        anchor: "bottom-left",
        marginX: 4,
        marginY: 4,
        customPosition: null
      }
    }
  ];
}

/**
 * 默认（英文）内置预设列表，保留兼容导出
 */
export const BUILTIN_PRESETS: WatermarkPreset[] = getBuiltinPresets("en");

/**
 * 从 localStorage 读取用户自定义水印预设，并自动与默认配置合并防止字段缺失
 */
export function loadCustomPresets(): WatermarkPreset[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (item): item is WatermarkPreset =>
          Boolean(item) &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          Boolean(item.config) &&
          typeof item.config === "object"
      )
      .map((item) => ({
        id: item.id,
        name: item.name,
        builtin: false,
        config: {
          ...DEFAULT_WATERMARK_CONFIG,
          ...item.config
        }
      }));
  } catch {
    return [];
  }
}

/**
 * 持久化保存用户自定义水印预设
 */
export function saveCustomPresets(presets: WatermarkPreset[]): void {
  try {
    const serializable = presets
      .filter((preset) => !preset.builtin)
      .map((preset) => ({
        id: preset.id,
        name: preset.name,
        config: preset.config
      }));
    window.localStorage.setItem(
      CUSTOM_PRESETS_STORAGE_KEY,
      JSON.stringify(serializable)
    );
  } catch {
    // 忽略本地存储空间不足或禁用异常
  }
}
