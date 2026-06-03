# 长图处理工具 Tauri 桌面版接入规划

## 需求概述

目标是在现有 Vue 3 + Vite + TypeScript 长图处理工具基础上接入 Tauri，使应用可以作为桌面应用运行、开发调试和构建发布，同时保留当前 Web 版本与单文件版本的构建能力。

本阶段采用 MVP 优先策略：先完成 Tauri 桌面壳接入、窗口配置、开发/构建脚本和基础验证；不在第一阶段强行改造文件导入、导出、配置保存等业务流程，避免扩大风险。

## 冻结需求

- 目标平台：Windows 优先，Tauri 配置保持跨平台兼容，不在本阶段承诺 macOS/Linux 安装包验收。
- 技术方案：使用 Tauri v2，复用现有 Vite 前端构建产物。
- 桌面版 MVP：现有长图处理能力在桌面窗口内可用，包括素材导入、预览、配置导入导出、PNG/JPG 导出。
- 构建目标：支持 `tauri dev` 本地开发运行，支持 `tauri build` 生成桌面产物。
- 保留现有发布方式：`npm run build`、`npm run build:single`、`npm run test` 继续可用。
- 应用标识默认值：
  - 应用名称：`Long Image Tool`
  - 窗口标题：`长图处理工具`
  - Bundle Identifier：`com.gadget.long-image-tool`
- 原生能力边界：本阶段不新增自动更新、最近项目、原生持久化项目文件、系统托盘、深度文件系统读写权限。

## 范围与假设

### 本阶段范围

- 新增 `src-tauri/` Tauri 工程结构。
- 新增 Tauri npm 脚本与必要开发依赖。
- 配置 Tauri 使用 Vite 开发服务和 `dist` 构建产物。
- 配置基础窗口大小、标题、应用图标占位或默认图标。
- 配置合理的安全策略和最小权限。
- 验证桌面开发运行、前端构建、单元测试、Tauri 构建链路。
- 更新 README 中的桌面运行说明。

### 暂不纳入范围

- 不把浏览器文件选择器全部替换为 Tauri 原生文件对话框。
- 不把 `canvas.toBlob` + `<a download>` 导出立即替换为原生保存对话框。
- 不新增自动更新服务或签名发布流程。
- 不新增多窗口、托盘菜单、系统右键菜单。
- 不调整核心长图布局、渲染、导入解析算法。

### 默认假设

- 开发环境已经具备 Node.js、npm、Rust、Cargo。
- Windows WebView2 运行时可用；若目标机器缺失，由安装包或用户环境补齐。
- 当前浏览器 API 在 Tauri WebView 中基本可用，包括 File、Canvas、Blob、Object URL、Worker。
- Tauri v2 官方推荐配置可用于 Vite：开发阶段指向 Vite dev server，生产阶段加载 `../dist`。

## 总体设计

桌面版采用“前端业务保持 Web 化，Tauri 负责桌面壳和打包”的结构：

```mermaid
flowchart TD
    User[用户] --> Window[Tauri 桌面窗口]
    Window --> Frontend[Vue/Vite 前端应用]
    Frontend --> BrowserApi[File / Canvas / Blob / Worker API]
    Frontend --> Store[Pinia Workspace Store]
    Store --> Import[素材导入与压缩包解析]
    Store --> Layout[长图布局计算]
    Store --> Render[Canvas 渲染与导出]
    Tauri[Tauri Runtime] --> Window
    Tauri --> Bundle[Windows 桌面产物]
```

关键原则：

- Tauri 只承载桌面运行环境，不侵入核心业务代码。
- 若现有 Web API 在 Tauri WebView 中验证通过，优先保持现状。
- 只有当导入/导出在桌面环境出现兼容问题时，再引入 `@tauri-apps/plugin-dialog`、`@tauri-apps/plugin-fs` 等原生插件。
- Tauri 权限采用最小授权，避免提前打开宽泛文件系统权限。

## 接入方案

1. 初始化 Tauri v2 工程
   - 使用官方 CLI 在现有 Vite 项目中生成 `src-tauri/`。
   - Rust crate 名称建议使用 `long-image-tool` 或 `long_image_tool`。
   - 前端开发命令使用 `npm run dev`。
   - 前端构建命令使用 `npm run build`。
   - 前端构建目录使用 `../dist`。

2. package 脚本规划
   - 新增 `tauri`：调用 Tauri CLI。
   - 新增 `desktop:dev`：启动 Tauri 开发模式。
   - 新增 `desktop:build`：构建桌面应用。
   - 保留现有 `dev`、`build`、`build:single`、`preview`、`test`。

3. Vite 配置兼容
   - 保持现有 `dist` 和 `dist-single` 输出逻辑。
   - 如 Tauri 开发阶段需要固定端口，可在 `vite.config.ts` 增加 `server.strictPort` 与约定端口。
   - 不影响单文件构建模式。

4. Tauri 配置
   - `productName`：`Long Image Tool`。
   - `identifier`：`com.gadget.long-image-tool`。
   - 主窗口标题：`长图处理工具`。
   - 初始窗口建议：宽 `1280`，高 `800`，最小宽 `1024`，最小高 `700`。
   - `devUrl` 指向 Vite 本地服务。
   - `frontendDist` 指向 `../dist`。

5. 权限与安全
   - MVP 阶段不声明额外文件系统权限。
   - 禁止不必要的远程 URL 访问。
   - 保持 CSP/能力配置简洁，后续引入 Tauri 插件时再按功能补充权限。

6. 兼容性验证
   - 验证 ZIP 导入、文件夹导入、头尾模板导入。
   - 验证 Canvas 预览、高清导出 PNG/JPG。
   - 验证配置 JSON 导入导出。
   - 验证 `libarchive.js` 的 Worker/WASM 资源在 Tauri 构建中不破坏现有 ZIP-only 主流程。

## 任务拆解

### 任务 1：接入前置检查

- 目标：确认当前项目和本机环境满足 Tauri 接入条件。
- 输入：`package.json`、`vite.config.ts`、Rust/Cargo 环境。
- 预期结果：确认 Node/npm/Rust/Cargo 可用，当前项目无已有 Tauri 配置冲突。
- 验证：`npm run test`、`npm run build` 在接入前后均可运行。

### 任务 2：初始化 Tauri 工程

- 目标：新增 `src-tauri/`，生成 Rust 应用入口和 Tauri 配置。
- 输入：Tauri v2 CLI。
- 预期结果：项目包含标准 `src-tauri/Cargo.toml`、`src-tauri/src/`、`src-tauri/tauri.conf.json`。
- 验证：`cargo check` 或 Tauri 构建前置检查通过。

### 任务 3：配置 npm 桌面脚本

- 目标：让团队使用 npm 命令运行桌面开发和构建。
- 输入：`package.json`。
- 预期结果：新增 `desktop:dev`、`desktop:build` 等脚本。
- 验证：`npm run desktop:dev` 能启动桌面窗口，`npm run desktop:build` 能进入构建流程。

### 任务 4：配置 Tauri 与 Vite 连接

- 目标：让 Tauri 开发和生产加载正确的前端资源。
- 输入：`vite.config.ts`、`src-tauri/tauri.conf.json`。
- 预期结果：开发加载 Vite dev server，生产加载 `dist`。
- 验证：修改前端页面后桌面开发窗口可热更新；生产构建产物可启动。

### 任务 5：窗口与应用基础信息

- 目标：配置桌面窗口体验和应用元信息。
- 输入：默认应用名称、窗口尺寸、包标识符。
- 预期结果：窗口标题、大小、最小尺寸符合长图工具操作场景。
- 验证：桌面窗口打开后布局不拥挤，左侧配置面板和右侧预览区可正常使用。

### 任务 6：核心功能回归

- 目标：确保桌面版不破坏现有 Web 功能。
- 输入：手工测试素材、配置 JSON、导出路径。
- 预期结果：导入、预览、配置、导出主流程可用。
- 验证：
  - 文件夹导入成功。
  - ZIP 导入成功。
  - PNG/JPG 导出成功。
  - 配置文件导入导出成功。
  - 大尺寸导出风险提示仍生效。

### 任务 7：文档更新

- 目标：补充桌面版开发、构建和环境说明。
- 输入：README。
- 预期结果：开发者能根据 README 运行 Web 版和桌面版。
- 验证：README 命令与实际 `package.json` 保持一致。

## 验收标准

- `npm run test` 通过。
- `npm run build` 通过。
- `npm run build:single` 通过。
- `npm run desktop:dev` 能启动桌面窗口并加载应用。
- `npm run desktop:build` 能生成 Windows 桌面构建产物，或在缺少系统打包依赖时给出明确阻塞原因。
- 桌面窗口内完成至少一次完整流程：导入素材、应用配置、预览、导出图片。
- Web 版和单文件版构建能力未被破坏。

## 风险提示

- Tauri WebView 与浏览器在文件下载、拖拽目录、Worker/WASM 加载上可能存在差异，需要通过真实桌面运行验证。
- 当前导出使用 `<a download>`，在 Tauri 中通常可工作，但体验可能不如原生保存对话框；如出现兼容问题，应作为第二阶段引入原生保存。
- `libarchive.js` 预埋了 WASM/Worker 逻辑，即使公开入口 ZIP-only，构建链路仍需关注资源处理兼容性。
- Windows 安装包构建可能受 WebView2、Visual Studio Build Tools、WiX/NSIS 等本机依赖影响，需要把“环境问题”和“代码问题”分开判断。
- 如果后续要支持自动更新、代码签名、多平台发布，需要另起发布工程规划，不建议混入本次 MVP。

## 建议实施顺序

1. 先执行任务 1，确认当前 Web 构建和测试基线。
2. 执行任务 2-5，完成最小 Tauri 桌面壳。
3. 执行任务 6，集中验证 Web API 在桌面环境中的兼容性。
4. 执行任务 7，补齐 README。
5. 若导出或文件选择体验不达标，再规划第二阶段原生插件改造。
