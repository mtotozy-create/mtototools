import type { ToolCategoryId, ToolId } from "../types";

export interface ToolRegistryItem {
  id: ToolId;
  category: ToolCategoryId;
  name: string;
  shortDesc: string;
  badge?: string;
}

export interface RoadmapToolItem {
  category: string;
  name: string;
  description: string;
  phase: string;
}

export const TOOL_CATEGORIES: Array<{ id: ToolCategoryId; label: string }> = [
  { id: "media", label: "音视频工具" },
  { id: "files", label: "文件管理" },
  { id: "image", label: "图片处理" },
  { id: "system", label: "系统" }
];

/**
 * 已上线工具注册表。后续新增工具只需在此注册并挂载组件即可自动出现在左侧导航。
 */
export const TOOL_REGISTRY: ToolRegistryItem[] = [
  {
    id: "audio-splitter",
    category: "media",
    name: "音频拆分 / 提取",
    shortDesc: "可视化波形打点，支持多区间提取、分割点切分与固定时长等分"
  },
  {
    id: "file-finder",
    category: "files",
    name: "极速文件查找",
    shortDesc: "macOS Spotlight 毫秒级检索 + 目录直扫兜底，支持内联语法、QuickLook 与批量联动"
  },
  {
    id: "batch-rename",
    category: "files",
    name: "批量重命名",
    shortDesc: "组合前缀、替换、正则与序号规则，带实时预览与一键撤销"
  },
  {
    id: "text-diff",
    category: "files",
    name: "文本差异比对",
    shortDesc: "双栏原位编辑与实时差异高亮，支持块级采纳合并、多编码读写与 Patch 复制"
  },
  {
    id: "image-watermark",
    category: "image",
    name: "图片加水印",
    shortDesc: "实时预览文字水印，支持单点拖拽、全屏斜纹平铺、预设与批量导出"
  },
  {
    id: "settings",
    category: "system",
    name: "系统状态与设置",
    shortDesc: "检测 Python / ffmpeg 环境、配置自定义路径与查看工具路线图"
  }
];

/**
 * 二期及后续规划路线图（展示在设置/路线图面板中）
 */
export const ROADMAP_TOOLS: RoadmapToolItem[] = [
  {
    category: "音视频工具",
    name: "视频提取音频 / 格式互转",
    description: "支持 MP4/MKV/MOV 批量提取音频，以及主流音频格式互转",
    phase: "二期优先"
  },
  {
    category: "音视频工具",
    name: "音频合并与音量标准化",
    description: "多段音频无缝拼接，支持响度标准化与淡入淡出过渡",
    phase: "二期优先"
  },
  {
    category: "文件管理",
    name: "智能目录归类整理",
    description: "扫描杂乱目录，按文件类型或年月自动归档到子目录，带预览与撤销",
    phase: "二期优先"
  },
  {
    category: "文件管理",
    name: "重复文件与大文件清理",
    description: "基于文件大小与哈希快速查重及大文件排行，安全移至废纸篓",
    phase: "二期优先"
  },
  {
    category: "图片处理",
    name: "图片批量压缩与格式转换",
    description: "支持 WebP/PNG/JPG 互转、尺寸裁剪与批量无损/有损压缩",
    phase: "后续扩展"
  }
];
