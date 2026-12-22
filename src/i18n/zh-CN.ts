import type { TranslationDict } from "./en";

/**
 * 简体中文翻译字典
 */
export const zhCN: TranslationDict = {
  app: {
    subtitle: "桌面效率工具集",
    expandSidebar: "展开左侧主菜单",
    collapseSidebar: "向左隐藏侧边栏",
    toolNavAria: "工具导航"
  },
  categories: {
    media: "音视频工具",
    files: "文件管理",
    image: "图片处理"
  },
  tools: {
    "audio-splitter": {
      name: "音频拆分 / 提取",
      shortDesc: "可视化波形打点，支持多区间提取、分割点切分与固定时长等分"
    },
    "file-finder": {
      name: "极速文件查找",
      shortDesc: "macOS Spotlight 毫秒级检索 + 目录直扫兜底，支持内联语法、QuickLook 与批量联动"
    },
    "folder-bookmarks": {
      name: "文件夹收藏",
      shortDesc: "归类收藏常用目录，支持置顶、点击快速打开、多终端一键启动与备份管理"
    },
    "batch-rename": {
      name: "批量重命名",
      shortDesc: "组合前缀、替换、正则与序号规则，带实时预览与一键撤销"
    },
    "text-diff": {
      name: "文本差异比对",
      shortDesc: "双栏原位编辑与实时差异高亮，支持块级采纳合并、多编码读写与 Patch 复制"
    },
    "image-watermark": {
      name: "图片加水印",
      shortDesc: "实时预览文字水印，支持单点拖拽、全屏斜纹平铺、预设与批量导出"
    },
    settings: {
      name: "系统设置",
      shortDesc: "检测 Python / ffmpeg 环境、配置自定义路径、切换语言与查看版本信息"
    }
  },
  common: {
    browse: "浏览",
    open: "打开",
    save: "保存",
    saving: "保存中...",
    cancel: "取消",
    delete: "删除",
    clear: "清空",
    reset: "重置",
    refresh: "刷新",
    copy: "复制",
    copied: "已复制",
    close: "关闭",
    confirm: "确认",
    loading: "加载中...",
    unknown: "未知"
  },
  job: {
    submitFailed: "任务启动失败",
    running: "正在处理...",
    succeeded: "处理完成",
    failed: "处理失败"
  },
  settings: {
    title: "系统状态与设置",
    desc: "查看 Python Worker 与音视频依赖（ffmpeg / ffprobe）健康状态，配置自定义路径、界面语言与版本信息。",
    recheckEnv: "重新检测环境",
    savedMsg: "设置已保存，并已重新检测依赖环境。",
    languageCardTitle: "界面语言",
    languageLabel: "显示语言",
    languageHint: "系统默认使用英文，切换后立即生效。",
    langEn: "English",
    langZh: "简体中文",
    envCardTitle: "运行环境自检",
    checkingEnv: "正在检测运行环境...",
    ffmpegStatusReady: "ffmpeg 环境就绪",
    ffmpegStatusMissing: "ffmpeg 未配置",
    pythonWorker: "Python Worker ({version})",
    ffmpegMissingHint: "未检测到，请安装 ffmpeg 或在下方手动指定路径",
    ffprobeMissingHint: "未检测到，通常随 ffmpeg 一同安装",
    dataDir: "数据与配置目录",
    customPathCardTitle: "自定义依赖路径（留空自动探测系统 PATH）",
    ffmpegPathLabel: "ffmpeg 可执行文件路径",
    ffmpegPathPlaceholder: "例如 /opt/homebrew/bin/ffmpeg（留空自动探测）",
    ffprobePathLabel: "ffprobe 可执行文件路径",
    ffprobePathPlaceholder: "留空时自动从 ffmpeg 同目录或 PATH 探测",
    selectBinaryTitle: "选择 {field} 可执行文件",
    saveConfig: "保存配置",
    aboutCardTitle: "关于与版本信息",
    appVersionLabel: "应用版本",
    authorLabel: "作者",
    platformLabel: "运行平台"
  }
};
