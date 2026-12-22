# mtototools

[English](./README.md) | 简体中文

本地优先的桌面效率工具集，基于 **Tauri v2 + React + TypeScript + Rust + Python Worker** 构建。

## 核心功能

### 音视频工具
- **音频拆分 / 提取**：
  - 支持三种切分模式：自定义多区间提取、按分割点切分、按固定时长等分。
  - 内置音频播放与轻量波形可视化，支持点击波形定位、快捷键打点，并与 `HH:MM:SS.ms` 输入框双向同步。
  - 支持「无损快速（流拷贝）」与「精确重编码（`MP3` / `WAV` / `M4A` / `FLAC`）」两种导出模式。

### 文件管理
- **极速文件查找**：
  - macOS 下优先调用 Spotlight（`mdfind`）毫秒级检索，并内置 Rust 目录直扫兜底。
  - 支持内联筛选语法、分类/大小/修改时间过滤、正则匹配、QuickLook 快速预览、在访达中定位、安全移至废纸篓以及一键发送至批量重命名。
- **文件夹收藏**：
  - 支持按彩色分类管理常用目录，提供置顶、备注、搜索、列表/网格视图与路径有效性校验。
  - 支持一键在文件管理器或指定终端（Terminal、iTerm2、Warp、Alacritty、Kitty、WezTerm、Ghostty 等）中打开。
  - 支持单个/批量文件夹备份（自动跳过缓存目录、实时进度、随时取消与备份历史记录）以及 JSON 配置导入导出。
- **批量重命名**：
  - 自由组合前缀、后缀、查找替换（支持正则）、大小写规范、序号递增与扩展名规则。
  - 提供改名前后实时对照预览、重名与非法字符告警，以及一键批量撤销。
- **文本差异比对**：
  - 基于 CodeMirror 6 Merge 的双栏/统一视图，支持原位编辑、块级采纳合并、多语言语法高亮与 Patch 复制。
  - 支持多编码识别与保持（UTF-8、GBK、UTF-16）以及换行符（LF / CRLF）处理。

### 图片处理
- **图片加水印**：
  - 实时画布预览文字水印，支持单点自由拖拽、九宫格锚点定位以及全屏交错斜纹平铺。
  - 支持字体、字号、透明度、旋转角度、阴影、描边、预设保存与安全批量导出（原格式 / `JPEG` / `PNG` / `WebP`，自动防重名不覆盖原图）。

### 系统与设置
- **运行环境自检**：查看 Python Worker 与 `ffmpeg` / `ffprobe` 状态，支持配置自定义可执行文件路径。
- **中英双语界面**：默认英文，可在设置页即时切换为简体中文。
- **版本管理**：统一管理前端、Tauri 与 Rust 的 SemVer 版本号，并在界面内展示当前版本。

## 技术栈

- **桌面端与原生能力**：Tauri v2（Rust）
- **前端界面**：React 19、TypeScript、Vite、CodeMirror 6、Lucide Icons
- **音视频与批处理 Worker**：Python >= 3.10（仅依赖标准库）+ `ffmpeg` / `ffprobe`

## 环境要求

- **Node.js** >= 18
- **Rust / Cargo**（稳定版工具链）
- **Python** >= 3.10
- **ffmpeg** 与 **ffprobe**（音视频工具依赖，可在「系统状态与设置」页配置自定义路径）

## 开发与构建

```bash
# 安装前端依赖
npm install

# 启动桌面开发模式
npm run tauri:dev

# 前端类型检查与生产构建
npm run build

# 打包桌面端安装包
npm run tauri:build

# 运行 Python 单元测试
pytest
```

## 版本管理

项目通过 [scripts/bump_version.py](./scripts/bump_version.py) 统一同步 `package.json`、`src-tauri/tauri.conf.json` 与 `src-tauri/Cargo.toml` 的版本号。

```bash
# 校验三处配置文件版本号是否一致
npm run version:check

# 升级或指定版本号（支持 patch | minor | major | 具体 SemVer）
npm run version:bump -- patch
npm run version:bump -- 0.2.0
```

版本变更记录请参见 [CHANGELOG.md](./CHANGELOG.md)。
