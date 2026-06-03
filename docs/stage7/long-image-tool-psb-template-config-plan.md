# 长图处理工具阶段 7 PSB 模板配置生成规划

生成日期：2026-06-03

关联文档：

- `docs/stage6/long-image-tool-psb-forge-integration-plan.md`
- `src/utils/settings.ts`
- `src/utils/configFile.ts`
- `src/types/workspace.ts`
- `src/types/psb.ts`

## 1. 需求概述

阶段 7 的目标是在阶段 6 已完成的 PSB/PSD 结构解析基础上，继续扩展“从 PSB 生成长图模板配置”的能力。用户在桌面端导入 PSB 后，通过弹窗配置关键图层名称，系统按图层名称定位头图、尾图、内容区/模块容器、模块背景和模块标题饰图，并尽可能推导当前长图配置项。

生成后的配置直接应用到当前工作区：解析成功的字段覆盖当前值，解析失败或未命中的字段保留当前上下文值，不再弹出覆盖确认。理想状态下，用户完成 PSB 模板配置生成后，只需要继续导入活动图文件夹或素材压缩包，就可以生成并导出长图。

## 2. 冻结需求

- 入口交互：点击 PSB 导入后打开弹窗，不再只通过左侧 PSB section 直接选择文件并展示结构。
- 弹窗内容：
  - PSB/PSD 文件导入入口。
  - 图层名称配置表单。
  - 生成配置按钮。
  - 必要的解析状态和失败提示。
- 默认图层名称配置：
  - 头图。
  - 尾图。
  - 内容区/模块容器。
  - 模块背景。
  - 模块标题饰图。
- 不包含分割线配置。
- 模块标题由活动图素材文件夹结构决定，不从 PSB 标题图层推导。
- 图层匹配规则：
  - 精确匹配。
  - 大小写不敏感。
  - 可见图层优先。
  - 再按图层顺序。
  - 单项只取第一个命中图层。
- 配置应用策略：
  - 生成配置后直接应用到当前工作区。
  - 解析成功的配置项覆盖当前值。
  - 解析失败、缺失或无法可靠推导的配置项保留当前上下文值。
  - 不展示 warning。
  - 只有 PSB 文件本身解析失败才阻塞。
- 图片导出范围：
  - 头图、尾图、模块标题饰图可从匹配到的普通图层或 group 导出。
  - 导出结果使用 base64/dataUrl，兼容现有配置导入导出的图片结构。
  - group 导出按组内可见子图层做基础合成。
- 图片导出边界：
  - 阶段 7 MVP 不要求完整 Photoshop 渲染保真。
  - 优先支持普通像素图层和可见 group 基础合成。
  - 混合模式、蒙版、调整图层、智能对象、文字渲染、复杂图层效果等无法还原时，不阻塞整体配置应用，对应图片保留当前值。
- 配置提取范围尽量与 `settings.ts` 保持一致：
  - 页面左右 padding。
  - 模块间距。
  - 模块 padding。
  - 标题高度。
  - 图片宽度。
  - 图片间距。
  - 列数。
  - 圆角。
  - 颜色。
  - 字体。
  - 字号。
  - 边框。
  - 背景色。
  - 页脚 padding。
  - 头图与模块间距。
- 画布宽度不提取，由当前生成逻辑自适应。

## 3. 范围与假设

### 3.1 本阶段范围

- 新增 PSB 模板配置生成弹窗。
- 新增图层名称配置模型、默认值和校验。
- 在现有 PSB 解析结果基础上实现图层匹配。
- 扩展 `psb-forge`，支持导出指定图层或 group 的基础合成图片。
- 扩展 Tauri command，返回模板配置推导所需的结构化数据和图片 dataUrl。
- 新增前端模板配置推导 service，将 PSB 图层 bbox、颜色、圆角和导出图片转换为当前工作区配置。
- 扩展 workspace store，支持直接应用 PSB 生成配置。
- 补充单元测试、组件测试、Rust 测试和桌面构建验证。
- 更新 README 或阶段文档中的能力边界说明。

### 3.2 暂不纳入范围

- 不实现完整 PSD/PSB 视觉渲染器。
- 不支持编辑 PSB 或回写 Photoshop 文档。
- 不把 PSB 图层直接转换为活动图素材 `ImageItem`。
- 不从 PSB 标题文字生成模块标题。
- 不新增分割线配置项。
- 不保证所有混合模式、蒙版、调整图层、智能对象、文字图层和图层效果都能还原。
- 不要求 Web/单文件模式支持 PSB 模板配置生成；该能力继续限定桌面端。

### 3.3 默认假设

- 当前 PSB 模板中关键图层命名可通过精确名称配置定位。
- 内容区/模块容器可能有多个命中，阶段 7 只取第一个作为标准模块布局参考。
- 模块背景用于推导模块背景色、边框、圆角和模块区域 bbox。
- 活动图布局可通过模块容器、模块背景和可识别的图片占位图层之间的 bbox 关系尽量推导。
- 若某项推导缺少必要参考图层，则保留当前工作区配置，不使用全局默认值重置用户已有修改。

## 4. 总体设计

阶段 7 建议采用“Rust 负责 PSB 图层图片导出，前端负责规则配置和业务配置推导”的结构。

```mermaid
flowchart TD
    User[用户打开 PSB 导入弹窗] --> Dialog[配置 PSB 文件和图层名称]
    Dialog --> Parse[调用 parse_psb 解析结构]
    Parse --> Match[前端按名称规则匹配关键图层]
    Match --> Export[调用导出图层图片 command]
    Export --> Derive[前端推导 WorkspaceSettings 和图片配置]
    Derive --> Apply[直接应用到当前工作区]
    Apply --> Assets[用户导入活动图素材]
    Assets --> Preview[生成预览并导出长图]
```

关键原则：

- 图层名称配置属于前端业务规则，不写死在 `psb-forge`。
- PSB 图片导出由 Rust 后端完成，避免前端读取大文件。
- 配置推导输出为 patch，不生成完整替换对象；未解析字段自然保留当前上下文值。
- 图片导出失败只影响对应图片字段，不影响其他样式配置应用。
- 阶段 7 继续保护现有素材导入、配置导入导出、Canvas 预览和导出流程。

## 5. 数据与接口设计

### 5.1 图层名称配置

建议新增前端类型：

```ts
export interface PsbTemplateLayerNameConfig {
  header: string
  footer: string
  contentContainer: string
  moduleBackground: string
  moduleTitleDecoration: string
}
```

默认值：

```ts
{
  header: '头图',
  footer: '尾图',
  contentContainer: '内容区/模块容器',
  moduleBackground: '模块背景',
  moduleTitleDecoration: '模块标题饰图',
}
```

如果实际 PSB 习惯使用不同名称，用户可在弹窗中修改后重新生成。

### 5.2 图层匹配结果

建议新增前端类型：

```ts
export interface PsbTemplateLayerMatch {
  role: keyof PsbTemplateLayerNameConfig
  configuredName: string
  layerId: string | null
  layerName: string | null
  matched: boolean
}
```

匹配流程：

1. 扁平化 PSB 图层树，保留原始遍历顺序。
2. 按 `name.trim().toLowerCase()` 与配置项精确比较。
3. 命中列表中先筛选可见图层。
4. 若存在可见命中，取第一个可见命中。
5. 若不存在可见命中，取第一个不可见命中。
6. 无命中时返回 `null`，对应配置保留当前值。

### 5.3 图片导出接口

建议在 Tauri 后端新增 command：

```rust
#[tauri::command]
async fn export_psb_layer_image(input: ExportPsbLayerImageInput) -> Result<ExportPsbLayerImageResult, ParseErrorDto>
```

输入建议：

```ts
export interface ExportPsbLayerImageInput {
  path: string
  layerId: string
  format: 'png'
}
```

输出建议：

```ts
export interface ExportPsbLayerImageResult {
  name: string
  mimeType: 'image/png'
  width: number
  height: number
  byteLength: number
  dataUrl: string
}
```

说明：

- 阶段 7 MVP 先固定导出 PNG，保持透明背景。
- 如果后续需要减小配置文件体积，再评估 WebP 或 JPEG。
- `dataUrl` 直接用于现有 `ConfigImagePayload`。

### 5.4 配置推导 patch

建议新增前端中间模型：

```ts
export interface PsbTemplateConfigPatch {
  settings: Partial<WorkspaceSettings>
  headerImage: ConfigImagePayload | null
  footerImage: ConfigImagePayload | null
  moduleHeaderDecorationImage: ConfigImagePayload | null
}
```

应用时：

- `settings` 只覆盖 patch 中存在的字段。
- `headerImage` 为 `null` 表示保留当前头图，不表示清空。
- `footerImage` 为 `null` 表示保留当前尾图。
- `moduleHeaderDecorationImage` 为 `null` 表示保留当前模块标题饰图。

## 6. 配置推导规则

### 6.1 尺寸和间距

优先从 bbox 关系推导：

- `padding.left` / `padding.right`：由内容区/模块容器或模块背景相对文档左右边距推导。
- `headerModuleGap`：由头图 bbox bottom 到第一个内容区/模块容器 bbox top 的距离推导。
- `moduleFooterGap`：由最后一个内容区/模块容器 bbox bottom 到尾图 bbox top 的距离推导。
- `footerPadding`：由尾图 bbox 相对文档边界推导。
- `modulePadding`：由模块背景 bbox 与内容占位区域之间的内距尽量推导。
- `moduleGap`：如果命中多个内容区/模块容器，可用相邻容器之间垂直距离推导；如果只命中一个，保留当前值。
- `titleHeight`：优先由模块标题饰图或标题区域参考图层高度推导；无法识别时保留当前值。
- `imageWidth`、`imageGap`、`columns`：从模块容器内活动图占位图层的 bbox 序列尽量推导；如果当前阶段没有明确活动图占位命名，可保留当前值。

### 6.2 颜色、圆角和边框

优先从图层元数据推导：

- `backgroundColor`：优先从文档背景或最大背景色图层推导；不可靠时保留当前值。
- `moduleBackgroundColor`：从模块背景图层 fill 色推导。
- `moduleRadius`：从模块背景图层圆角推导。
- `moduleBorderEnabled`：存在 stroke 色或 stroke 宽度时启用。
- `moduleBorderColor`：从模块背景 stroke 色推导。
- `moduleBorderWidth`：从模块背景 stroke 宽度推导；若当前 parser 无 stroke width，则保留当前值。
- `moduleBorderStyle`：阶段 7 默认只推导 `solid`，其他样式保留当前值。
- `titleBackgroundColor`：从模块标题饰图或标题背景参考图层 fill 色推导；无法判断时保留当前值。
- `titleRadius`：从标题饰图或标题背景图层圆角推导。
- `imageRadius`：从活动图占位图层圆角推导；缺少活动图占位时保留当前值。

### 6.3 字体与字号

若 `psb-forge` 当前可解析文本图层信息，则推导：

- `titleFontFamily`：映射到 `BUILT_IN_TITLE_FONT_FAMILIES` 中支持的字体；无法映射时保留当前值。
- `titleFontSize`：从文本图层字号推导。
- `titleColor`：从文本颜色推导。

如果当前 parser 尚未输出文本字体和字号，则阶段 7 应将其列为 parser 扩展任务；扩展失败时保留当前值。

## 7. 图片导出方案

### 7.1 Rust parser 扩展

`psb-forge` 需要新增按图层 ID 导出图片的能力。MVP 建议分两层实现：

- 图层像素读取：识别普通 raster layer 的通道数据，解码为 RGBA buffer。
- group 基础合成：递归收集 group 内可见普通图层，按 bbox 和图层顺序绘制到 group bbox 画布上。

输出为 PNG bytes，再由 Tauri command 转为 base64 dataUrl。

### 7.2 保真边界

MVP 合成规则：

- 支持普通像素图层。
- 支持可见 group 的普通子图层基础 alpha 合成。
- 支持透明背景。
- 不强制支持混合模式、蒙版、调整图层、智能对象、文字渲染和复杂图层效果。

失败策略：

- 对应图片导出失败时返回结构化错误给前端。
- 前端捕获后保留当前图片值。
- 不阻塞其他配置字段应用。

## 8. UI 设计

### 8.1 弹窗结构

建议使用 Element Plus `ElDialog`：

- 标题：`PSB 模板配置`
- 顶部：PSB/PSD 文件选择区域，展示已选文件名和解析状态。
- 中部：图层名称配置表单。
- 下方：匹配结果摘要，只展示是否命中，不展示 parser warning。
- 底部操作：
  - `取消`
  - `选择 PSB/PSD`
  - `生成并应用配置`

### 8.2 交互状态

- 未选择文件：生成按钮禁用。
- 正在解析：显示 loading。
- PSB 解析失败：显示 fatal error。
- 部分图层未命中：不阻塞生成，可在匹配摘要中显示“保留当前值”。
- 图片导出失败：不阻塞生成，可在最终 toast 中提示“部分图片未导出，已保留当前图片”。
- 生成成功：关闭弹窗，刷新当前工作区配置和预览状态。

## 9. 任务拆解

```mermaid
flowchart TD
    A[需求和现有模型对齐] --> B[PSB 图层匹配规则]
    B --> C[Rust 图层图片导出]
    C --> D[Tauri command 接口]
    D --> E[前端配置推导 service]
    E --> F[workspace store 应用 patch]
    F --> G[PSB 模板配置弹窗]
    G --> H[测试与文档]
```

### TASK-S7-001：定义阶段 7 类型和默认配置

目标：

- 为 PSB 模板配置生成建立前端类型基础。

任务内容：

- 新增图层名称配置类型。
- 新增匹配结果类型。
- 新增配置 patch 类型。
- 定义默认图层名称。

验收标准：

- 类型覆盖头图、尾图、内容区/模块容器、模块背景、模块标题饰图。
- 不包含分割线。

### TASK-S7-002：实现图层匹配工具

目标：

- 根据冻结规则从 PSB 图层树中定位关键图层。

任务内容：

- 扁平化图层树。
- 实现大小写不敏感的精确匹配。
- 实现可见优先和图层顺序优先。
- 为未命中场景返回可解释结果。

验收标准：

- 同名多图层时优先取可见图层。
- 多个可见同名图层时取遍历顺序第一个。
- 未命中不抛错。

### TASK-S7-003：扩展 `psb-forge` 图层像素导出能力

目标：

- 支持从指定普通图层导出 PNG dataUrl 所需的 RGBA 数据。

任务内容：

- 梳理 PSB layer channel data 读取能力。
- 实现普通 raster layer 通道解码。
- 合成 RGBA buffer。
- 使用 Rust PNG 编码库输出 PNG bytes。
- 补充小型 fixture 测试。

验收标准：

- 普通像素图层可导出透明 PNG。
- 输出宽高与图层 bbox 一致。
- 不支持的图层类型返回结构化错误。

### TASK-S7-004：实现 group 基础合成

目标：

- 支持将 group 内可见普通图层基础合成为一张图片。

任务内容：

- 根据 group 图层树收集可见子图层。
- 计算 group bbox。
- 按图层顺序和 bbox 偏移绘制到目标 buffer。
- 使用普通 alpha over 合成。
- 对不支持的子图层跳过或返回局部 warning，但不让前端展示 parser warning。

验收标准：

- group 导出可得到基础合成 PNG。
- 不支持的效果不会导致进程崩溃。
- 大文件导出不会读取无关图层像素。

### TASK-S7-005：新增 Tauri 图片导出 command

目标：

- 前端可按文件路径和图层 ID 请求图片 dataUrl。

任务内容：

- 新增 `export_psb_layer_image` command。
- 使用 `spawn_blocking` 包装阻塞解析与导出。
- 返回 `name`、`mimeType`、`width`、`height`、`byteLength`、`dataUrl`。
- 注册 command。

验收标准：

- 缺失文件、缺失图层、不支持图层类型均返回结构化错误。
- 成功路径返回可用于 `ConfigImagePayload` 的 dataUrl。

### TASK-S7-006：实现 PSB 模板配置推导 service

目标：

- 将图层匹配结果和 PSB 元数据转换为当前工作区配置 patch。

任务内容：

- 从 bbox 推导 padding、gap、columns、imageWidth、titleHeight 等字段。
- 从颜色、圆角、描边推导样式字段。
- 从文本信息尽量推导字体、字号和标题颜色。
- 调用图片导出 command 获取头图、尾图、模块标题饰图。
- 对失败字段保留为空，不写入 patch。

验收标准：

- 不会把解析失败字段写成默认值覆盖用户已有配置。
- 输出 patch 可被 store 安全应用。

### TASK-S7-007：扩展 workspace store 应用 PSB 配置

目标：

- 让 PSB 生成配置直接覆盖当前可解析字段。

任务内容：

- 新增 `applyPsbTemplateConfigPatch()` action。
- 对 settings 做字段级合并。
- 对图片 payload 转为 `TemplateImage` / `DecorationImage`。
- 替换图片时释放旧 objectUrl。
- 必要时刷新 Canvas 预览。

验收标准：

- 可解析字段覆盖当前值。
- 未解析字段保留当前值。
- 图片替换不泄漏 objectUrl。
- 应用后触发预览刷新。

### TASK-S7-008：新增 PSB 模板配置弹窗

目标：

- 替换阶段 6 的直连式 PSB 导入体验。

任务内容：

- 新增弹窗开关状态。
- 在弹窗中展示文件选择、图层名称配置和匹配摘要。
- 点击生成时完成解析、匹配、导出图片、推导配置和应用。
- 保留 PSB 图层树查看能力，可作为弹窗内折叠详情或左侧 section 的解析结果展示。

验收标准：

- 用户可在一个弹窗内完成 PSB 模板配置生成。
- 不展示 warning。
- fatal error 可读。
- 成功后直接应用配置。

### TASK-S7-009：补充测试

目标：

- 覆盖阶段 7 的核心规则和回归边界。

任务内容：

- 前端单元测试：
  - 图层匹配规则。
  - 配置推导 patch。
  - 未解析字段保留。
  - 图片导出失败不阻塞。
- store 测试：
  - 应用 patch 覆盖字段。
  - 未提供字段保留上下文。
  - 图片替换释放旧 URL。
- 组件测试：
  - 弹窗打开。
  - 默认图层名称展示。
  - 生成成功后关闭并应用。
  - PSB 解析失败展示 fatal error。
- Rust 测试：
  - 普通图层导出。
  - group 基础合成。
  - 不支持图层类型错误。

验收标准：

- `npm run test` 通过。
- `psb-forge cargo test` 通过。
- `src-tauri cargo test` 通过。

### TASK-S7-010：构建验证和文档更新

目标：

- 确认阶段 7 不破坏现有发布链路。

任务内容：

- 执行 `npm run build`。
- 执行 `npm run build:single`。
- 执行 `npm run desktop:build`。
- 更新 README 的 PSB 能力说明。
- 记录阶段 7 验证结果。

验收标准：

- Web 构建和单文件构建不因桌面 PSB 能力失败。
- 桌面构建通过。
- 文档明确 PSB 图片导出的 MVP 保真边界。

## 10. 验收标准

- 桌面端点击 PSB 导入后打开模板配置弹窗。
- 弹窗提供 PSB/PSD 文件选择和默认图层名称配置。
- 图层匹配遵循精确匹配、大小写不敏感、可见优先、图层顺序优先。
- PSB 解析失败时阻塞生成并展示 fatal error。
- 单个图层缺失、配置项无法推导或图片导出失败时，不阻塞整体配置应用。
- 可解析出来的 settings 字段覆盖当前工作区配置。
- 未解析出来的 settings 字段保留当前工作区值。
- 头图、尾图、模块标题饰图可从普通图层或 group 导出为 dataUrl 并应用。
- 图片导出失败时保留当前图片。
- 应用 PSB 配置后，用户继续导入活动图文件夹或压缩包即可进入现有预览和导出流程。
- 不新增分割线配置。
- 不从 PSB 推导模块标题。
- `npm run test`、`npm run build`、`npm run build:single`、`npm run desktop:build` 通过，或记录明确环境阻塞原因。
- `psb-forge cargo test` 和 `src-tauri cargo test` 通过。

## 11. 风险与应对

### 11.1 PSB 图层像素解码复杂度高

风险：

- 普通图层通道格式、压缩方式、位深和颜色模式可能比结构解析复杂得多。

应对：

- MVP 先限定 8-bit RGB/RGBA 普通像素图层。
- 不支持类型返回结构化错误，前端保留当前图片。
- 用真实样例和小 fixture 分层验证。

### 11.2 group 合成无法完整还原 Photoshop

风险：

- 混合模式、蒙版、调整图层、智能对象和文字图层会造成导出图片与 Photoshop 视觉不一致。

应对：

- 文档明确阶段 7 不承诺完整保真。
- 前端只把成功导出的图片应用到配置。
- 后续如需要保真，再单独规划 Photoshop 渲染或外部导出方案。

### 11.3 配置推导过度自信导致用户配置被错误覆盖

风险：

- bbox 关系不明确时，错误推导会覆盖用户已有配置。

应对：

- 推导逻辑只在依据明确时写入 patch。
- 不确定字段保留当前上下文。
- 单元测试覆盖缺失图层、异常 bbox 和多图层场景。

### 11.4 base64 图片导致配置文件体积变大

风险：

- 头图、尾图和模块标题饰图导出后嵌入配置，会增加 JSON 文件体积。

应对：

- MVP 使用 PNG 保持兼容和透明背景。
- 沿用现有配置文件图片大小校验。
- 后续如体积成为问题，再评估 WebP 或外部资源引用。

### 11.5 当前 PSB parser 文本信息不足

风险：

- 如果 `psb-forge` 不能稳定解析字体、字号和文本颜色，则相关配置无法提取。

应对：

- 将文本信息解析作为阶段 7 parser 扩展子任务。
- 无法解析时保留当前字体、字号和标题颜色。

## 12. 建议实施顺序

1. 先完成前端类型、默认图层名称和匹配工具，锁定业务规则。
2. 并行调研并实现 `psb-forge` 普通图层图片导出。
3. 在普通图层成功后扩展 group 基础合成。
4. 接入 Tauri command，建立前后端图片导出链路。
5. 实现配置推导 service 和 store patch 应用。
6. 完成 PSB 模板配置弹窗。
7. 补充测试、构建验证和 README 更新。

## 13. 阶段完成标准

- 阶段 7 规划文档已生成并冻结。
- 需求、范围、接口、推导规则、任务拆解和风险均可追踪。
- 后续实现可以按 TASK-S7-001 到 TASK-S7-010 分步推进。
