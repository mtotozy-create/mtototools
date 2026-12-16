import {
  AudioWaveform,
  FileDiff,
  FolderPen,
  PanelLeftClose,
  Search,
  Settings,
  Stamp
} from "lucide-react";
import { TOOL_CATEGORIES, TOOL_REGISTRY } from "../../registry/tools";
import type { SystemStatus, ToolId } from "../../types";

interface SidebarProps {
  activeTool: ToolId;
  onSelectTool: (toolId: ToolId) => void;
  systemStatus: SystemStatus | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

function renderToolIcon(toolId: ToolId) {
  switch (toolId) {
    case "audio-splitter":
      return <AudioWaveform size={17} />;
    case "file-finder":
      return <Search size={17} />;
    case "batch-rename":
      return <FolderPen size={17} />;
    case "text-diff":
      return <FileDiff size={17} />;
    case "image-watermark":
      return <Stamp size={17} />;
    case "settings":
      return <Settings size={17} />;
  }
}

/**
 * 左侧分类导航栏：展示品牌标识、按分类分组的工具列表以及底部依赖环境状态。
 */
export function Sidebar({
  activeTool,
  onSelectTool,
  systemStatus,
  collapsed,
  onToggleCollapse
}: SidebarProps) {
  const envHealthy = Boolean(systemStatus?.ffmpegAvailable && systemStatus?.ffprobeAvailable);

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`} aria-hidden={collapsed}>
      <div className="sidebar-brand">
        <div className="brand-icon">
          <img src="/icon.svg" alt="mtototools" className="brand-icon-img" />
        </div>
        <div className="brand-copy">
          <div className="brand-title">mtototools</div>
          <div className="brand-subtitle">桌面效率工具集</div>
        </div>
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={onToggleCollapse}
          title="向左隐藏侧边栏"
          aria-label="向左隐藏侧边栏"
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      <nav className="sidebar-nav" aria-label="工具导航">
        {TOOL_CATEGORIES.map((category) => {
          const items = TOOL_REGISTRY.filter((tool) => tool.category === category.id);
          if (items.length === 0) {
            return null;
          }
          return (
            <div key={category.id} className="nav-group">
              <div className="nav-group-label">{category.label}</div>
              {items.map((tool) => {
                const isActive = tool.id === activeTool;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    className={`nav-item ${isActive ? "active" : ""}`}
                    onClick={() => onSelectTool(tool.id)}
                  >
                    <span className="nav-item-icon">{renderToolIcon(tool.id)}</span>
                    <span className="nav-item-text">{tool.name}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <button
          type="button"
          className={`env-pill ${envHealthy ? "ok" : "warn"}`}
          onClick={() => onSelectTool("settings")}
          title="点击查看系统环境详情与路径配置"
        >
          <span className="env-dot" />
          <span>
            {systemStatus
              ? envHealthy
                ? "ffmpeg 环境就绪"
                : "ffmpeg 未配置"
              : "正在检测环境..."}
          </span>
        </button>
      </div>
    </aside>
  );
}
