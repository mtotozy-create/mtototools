import type { ToolCategoryId, ToolId } from "../types";

export interface ToolRegistryItem {
  id: Exclude<ToolId, "settings">;
  category: ToolCategoryId;
}

export const TOOL_CATEGORIES: Array<{ id: ToolCategoryId }> = [
  { id: "media" },
  { id: "files" },
  { id: "image" }
];

/**
 * 已上线功能工具注册表。系统设置入口固定在侧边栏左下角，不归入主工具分类。
 */
export const TOOL_REGISTRY: ToolRegistryItem[] = [
  { id: "audio-splitter", category: "media" },
  { id: "file-finder", category: "files" },
  { id: "folder-bookmarks", category: "files" },
  { id: "batch-rename", category: "files" },
  { id: "text-diff", category: "files" },
  { id: "image-watermark", category: "image" }
];
