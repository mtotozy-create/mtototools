import {
  AudioWaveform,
  FileDiff,
  FolderHeart,
  FolderPen,
  PanelLeftClose,
  Search,
  Settings,
  Stamp
} from "lucide-react";
import { useI18n } from "../../i18n";
import { TOOL_CATEGORIES, TOOL_REGISTRY } from "../../registry/tools";
import type { ToolId } from "../../types";

interface SidebarProps {
  activeTool: ToolId;
  onSelectTool: (toolId: ToolId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

function renderToolIcon(toolId: Exclude<ToolId, "settings">) {
  switch (toolId) {
    case "audio-splitter":
      return <AudioWaveform size={17} />;
    case "file-finder":
      return <Search size={17} />;
    case "folder-bookmarks":
      return <FolderHeart size={17} />;
    case "batch-rename":
      return <FolderPen size={17} />;
    case "text-diff":
      return <FileDiff size={17} />;
    case "image-watermark":
      return <Stamp size={17} />;
  }
}

/**
 * 左侧分类导航栏：展示品牌标识、按分类分组的功能工具列表，以及固定在左下角的系统状态与设置入口。
 */
export function Sidebar({
  activeTool,
  onSelectTool,
  collapsed,
  onToggleCollapse
}: SidebarProps) {
  const { dict } = useI18n();
  const isSettingsActive = activeTool === "settings";

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`} aria-hidden={collapsed}>
      <div className="sidebar-brand">
        <div className="brand-icon">
          <img src="/icon.svg" alt="mtototools" className="brand-icon-img" />
        </div>
        <div className="brand-copy">
          <div className="brand-title">mtototools</div>
          <div className="brand-subtitle">{dict.app.subtitle}</div>
        </div>
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={onToggleCollapse}
          title={dict.app.collapseSidebar}
          aria-label={dict.app.collapseSidebar}
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      <nav className="sidebar-nav" aria-label={dict.app.toolNavAria}>
        {TOOL_CATEGORIES.map((category) => {
          const items = TOOL_REGISTRY.filter((tool) => tool.category === category.id);
          if (items.length === 0) {
            return null;
          }
          return (
            <div key={category.id} className="nav-group">
              <div className="nav-group-label">{dict.categories[category.id]}</div>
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
                    <span className="nav-item-text">{dict.tools[tool.id].name}</span>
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
          className={`nav-item sidebar-settings-btn ${isSettingsActive ? "active" : ""}`}
          onClick={() => onSelectTool("settings")}
          title={dict.tools.settings.shortDesc}
        >
          <span className="nav-item-icon">
            <Settings size={17} />
          </span>
          <span className="nav-item-text">{dict.tools.settings.name}</span>
          <span className="sidebar-version">v{__APP_VERSION__}</span>
        </button>
      </div>
    </aside>
  );
}
