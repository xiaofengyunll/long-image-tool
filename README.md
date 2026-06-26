# 长图处理工具 (Long Image Tool)

活动运营长图生成工具，将按模块文件夹组织的活动图片素材拼接为一张完整长图，支持实时预览与高清导出。

## 功能概览

- **素材导入** — 支持头部/尾部模板图、文件夹直接导入、ZIP 压缩包导入
- **模块管理** — 自动识别模块文件夹结构，支持调整模块顺序与名称
- **灵活布局** — 可配置列数、图片宽度、间距、圆角、行级裁剪比例等
- **样式定制** — 页面背景、模块背景/边框/圆角、标题字体字号颜色、头尾图过渡等均可配置
- **实时预览** — Canvas 渲染预览，支持缩放查看
- **智能导出** — 导出 PNG/JPG 长图，支持清晰度、JPG 质量和目标文件体积配置
- **自定义字体** — 支持导入 `ttf`、`otf`、`woff`、`woff2` 字体并保存到本地字体库
- **配置复用** — 支持导出/导入 JSON 配置文件，保存头尾图和所有样式配置
- **PSB 模板配置生成（桌面端）** — 通过弹窗选择 PSB/PSD，配置关键图层名称，推导长图配置并直接应用；解析失败时展示 fatal error

## 技术栈

| 类别 | 技术 |
|------|------|
| 框架 | Vue 3 |
| 语言 | TypeScript |
| 构建工具 | Vite 8 |
| 状态管理 | Pinia |
| UI 组件库 | Element Plus |
| 压缩包解析 | JSZip (ZIP) + libarchive.js（非 ZIP 格式能力已预埋，当前公开入口保持 ZIP-only） |
| 图片处理 | Canvas API、createImageBitmap |
| 导出 | canvas.toBlob + 自动像素比计算 + 目标体积迭代优化 |
| 本地字体库 | FontFace API + IndexedDB |
| 桌面端 | Tauri 2 |
| PSB/PSD 解析与图层图片导出 | psb-forge Rust path dependency |

## 项目结构

```
src/
├── main.ts                  # 应用入口，注册 Pinia / Element Plus
├── App.vue                  # 主布局：左侧配置面板 + 右侧预览工作区
├── style.css                # 全局样式
├── stores/
│   └── workspace.ts         # Pinia Store：素材导入、配置管理、布局计算触发
├── types/
│   ├── workspace.ts         # 长图工作区类型定义
│   └── psb.ts               # PSB/PSD 解析结果类型定义
├── utils/
│   ├── fileImport.ts        # 压缩包解析、图片文件解析、尺寸读取
│   ├── layout.ts            # 长图布局计算（模块/行/图片位置与裁剪）
│   ├── canvasRenderer.ts    # Canvas 渲染引擎（背景/图片/标题/边框/头尾过渡）
│   ├── canvasExport.ts      # Canvas 编码、导出风险评估和最终文件保存
│   ├── exportOptimizer.ts   # JPG/PNG 目标体积迭代优化
│   ├── fontRuntime.ts       # 字体文件校验、注册、可用性检测与渲染解析
│   ├── fontFilePicker.ts    # Tauri 原生字体选择与受限文件读取封装
│   ├── localFontLibrary.ts  # IndexedDB 自定义字体库
│   ├── configFile.ts        # JSON 配置文件读写
│   ├── psbImport.ts         # Tauri dialog + parse_psb / export_psb_layer_image 调用封装
│   ├── psbTemplate.ts       # PSB 图层匹配、模板配置推导和图片导出编排
│   └── naming.ts            # 模块/文件名排序与清理
└── assets/                  # 静态资源
src-tauri/                   # Tauri 桌面后端，注册 PSB 解析与图层图片导出 command
psb-forge/                   # Rust PSB/PSD 元数据解析器与基础图层图片导出器
```

## 核心实现

### 布局计算 (`layout.ts`)

采用自上而下的流式布局算法：

1. 根据列数、图片宽度、间距计算画布宽度
2. 头部模板按画布宽度等比缩放，置于顶部
3. 每个模块依次排列：标题栏 → 装饰图 → 图片网格（按行/列排布）
4. 行级裁剪：默认取该行最矮图片的高度，支持按行配置自定义裁剪比例
5. 图片居中裁剪：当图片宽高比与目标矩形不一致时，取中心区域裁剪
6. 尾部模板按画布宽度等比缩放，支持独立内边距

### Canvas 渲染 (`canvasRenderer.ts`)

- 分批渲染：每 8 张图片为一组，组间让出主线程避免卡顿
- 图片缓存：`Map<string, HTMLImageElement>` 避免重复加载
- 支持 AbortController 取消渲染
- 圆角矩形通过 `quadraticCurveTo` 路径 + clip 实现
- 头图仅在图片内部底部区域自然降低对比度并轻微引入背景色；尾图上方可独立启用主体纯颜色渐变

### 标题字体

- 内置字体使用稳定字体 ID，工作区配置同时保存字体 ID 和名称快照
- 可导入 `ttf`、`otf`、`woff`、`woff2` 字体文件；名称去除首尾空格后按忽略大小写规则校验重复
- Web 与桌面端均拒绝空文件、超过 `32 MiB` 的文件和字体签名无效的文件，并在保存前通过 FontFace 加载验证
- Tauri 桌面端由 Rust 命令打开系统原生文件选择器并读取所选字体，不接受前端传入任意路径；读取前校验普通文件、32 MiB 上限与字体签名
- 自定义字体文件保存于当前应用的 IndexedDB 本地字体库，配置文件不包含字体二进制数据
- 导入配置时严格按字体 ID 查找；字体缺失或无法加载时提示原字体名称，并将工作区设置回退为默认字体
- 字体 ID 是配置匹配主键；名称相同但 ID 不同的字体不会被视为同一字体
- 字体选择器只展示当前运行时实际可用的字体；已存储但加载失败的本地字体会隐藏并显示数量提示
- 清理浏览器站点数据、桌面 WebView 数据或更换运行环境可能导致本地字体丢失；仅导入有权使用的字体文件
- 当前环境不支持 FontFace API 时，自定义字体导入入口不可用，内置默认字体仍可使用

### 智能导出 (`canvasExport.ts` / `exportOptimizer.ts`)

- 导出前评估风险：超过 1.6 亿像素或单边超 32767px 直接拦截
- 高清导出自动计算像素比，综合考虑源图分辨率、浏览器限制、画布像素上限
- JPG 使用用户配置的质量传入 `canvas.toBlob`；PNG 体积主要通过像素尺寸控制
- 可设置目标文件体积，JPG 优先调整质量后降低倍率，PNG 通过降低倍率逼近
- 目标体积是逼近值，不保证精确命中；建议结果容差为目标值的 `-20%` 到 `+10%`
- 系统不会为增大文件而超过用户选择的初始倍率；达到最低倍率、最大尝试次数或初始文件已较小时会保留最佳结果
- 导出过程中展示优化进度；完成、失败、取消或无法进入容差时使用简洁消息提示，不持续展示结果详情

### 头尾图过渡

- 头图底部自然衔接默认开启，尾图上方主体过渡默认关闭；两者均可独立控制
- 头图处理目标高度限制为 `8–20px`，实际范围不超过图片高度的 `5%`；尾图过渡区域限制为 `10–100px`
- 头图处理保留原始纹理与颜色趋势，根据底部与背景的色差自适应使用 Ease-Out 权重逐步混入背景色，并加入极弱低频扰动，不创建图片外部过渡区域

### 压缩包处理 (`fileImport.ts`)

- ZIP 格式使用 JSZip 解析
- 其他归档格式通过 libarchive.js（内联 WASM Worker）解析，默认暂不开放入口
- 当前公开导入格式由 `.env` 中的 `VITE_SUPPORTED_ARCHIVE_FORMATS` 控制，默认只开放 `zip`
- 后续开放非 ZIP 格式前，需要先完成真实格式夹具、浏览器兼容、单文件构建和包体策略验证，不能仅通过修改环境变量发布
- 自动推断压缩包根目录层级，过滤 `__MACOSX`、隐藏文件等系统文件

### PSB 模板配置生成 (`psb-forge`)

- 桌面端提供“PSB 模板配置”弹窗，使用 Tauri 原生文件对话框选择 `.psb` / `.psd` 文件路径。
- Rust 后端通过 `parse_psb` 解析文档元数据和图层树，并通过 `export_psb_layer_image` 导出指定普通图层或可见 group 的 PNG dataUrl。
- 前端按用户配置的图层名称匹配头图、尾图、内容区/模块容器、模块背景和模块标题饰图，再将可推导字段合并到当前工作区配置。
- 匹配或推导失败的字段保留当前值；PSB 文件本身解析失败时阻塞生成并展示 fatal error，模板生成流程不展示 parser warning。
- 头图、尾图、模块标题饰图可从普通 raster 图层或可见 group 基础合成导出并应用，模块标题仍由活动图素材文件夹结构决定。
- MVP 保真边界：优先支持 8-bit RGB/RGBA 普通像素图层、透明 PNG 和可见 group 的基础 alpha 合成；不承诺完整还原混合模式、蒙版、调整图层、智能对象、文字渲染和复杂图层效果。
- 当前不会把 PSB 图层直接转换为活动图素材 `ImageItem`，也不支持编辑 PSB 或回写 Photoshop 文档；该能力限定桌面端，Web/单文件构建不包含 PSB 模板生成入口。

## 启动流程

### 环境要求

- Node.js >= 18
- pnpm / npm / yarn

### 安装与运行

```bash
# 安装依赖
npm install

# 启动开发服务器
npm run dev

# 启动 Tauri 桌面开发模式（PSB 模板配置入口需要桌面模式）
npm run desktop:dev

# 构建生产版本
npm run build

# 构建单文件版本（内联所有资源，可在浏览器直接打开）
npm run build:single

# 运行单元测试
npm run test

# 预览构建产物
npm run preview

# 构建 Tauri 桌面安装包
npm run desktop:build

# 按当前系统构建指定桌面安装包
npm run desktop:build:windows  # Windows: MSI + NSIS
npm run desktop:build:macos    # macOS: .app + .dmg
npm run desktop:build:linux    # Linux: AppImage + DEB + RPM
```

桌面端安装包需要在对应目标系统上构建：Windows 构建 Windows 安装包，macOS 构建 `.app` / `.dmg`，Linux 构建 `AppImage` / `deb` / `rpm`。Tauri 会自动合并 `src-tauri/tauri.macos.conf.json` 或 `src-tauri/tauri.linux.conf.json` 中的平台打包配置；构建产物位于 `src-tauri/target/release/bundle/` 下。

### GitHub Actions 多平台打包

项目内置 `.github/workflows/desktop-build.yml`，可在 GitHub 仓库的 `Actions` 页面手动运行 `Desktop Build`，也可以推送 `v*` 标签自动打包并挂载到 GitHub Release：

```bash
git tag v0.1.0
git push origin v0.1.0
```

Actions 会分别使用 `windows-latest`、`macos-latest`、`ubuntu-latest` 构建对应平台安装包，并上传为 workflow artifacts。

### 环境配置

项目通过 `.env` 控制公开支持的素材压缩包格式：

```bash
VITE_SUPPORTED_ARCHIVE_FORMATS=zip
```

当前发布配置保持 `zip`。代码中预埋的 `tar`、`tar.gz`、`tgz`、`rar`、`7z` 需要在阶段 4 开放门禁通过后，才允许加入公开支持列表；修改后需要重新启动开发服务器或重新构建。

### 使用流程

1. **导入头部模板** — 点击"头部模板"卡片，选择长图顶部固定图
2. **导入尾部模板** — 点击"尾部模板"卡片，选择长图底部固定图
3. **导入素材** — 通过文件夹或 ZIP 压缩包导入活动图片，按模块文件夹组织
4. **调整配置** — 在左侧面板调整列数、间距、颜色、标题、字体和头尾过渡等样式
5. **应用配置** — 点击"应用配置"刷新 Canvas 预览
6. **配置导出** — 选择 PNG/JPG、导出清晰度、JPG 质量，并按需开启目标文件体积
7. **导出长图** — 点击"导出 PNG/JPG"，通过简洁消息确认完成、失败、取消或目标体积无法命中
8. **（可选）管理字体** — 在标题字体区域点击“管理字体”，可新增、编辑或删除本地自定义字体
9. **（可选）导出配置文件** — 保存头尾图和样式配置为 JSON；自定义字体文件不会写入配置
10. **（桌面端可选）生成 PSB 模板配置** — 在“PSB 模板配置”弹窗选择 Photoshop 文档，调整关键图层名称，生成并直接应用可推导的长图配置；未命中或无法可靠推导的字段保留当前值
