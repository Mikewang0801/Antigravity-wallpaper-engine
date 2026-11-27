# Antigravity Wallpaper Engine

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)

在 **Antigravity** 中实时显示本机 **Wallpaper Engine** 的 **Video（视频）/ Web（网页）/ Scene（场景）** 壁纸，或导入本地视频与图片作为动态背景。

纯 Node.js 原生实现，**零第三方依赖**（无需 `npm install`），不修改客户端安装文件，同时原生支持 **Windows** 与 **WSL2** 跨系统自动注入。

![Preview](imgs/preview.jpg)

---

## 核心特性

- **零依赖启动**：仅需 Node.js `>= 22`（或客户端自带 `agy-node`），克隆后即可直接运行或安装。
- **全面支持 Steam Wallpaper Engine 壁纸库（App ID `431960`）**：
  - **Video 壁纸**：原生 `<video>` 静音循环播放，支持 HTTP Range 分片流。
  - **Web 壁纸**：在隔离 `iframe` 中运行。
  - **Scene 场景壁纸（方案二引擎）**：内置纯 Node.js 零依赖 **`PKGV` / `TEXB`（v1~v4）+ LZ4 + DXT1/DXT5 解包器**，按需提取 `scene.pkg` 内嵌视频或高清主背景图（叠加柔和鼠标微视差动效），若遇特殊纹理则自动无缝降级至 `preview.*`，并本地缓存秒开。
- **原生 WSL2 跨系统支持**：
  - 自动扫描 Windows 宿主机磁盘（`/mnt/c`～`/mnt/f`）中的 Steam 与 `libraryfolders.vdf` 壁纸库；
  - 自动读取 Windows 侧 Antigravity 的 `DevToolsActivePort`，通过轻量 TCP-over-stdio 桥接打通 WSL2 到 Windows CDP 调试端口。
- **自定义壁纸导入与管理**：支持导入本地视频（`.mp4`、`.webm`、`.m4v`、`.mov`）和图片（`.jpg`、`.png`、`.webp`、`.gif`、`.bmp`），支持在面板内重命名、删除和打开目录。
- **原生 Sidecar 插件集成**：支持一键安装为 Antigravity 原生插件（`~/.gemini/config/plugins/antigravity-wallpaper-engine`），随客户端自动启动、断线重连。
- **轻量毛玻璃悬浮面板**：工作台右下角低透明度圆形按钮，悬停显形；支持调节暗色遮罩（0% ~ 95%）、暂停/恢复、一键隐藏背景。

---

## 快速安装（作为 Antigravity 原生插件）

### macOS / Linux / WSL2
```bash
git clone https://github.com/Mikewang0801/Antigravity-wallpaper-engine.git
cd Antigravity-wallpaper-engine
sh ./install.sh
```
安装完成后重启 Antigravity，后台壁纸服务会随客户端自动拉起并注入工作台。

卸载（保留其他插件与聊天记录）：
```bash
sh ./uninstall.sh
```

### Windows (PowerShell)
```powershell
git clone https://github.com/Mikewang0801/Antigravity-wallpaper-engine.git
cd Antigravity-wallpaper-engine
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```
如需同时在桌面生成带调试端口的快捷方式 **Antigravity (Wallpaper)**：
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Shortcut
```

---

## 命令行直接使用

```bash
# 查看扫描到的 Video / Web / Scene 壁纸列表
npm run list

# 启动壁纸服务并自动连接 CDP（Windows / WSL2 通用）
npm start

# 仅启动浏览器预览（访问 http://127.0.0.1:32190）
npm run preview

# 运行单元测试
npm test
```

### 常用参数
- `--steam <目录>`：手动指定 Steam 安装目录
- `--library <目录>`：手动添加额外的 Steam 库或 `431960` 目录（可重复）
- `--port <端口>`：本地壁纸服务端口（默认 `32190`）
- `--cdp-port <端口>`：指定 CDP 调试端口（WSL2 下默认自动读取 `DevToolsActivePort`）
- `--darkness <0..0.95>`：初始暗色遮罩浓度（默认 `0.55`）

---

## 致谢与协议

- 上游基础架构来自 [liutianba-X/antigravity-wallpaper](https://github.com/liutianba-X/antigravity-wallpaper)（MIT License）。
- 本仓库在此基础上新增了 **Scene `.pkg`/`.tex` 解包与视差引擎**、**WSL2 跨系统 CDP 自动桥接** 以及 **Antigravity 原生插件打包与统一安装器**。
- 基于 [MIT License](./LICENSE) 开源。
