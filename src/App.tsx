import { useCallback, useEffect, useState } from "react";
import { PanelLeftOpen } from "lucide-react";
import { Sidebar } from "./components/layout/Sidebar";
import { useI18n } from "./i18n";
import { getSystemStatus } from "./lib/api";
import { AudioSplitterTool } from "./tools/audio-splitter/AudioSplitterTool";
import { BatchRenameTool } from "./tools/batch-rename/BatchRenameTool";
import { FileFinderTool } from "./tools/file-finder/FileFinderTool";
import { FolderBookmarksTool } from "./tools/folder-bookmarks/FolderBookmarksTool";
import { ImageWatermarkTool } from "./tools/image-watermark/ImageWatermarkTool";
import { SettingsView } from "./tools/settings/SettingsView";
import { TextDiffTool } from "./tools/text-diff/TextDiffTool";
import type { SystemStatus, ToolId } from "./types";

const SIDEBAR_COLLAPSED_KEY = "mtototools.sidebar.collapsed";

/**
 * mtototools 应用主框架：左侧分类导航栏 + 右侧当前工具工作区
 */
export function App() {
  const { dict } = useI18n();
  const [activeTool, setActiveTool] = useState<ToolId>("audio-splitter");
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [pendingRenamePaths, setPendingRenamePaths] = useState<string[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });

  const handleToggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // 忽略本地存储写入异常
      }
      return next;
    });
  }, []);

  const refreshSystemStatus = useCallback(async () => {
    try {
      const status = await getSystemStatus();
      setSystemStatus(status);
    } catch {
      setSystemStatus(null);
    }
  }, []);

  useEffect(() => {
    refreshSystemStatus();
  }, [refreshSystemStatus]);

  const handleSendToBatchRename = useCallback((filePaths: string[]) => {
    setPendingRenamePaths(filePaths);
    setActiveTool("batch-rename");
  }, []);

  const handleConsumeRenamePaths = useCallback(() => {
    setPendingRenamePaths([]);
  }, []);

  return (
    <div className="app-shell">
      <Sidebar
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleSidebar}
      />

      <main className={`app-main ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
        {sidebarCollapsed && (
          <button
            type="button"
            className="sidebar-expand-btn"
            onClick={handleToggleSidebar}
            title={dict.app.expandSidebar}
            aria-label={dict.app.expandSidebar}
          >
            <PanelLeftOpen size={16} />
          </button>
        )}
        {/* 使用显隐切换而非卸载，保证切换工具时保留已导入文件与未导出的打点状态 */}
        <div className={activeTool === "audio-splitter" ? "tool-slot active" : "tool-slot"}>
          <AudioSplitterTool />
        </div>
        <div className={activeTool === "file-finder" ? "tool-slot active" : "tool-slot"}>
          <FileFinderTool
            isActive={activeTool === "file-finder"}
            onSendToBatchRename={handleSendToBatchRename}
          />
        </div>
        <div className={activeTool === "folder-bookmarks" ? "tool-slot active" : "tool-slot"}>
          <FolderBookmarksTool isActive={activeTool === "folder-bookmarks"} />
        </div>
        <div className={activeTool === "batch-rename" ? "tool-slot active" : "tool-slot"}>
          <BatchRenameTool
            incomingPaths={pendingRenamePaths}
            onConsumeIncomingPaths={handleConsumeRenamePaths}
          />
        </div>
        <div className={activeTool === "text-diff" ? "tool-slot active" : "tool-slot"}>
          <TextDiffTool isActive={activeTool === "text-diff"} />
        </div>
        <div className={activeTool === "image-watermark" ? "tool-slot active" : "tool-slot"}>
          <ImageWatermarkTool isActive={activeTool === "image-watermark"} />
        </div>
        <div className={activeTool === "settings" ? "tool-slot active" : "tool-slot"}>
          <SettingsView
            systemStatus={systemStatus}
            onRefreshStatus={refreshSystemStatus}
          />
        </div>
      </main>
    </div>
  );
}

export default App;
