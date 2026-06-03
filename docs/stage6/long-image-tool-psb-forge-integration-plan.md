# 长图处理工具阶段 6 PSB Forge 嵌入规划

生成日期：2026-06-02

关联文档：

- `docs/stage5/long-image-tool-tauri-desktop-plan.md`
- `psb-forge/README.MD`
- `psb-forge/docs/requirements.md`
- `psb-forge/docs/tauri-integration.md`
- `psb-forge/docs/parser-compatibility.md`

## 1. 阶段目标

阶段 6 的目标是把当前工作目录中的 `psb-forge` Rust PSB/PSD 解析工具嵌入现有 Tauri 桌面应用，使桌面端可以通过 Rust 后端解析本地 PSB/PSD 文件，并在前端获得结构化的文档信息、图层树和 warning/error 信息。

本阶段采用 MVP 优先策略：先完成解析能力接入、前端入口、结果展示和验证闭环；不在本阶段承诺像素解码、图层图片导出、PSB 渲染或用 PSB 直接生成长图素材图片。

## 2. 冻结需求

- 技术方案：`psb-forge` 作为 Rust path dependency 嵌入 `src-tauri`，不通过外部 exe 子进程调用。
- 调用方式：Tauri 后端暴露 `parse_psb` command，前端通过 `invoke("parse_psb")` 调用。
- 文件输入：PSB/PSD 大文件必须以本地文件路径传给 Rust 后端解析，不通过前端 `File.arrayBuffer()` 读取整文件。
- 前端入口：新增 PSB/PSD 文件选择入口，优先使用 Tauri 原生文件对话框获取本地路径。
- 输出范围：展示文档尺寸、格式、文件大小、图层数量、图层树、warning 和 fatal error。
- 内存目标：沿用 `psb-forge` 的流式读取目标，解析 3GB 级样例时不读取完整文件到内存。
- 现有功能保护：不破坏当前头尾模板导入、素材文件夹导入、素材压缩包导入、配置导入导出、Canvas 预览和导出。
- 非目标：本阶段不实现像素解码、图层图片导出、PSD/PSB 渲染、PSB 编辑、直接从 PSB 生成 `ImageItem`。

## 3. 范围与假设

### 3.1 本阶段范围

- 整理 `psb-forge` 在主仓库中的位置和依赖关系。
- 将 `psb-forge` 接入 `src-tauri/Cargo.toml`。
- 在 Tauri 后端注册 `parse_psb` 命令。
- 如有必要，接入 Tauri dialog 插件，用原生文件选择器选择 `.psb` / `.psd`。
- 在前端新增 PSB 解析类型定义和调用封装。
- 在 Pinia workspace store 中新增 PSB 解析状态、进度、错误和结果。
- 在 UI 中新增 PSB 文件导入入口和解析结果展示区域。
- 建立 Rust、前端和桌面构建验证清单。
- 更新阶段文档或 README 中的 PSB 能力边界说明。

### 3.2 暂不纳入范围

- 不将 PSB 图层直接转换为当前 `ModuleItem.images`。
- 不从 PSB 中导出图层 PNG/JPG。
- 不渲染 PSB 画面预览。
- 不解析完整 Photoshop 私有 descriptor。
- 不保证所有第三方工具导出的 PSD/PSB 均完整兼容。
- 不引入复杂项目文件持久化、最近打开文件或拖拽 PSB 文件打开。

### 3.3 默认假设

- `psb-forge` 当前第一版能力可满足阶段 6 MVP：文档元数据、图层树、颜色和圆角尽力解析。
- 当前 `psb-forge` 的 `src/tauri_commands.rs` 可作为 Tauri command wrapper 的基础。
- `psb-forge` 可继续保留 CLI 调试入口，便于解析问题复现。
- 主项目优先面向 Windows 桌面端验证。
- 如果 `psb-forge` 的 `edition = "2024"` 与 Tauri crate 或本机 Rust 工具链存在兼容问题，阶段 6 中需要统一处理 Rust edition 或工具链要求。

## 4. 总体设计

阶段 6 采用“Rust 解析核心独立，Tauri 后端薄包装，前端只消费结构化结果”的结构。

```mermaid
flowchart TD
    User[用户选择 PSB/PSD 文件] --> Dialog[Tauri 原生文件对话框]
    Dialog --> Path[本地文件路径]
    Path --> Invoke[前端 invoke parse_psb]
    Invoke --> TauriCommand[Tauri parse_psb command]
    TauriCommand --> ForgeAdapter[psb_forge::tauri_commands]
    ForgeAdapter --> Parser[psb_forge parser]
    Parser --> Result[ParseResult / ParseErrorDto]
    Result --> Store[Pinia PSB 状态]
    Store --> Ui[文档信息与图层树展示]
```

关键原则：

- `psb-forge` 不依赖 Tauri，保持可独立测试和 CLI 调试。
- Tauri command 只做参数接收、调用 adapter、返回序列化结果。
- 前端不处理大文件二进制，只处理路径和 JSON 结果。
- PSB 解析状态与当前素材图片导入状态解耦，避免把“图层元数据”误当成“图片素材”。
- 解析 warning 是可展示信息，不等同于导入失败；fatal error 才进入错误态。

## 5. 接入方案

### 5.1 Rust 依赖接入

建议短期保持当前目录结构：

```text
long-image-tool/
  psb-forge/
  src-tauri/
```

在 `src-tauri/Cargo.toml` 中新增：

```toml
psb-forge = { path = "../psb-forge" }
```

后续如果希望工程结构更集中，可在阶段 6 完成后再迁移为：

```text
src-tauri/
  crates/
    psb-forge/
```

迁移前应清理或忽略：

- `psb-forge/.git`
- `psb-forge/target`
- 大体积样例素材目录，除非明确作为测试夹具管理

### 5.2 Tauri command 包装

后端建议新增或调整为：

```rust
use psb_forge::parser::{ParseErrorDto, ParseResult};

async fn parse_psb_impl(input: String) -> Result<ParseResult, ParseErrorDto> {
    tauri::async_runtime::spawn_blocking(move || {
        psb_forge::tauri_commands::parse_psb_blocking(input)
    })
    .await
    .map_err(|error| ParseErrorDto {
        code: "PSB_PARSE_TASK_FAILED".to_string(),
        section: "Runtime".to_string(),
        offset: 0,
        message: format!("PSB parse task failed: {error}"),
    })?
}

#[tauri::command]
async fn parse_psb(input: String) -> Result<ParseResult, ParseErrorDto> {
    parse_psb_impl(input).await
}
```

说明：

- `psb-forge::tauri_commands::parse_psb_blocking` 负责同步调用解析核心并保留 `ParseResult` / `ParseErrorDto` 模型。
- `src-tauri` 使用 `tauri::async_runtime::spawn_blocking` 包装阻塞解析，避免 3GB 级文件解析长时间占用 Tauri async runtime worker。
- `psb-forge::tauri_commands::parse_psb(input).await` 可继续作为兼容 adapter 保留，但真实桌面 command 推荐走 `parse_psb_blocking + spawn_blocking`。

并注册：

```rust
tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![parse_psb])
```

### 5.3 前端文件选择

不建议使用普通浏览器 `<input type="file">` 作为 PSB 解析入口，因为浏览器 `File` 不稳定暴露本地绝对路径，且大文件不能读入前端内存。

建议接入 Tauri dialog 插件：

```ts
const path = await open({
  multiple: false,
  filters: [{ name: 'Photoshop Document', extensions: ['psb', 'psd'] }],
})
```

然后：

```ts
const result = await invoke<ParseResult>('parse_psb', { input: path })
```

### 5.4 前端状态模型

建议在 workspace store 中新增独立 PSB 状态，不混入当前 `modules`：

```ts
interface PsbImportState {
  sourcePath: string
  result: PsbParseResult | null
  warnings: PsbParseErrorDto[]
  error: PsbParseErrorDto | null
  parsedAt: string | null
  isParsing: boolean
}
```

图层树类型与 `psb-forge` 输出保持一致，前端只做展示和轻量统计。

### 5.5 UI 展示

建议新增“PSB 文件”导入卡片或独立 section，解析后展示：

- 文件名或路径摘要。
- 文件大小。
- 文档格式、宽度、高度、位深、颜色模式。
- 顶层图层数、总图层数、最大深度。
- warning 数量和详情。
- 可折叠图层树，展示名称、可见性、透明度、bbox、颜色标签。

UI 文案必须明确：当前 PSB 入口用于结构解析，不会直接生成长图图片素材。

## 6. 任务拆解

```mermaid
flowchart TD
    A[阶段 1 依赖与仓库整理] --> B[阶段 2 Tauri 后端命令接入]
    B --> C[阶段 3 前端调用与状态模型]
    C --> D[阶段 4 UI 展示与错误处理]
    D --> E[阶段 5 验证与文档]
    E --> F[阶段 6 后续能力评估]
```

### 阶段 1：依赖与仓库整理

#### TASK-S6-001：确认 `psb-forge` 嵌入策略

目标：

- 明确阶段 6 使用源码 path dependency，而不是外部 exe 调用。

任务内容：

- 检查 `psb-forge/Cargo.toml`、`src/lib.rs`、`src/tauri_commands.rs`。
- 确认 `psb-forge` 不依赖 Tauri。
- 确认 `serde` 输出模型可被 Tauri IPC 序列化。
- 记录 CLI 入口继续保留的调试价值。

验收标准：

- 嵌入策略在阶段 6 文档中明确。
- 不再把打包 exe 作为本阶段默认方案。

#### TASK-S6-002：清理仓库边界

目标：

- 避免嵌套 git、target 产物和大体积样例污染主仓库。

任务内容：

- 检查 `psb-forge/.git` 是否需要保留为独立仓库。
- 确认 `psb-forge/target` 不进入主仓库提交。
- 确认 `psb-forge/素材` 中的大文件是否只作为本地验证文件，不纳入普通提交。
- 更新 `.gitignore` 或阶段说明。

验收标准：

- 主仓库不会误提交 Rust 构建产物。
- 大体积 PSB 样例有明确管理策略。

#### TASK-S6-003：确认 Rust edition 和工具链兼容

目标：

- 避免 `edition = "2024"` 在桌面构建中成为隐性阻塞。

任务内容：

- 执行 `cargo test` 验证 `psb-forge` 当前工具链可用。
- 执行 `cargo check` 或 Tauri 后端构建验证 path dependency。
- 如工具链不支持 Rust 2024，评估降级到 edition 2021 或升级工具链。

验收标准：

- Rust 构建链路能稳定识别并构建 `psb-forge`。
- 若需要工具链升级，README 或阶段记录中写明要求。

#### 阶段 1 实施记录（2026-06-02）

实施结论：

- `psb-forge` 阶段 6 采用源码 path dependency 嵌入策略，不采用外部 exe 子进程作为默认方案。
- `psb-forge/src/tauri_commands.rs` 是薄 adapter，不依赖 `tauri` crate；后续 `src-tauri` 只需要用 `#[tauri::command]` 包装同签名函数。
- `ParseResult`、`ParseWarning`、`ParseErrorDto`、图层节点和统计模型均使用 `serde` 序列化，并配置 camelCase JSON 输出，可作为 Tauri IPC 返回值。
- `psb-forge` CLI 入口继续保留，用于本地样例解析、JSON 输出和兼容问题复现。
- `psb-forge/.git` 已删除，`psb-forge` 不再作为嵌套 Git 仓库或 submodule/gitlink 存在，符合阶段 6 源码 path dependency 策略。
- 根 `.gitignore` 已补充 `psb-forge/.git/`、`psb-forge/target/`、`psb-forge/素材/`，并保留 `psb-forge/.gitignore` 对 `/target` 和 `/素材/**` 的本地忽略规则，避免嵌套仓库、Rust 构建产物和大体积样例文件误入主仓库。
- 本地检查发现 `psb-forge/素材/周末展厅长图.psb` 约 3.1GB，按本阶段策略只作为本地验证资源，不纳入普通提交。
- 当前工具链 `rustc 1.95.0 (59807616e 2026-04-14)` 可识别并构建 `edition = "2024"` 的 `psb-forge`，本阶段无需降级到 Rust 2021。

验证结果：

- 在 `psb-forge` 执行 `cargo test` 通过：library 测试 41 个通过，CLI 测试 2 个通过，doc tests 0 个。
- 在 `src-tauri` 执行 `cargo check` 通过，当前桌面后端基础构建链路可用。
- 阶段 2 接入 `psb-forge = { path = "../psb-forge" }` 后，需要再次执行 `src-tauri` 的 `cargo check` 验证 path dependency 链路。
- 执行 `git add --dry-run psb-forge` 不再出现 `adding embedded git repository` 警告；`psb-forge/target` 和 `psb-forge/素材/周末展厅长图.psb` 仍被忽略。

### 阶段 2：Tauri 后端命令接入

#### TASK-S6-004：接入 `psb-forge` path dependency

目标：

- 让 `src-tauri` 可以直接调用 `psb-forge`。

任务内容：

- 在 `src-tauri/Cargo.toml` 新增 `psb-forge = { path = "../psb-forge" }`。
- 确认依赖版本不与现有 `serde`、`serde_json` 冲突。
- 更新 `src-tauri/Cargo.lock`。

验收标准：

- `src-tauri` Rust 编译能解析 `psb_forge` crate。

#### TASK-S6-005：新增 Tauri `parse_psb` 命令

目标：

- 将 `psb-forge` 的 adapter 暴露给前端。

任务内容：

- 在 `src-tauri/src/lib.rs` 或独立 commands 模块中新增 `parse_psb` command。
- 通过 `tauri::async_runtime::spawn_blocking` 调用 `psb_forge::tauri_commands::parse_psb_blocking(input)`，避免大文件同步解析占用 async runtime worker。
- 使用 `tauri::generate_handler![parse_psb]` 注册命令。

验收标准：

- Tauri 后端包含可被前端调用的 `parse_psb`。
- fatal parse error 会作为 `ParseErrorDto` 返回给前端 reject。

#### TASK-S6-006：补充后端命令验证

目标：

- 确保命令包装不会破坏 parser 原有错误模型。

任务内容：

- 至少验证缺失文件路径会返回 `INPUT_FILE_MISSING`。
- 验证小型 fixture 或真实样例能返回 `ParseResult`。
- 保留 `psb-forge` 原有单元测试。

验收标准：

- `cargo test` 通过。
- `cargo check` 或 `npm run desktop:build` 的 Rust 编译阶段通过。

#### 阶段 2 实施记录（2026-06-02）

实施结论：

- `src-tauri/Cargo.toml` 已新增 `psb-forge = { path = "../psb-forge" }`，桌面后端通过源码 path dependency 调用解析器。
- `src-tauri/src/lib.rs` 已新增 `parse_psb` Tauri command，并注册到 `tauri::generate_handler![parse_psb]`。
- `psb-forge::tauri_commands` 已新增同步 `parse_psb_blocking` adapter，原 async `parse_psb` 继续保留兼容。
- command 包装通过 `tauri::async_runtime::spawn_blocking` 调用 `psb_forge::tauri_commands::parse_psb_blocking(input)`，避免 3GB 级文件解析长时间占用 Tauri async runtime worker。
- `src-tauri` 增加缺失文件路径验证，确认 `INPUT_FILE_MISSING`、`Input` section、`offset = 0` 和 JSON 序列化行为保持一致。
- `src-tauri` 增加小型 PSB fixture 成功路径验证，覆盖 `src-tauri -> psb_forge adapter -> ParseResult` 的后端命令包装边界，并断言 source、document、layers、warnings 和 errors。
- `src-tauri/Cargo.lock` 已更新，记录本地 `psb-forge v0.1.0` path dependency。

验证结果：

- 在 `src-tauri` 执行 `cargo check` 通过，Rust 编译阶段可解析 `psb_forge` crate。
- 在 `src-tauri` 执行 `cargo test` 通过：后端包装测试 2 个通过。
- 在 `psb-forge` 执行 `cargo test` 通过：library 测试 41 个通过，CLI 测试 2 个通过，doc tests 0 个。
- 阶段 3 可继续接入前端 `invoke("parse_psb")` 和原生文件选择入口。

### 阶段 3：前端调用与状态模型

#### TASK-S6-007：接入 Tauri dialog 文件选择

目标：

- 通过原生文件选择器获得本地 PSB/PSD 路径。

任务内容：

- 安装并配置 `@tauri-apps/plugin-dialog`。
- 在 Tauri capability 中声明 dialog 权限。
- 封装 `selectPsbFile()`，限制扩展名为 `.psb`、`.psd`。
- 处理用户取消选择的情况。

验收标准：

- 桌面端可以选择 PSB/PSD 文件并获得路径。
- 用户取消选择不会进入错误态。

#### TASK-S6-008：新增前端 PSB 类型定义

目标：

- 为 `ParseResult`、`LayerNode`、`ParseErrorDto` 建立 TypeScript 类型。

任务内容：

- 新增 `src/types/psb.ts` 或等价文件。
- 类型字段与 `psb-forge` 的 camelCase JSON 输出一致。
- 支持 `cornerRadius` 的 number 或 per-corner object 联合类型。

验收标准：

- 前端调用 `invoke<ParseResult>()` 时具备类型保护。
- 类型不与现有 workspace 类型混淆。

#### TASK-S6-009：新增 PSB 调用 service

目标：

- 将 Tauri invoke 和错误归一化封装在 UI 之外。

任务内容：

- 新增 `src/utils/psbImport.ts` 或 `src/services/psbImport.ts`。
- 封装 `parsePsb(path: string): Promise<PsbParseResult>`。
- 将 `ParseErrorDto` 转换为用户可读错误消息。
- 保留原始 error dto，便于 UI 展示 code、section、offset。

验收标准：

- UI 不直接拼接 Tauri invoke 细节。
- 错误信息包含 code、section、offset 和 message。

#### TASK-S6-010：扩展 workspace store

目标：

- 管理 PSB 解析过程和结果。

任务内容：

- 新增 `psbImport` 状态。
- 新增 `importPsbFile()` 或 `parseSelectedPsb()` action。
- 管理 parsing、ready、error 状态。
- 不影响当前素材导入的 `modules`、`assetStats`、`renderRevision`。

验收标准：

- PSB 解析状态可独立更新。
- 解析 PSB 不会触发长图 Canvas 重绘，除非后续明确加入业务映射。

#### 阶段 3 实施记录（2026-06-02）

实施结论：

- 已安装前端依赖 `@tauri-apps/api` 和 `@tauri-apps/plugin-dialog`，并在 `src-tauri` 接入 `tauri-plugin-dialog = "2"`。
- `src-tauri/src/lib.rs` 已注册 `tauri_plugin_dialog::init()`，`src-tauri/capabilities/default.json` 已声明主窗口 `core:default` 和最小化的 `dialog:allow-open` 权限。
- 已新增 `src/types/psb.ts`，为 `PsbParseResult`、`PsbLayerNode`、`PsbParseWarning`、`PsbParseErrorDto`、`PsbImportState` 等模型建立 TypeScript 类型。
- 已新增 `src/utils/psbImport.ts`，封装 `selectPsbFile()`、`parsePsb(path)`、桌面运行时检测和结构化错误归一化。文件选择限制为 `.psb` / `.psd`，用户取消选择返回 `null`，不会进入错误态。
- `src/stores/workspace.ts` 已新增独立 `psbImport` 状态和 `importPsbFile()` / `parseSelectedPsb(path)` action，管理 `idle`、`parsing`、`ready`、`error` 状态。
- PSB 解析结果只写入 `psbImport`，不会混入当前 `modules`、`assetStats`，也不会触发 `renderRevision` 或 Canvas 重绘。
- `psb-forge` 的 `CornerRadius::PerCorner` 序列化已调整为 camelCase 字段，前端 `cornerRadius` 类型与 Tauri IPC 输出保持一致。

验证结果：

- 执行 `npm run test` 通过：9 个测试文件、29 个测试通过，新增覆盖 dialog 取消、Tauri invoke 错误归一化、store PSB 状态更新、不触发 Canvas 重绘，以及阶段 4 PSB UI 冒烟展示。
- 执行 `npm run build` 通过；构建过程中仅出现 Vite/Rolldown 对依赖 pure annotation 和 chunk size 的警告。
- 在 `src-tauri` 执行 `cargo check` 通过，dialog 插件和 capability 配置可编译。
- 在 `src-tauri` 执行 `cargo test` 通过：后端包装测试 2 个通过。
- 在 `psb-forge` 执行 `cargo test` 通过：library 测试 41 个通过，CLI 测试 2 个通过，doc tests 0 个。

### 阶段 4：UI 展示与错误处理

#### TASK-S6-011：新增 PSB 导入入口

目标：

- 让用户可以在界面中选择并解析 PSB/PSD。

任务内容：

- 在导入区新增“PSB 文件”入口，或新增独立“PSB 解析”section。
- 使用图标和文案区分“PSB 结构解析”和“素材图片导入”。
- 展示当前已解析文件摘要。

验收标准：

- 用户能明确 PSB 入口用途。
- 现有头部模板、尾部模板、素材文件夹、素材压缩包、历史配置入口不受影响。

#### TASK-S6-012：展示文档信息和解析统计

目标：

- 快速反馈 PSB 是否被正确识别。

任务内容：

- 展示格式、宽高、位深、颜色模式、文件大小。
- 统计顶层图层数、总图层数、最大层级。
- 展示 warning 数量和 error 状态。

验收标准：

- 真实样例解析后能看到文档尺寸和图层统计。
- warning 不阻塞正常展示。

#### TASK-S6-013：展示图层树

目标：

- 让用户查看 PSB 图层结构。

任务内容：

- 使用 Element Plus tree 或自定义轻量树组件展示图层。
- 节点展示图层名、可见性、透明度、bbox。
- 可选展示颜色标签、填充色、描边色、文本色、圆角信息。
- 大图层数时避免一次性展开所有节点造成 UI 卡顿。

验收标准：

- 图层父子层级与 `ParseResult.layers.children` 一致。
- 201 级别图层数量的样例展示不卡顿。

#### TASK-S6-014：错误与 warning 体验

目标：

- 让解析失败和兼容 warning 可定位、可复现。

任务内容：

- fatal error 展示 code、section、offset、message。
- warning 以列表或折叠面板展示。
- 对非 PSB/PSD、缺失文件、损坏文件给出明确提示。

验收标准：

- 错误提示不只显示 `[object Object]`。
- 用户可以把错误信息反馈给开发者用于复现。

#### 阶段 4 实施记录（2026-06-02）

实施结论：

- `src/App.vue` 已新增独立“PSB 解析”section，入口使用 Tauri dialog 选择 `.psb` / `.psd` 文件，并明确当前只做结构解析，不生成长图素材图片。
- Web/单文件模式下 PSB 入口禁用并提示桌面端可用，避免普通浏览器文件输入读取大文件或误导用户。
- 解析成功后展示文件名、格式、宽高、位深、颜色模式、文件大小、顶层图层数、总图层数和最大层级。
- warning 以非阻塞方式展示数量，并通过折叠面板列出 `code / section / offset / message`。
- fatal error 展示结构化 `code / section / offset / message`，不会显示 `[object Object]`。
- 图层树使用 Element Plus tree 默认折叠展示，节点包含图层名、可见性、透明度、bbox、颜色信息和圆角信息，避免大图层数样例首次渲染时全部展开。
- `src/style.css` 已补充 PSB 导入卡、摘要统计、warning 列表和图层树样式，与现有左侧配置面板保持一致。
- `src-tauri/capabilities/default.json` 已将 dialog 权限从 `dialog:default` 收窄为 `dialog:allow-open`，阶段 6 当前只允许原生打开文件对话框。
- `test/components/AppPsbSection.test.ts` 已新增 App 级组件冒烟测试，覆盖 ready、error、warning 和图层树默认折叠后展开展示。

验证结果：

- 执行 `npm run test` 通过：9 个测试文件、29 个测试通过。
- 执行 `npm run build` 通过；构建过程中仅出现 Vite/Rolldown 对依赖 pure annotation 和 chunk size 的警告。
- 执行 `npm run build:single` 通过；单文件产物可正常生成，仍仅出现同类依赖 pure annotation 警告。
- 执行 `npm run desktop:build` 通过，产物包括 `src-tauri/target/release/long-image-tool.exe`、MSI 和 NSIS 安装包。
- PSB UI 接入口只消费阶段 3 的 `psbImport` 状态，没有写入 `modules`、`assetStats` 或触发 Canvas 重绘。

### 阶段 5：验证与文档

#### TASK-S6-015：Rust 解析器验证

目标：

- 确认 `psb-forge` 独立能力仍稳定。

任务内容：

- 执行 `cargo test`。
- 使用 CLI 解析本地样例并输出 JSON。
- 如可行，记录大文件解析耗时、峰值工作集、warning 数量。

验收标准：

- `psb-forge` 单元测试通过。
- 样例解析输出合法 JSON。

#### TASK-S6-016：Tauri 桌面链路验证

目标：

- 确认前端到后端的端到端调用可用。

任务内容：

- 执行 `npm run desktop:dev`，通过 UI 选择样例 PSB。
- 验证 `invoke("parse_psb")` 成功返回。
- 验证缺失或非法文件错误展示。
- 执行 `npm run desktop:build`。

验收标准：

- 桌面开发模式下可完成 PSB 选择、解析和展示。
- 桌面构建通过，或记录明确环境阻塞原因。

#### TASK-S6-017：现有功能回归

目标：

- 确认新增 PSB 能力不破坏长图工具主流程。

任务内容：

- 执行 `npm run test`。
- 执行 `npm run build`。
- 执行 `npm run build:single`。
- 人工验证头尾模板导入、素材导入、Canvas 预览、导出、配置导入导出。

验收标准：

- Web 构建、单文件构建、桌面构建能力未被破坏。
- 解析 PSB 后，当前长图预览和导出流程仍可正常使用。

#### TASK-S6-018：文档更新

目标：

- 让后续开发者清楚 PSB 功能边界和运行方式。

任务内容：

- 在 README 或阶段文档中补充 PSB 解析入口说明。
- 写明当前不支持像素导出、不直接生成素材图片。
- 记录验证命令和样例解析结果摘要。

验收标准：

- 文档不误导用户认为已经支持 PSB 渲染或图层导出。
- 验证结果可追踪。

#### 阶段 5 实施记录（2026-06-02）

实施结论：

- `psb-forge` 独立解析器测试通过，原有 parser、metrics、CLI 和 Tauri adapter 单元测试保持稳定。
- 已使用本地大文件样例 `psb-forge/素材/周末展厅长图.psb` 通过 CLI 输出解析 JSON 和 metrics JSON，输出文件位于 `psb-forge/target/stage6-phase5-sample.json` 和 `psb-forge/target/stage6-phase5-metrics.json`。
- 样例解析输出可被 `ConvertFrom-Json` 正常反序列化，确认是合法 JSON；解析结果 `errors = 0`。
- 样例文件大小 `3,117,166,531 bytes`，文档信息为 `PSB / 1701 x 21840 / depth 8 / RGB`。
- 图层统计为顶层图层 `10`、总图层 `201`、最大深度 `4`。
- 本次 metrics 记录解析耗时 `291 ms`，峰值工作集 `5,943,296 bytes`，低于 `512 MB` 内存目标；warning 数量 `1994`，按兼容性提示展示，不阻塞解析成功。
- Tauri 后端测试通过，覆盖缺失文件结构化错误和小型 PSB fixture 成功返回；前端 service、store 和 App 组件测试通过，覆盖 dialog 取消、invoke 错误归一化、PSB 状态隔离、warning/error 展示和图层树展示。
- README 已补充 PSB/PSD 解析入口、桌面运行方式和能力边界：当前只做结构解析，不支持像素解码、PSD/PSB 渲染、图层图片导出或直接生成长图素材图片。
- 当前工具会话不适合执行 `npm run desktop:dev` 后人工点击文件对话框；阶段 5 已用自动化测试、CLI 大文件解析和 `npm run desktop:build` 覆盖调用边界与构建链路，发布前仍建议在真实桌面窗口中手动选择一次样例 PSB 做最终冒烟。

验证命令：

```bash
cd psb-forge
cargo test
cargo run -- parse --input "素材/周末展厅长图.psb" --output target/stage6-phase5-sample.json --metrics-output target/stage6-phase5-metrics.json

cd ../src-tauri
cargo test

cd ..
npm run test
npm run build
npm run build:single
npm run desktop:build
```

验证结果：

- `psb-forge` 执行 `cargo test` 通过：library 测试 41 个通过，CLI 测试 2 个通过，doc tests 0 个。
- `src-tauri` 执行 `cargo test` 通过：后端包装测试 2 个通过。
- 执行 `npm run test` 通过：9 个测试文件、29 个测试通过。
- 执行 `npm run build` 通过；仅出现 `@vueuse/core` pure annotation 和 chunk size 警告。
- 执行 `npm run build:single` 通过；仅出现同类 pure annotation 警告。
- 执行 `npm run desktop:build` 通过，产物包括 `src-tauri/target/release/long-image-tool.exe`、`Long Image Tool_0.0.0_x64_en-US.msi` 和 `Long Image Tool_0.0.0_x64-setup.exe`。
- 阶段 5 验证未发现 PSB 能力破坏当前 Web 构建、单文件构建、桌面构建或自动化覆盖的素材导入、配置、Canvas 预览与导出流程。

### 阶段 6：后续能力评估

#### TASK-S6-019：评估 PSB 图层到模块的业务映射

目标：

- 判断是否需要把 PSB 图层树用于长图模块配置。

候选方向：

- 用顶层 group 自动生成模块名称。
- 用图层颜色或形状圆角辅助生成模块样式。
- 用图层 bbox 辅助识别模块尺寸。
- 只作为结构预检信息，不进入长图生成。

验收标准：

- 后续阶段是否要做业务映射有明确结论。

#### TASK-S6-020：评估图层图片导出能力

目标：

- 判断是否需要扩展 `psb-forge` 支持像素解码或外部导出策略。

任务内容：

- 调研 PSB 图层像素解码复杂度和依赖风险。
- 评估是否使用现有 Rust crate、Photoshop 脚本、外部工具或保持不支持。
- 评估对内存、性能、许可和构建体积的影响。

验收标准：

- 若进入下一阶段，必须单独生成“PSB 图层导出规划”，不能混入阶段 6 MVP。

## 7. 建议执行顺序

1. 先执行 TASK-S6-001 到 TASK-S6-003，确认依赖、仓库和工具链边界。
2. 执行 TASK-S6-004 到 TASK-S6-006，完成 Tauri 后端命令接入。
3. 执行 TASK-S6-007 到 TASK-S6-010，完成前端文件选择、类型、service 和 store 状态。
4. 执行 TASK-S6-011 到 TASK-S6-014，完成导入入口、文档信息、图层树和错误展示。
5. 执行 TASK-S6-015 到 TASK-S6-018，完成 Rust、Tauri、前端和文档验收。
6. 最后执行 TASK-S6-019 到 TASK-S6-020，只做后续能力评估，不扩大本阶段实现范围。

## 8. 验收标准

- `psb-forge` 可作为 `src-tauri` path dependency 编译。
- Tauri 后端注册 `parse_psb` command。
- 桌面端可以选择 `.psb` / `.psd` 文件并调用 Rust 解析。
- 成功解析时，前端展示文档信息、图层统计、图层树和 warning。
- 失败解析时，前端展示结构化错误 code、section、offset、message。
- 解析过程不通过前端读取完整大文件。
- 解析 PSB 不会破坏当前素材导入、预览、导出和配置流程。
- `cargo test`、`npm run test`、`npm run build` 通过。
- `npm run desktop:build` 通过，或记录明确的环境阻塞原因。
- 文档明确当前能力边界：只做 PSB/PSD 结构解析，不做像素导出和渲染。

## 9. 风险与应对

### 9.1 前端普通文件输入无法提供稳定本地路径

风险：

- 浏览器 `<input type="file">` 只能提供 `File`，不适合传递 3GB 级 PSB 给 Rust 流式解析。

应对：

- PSB 入口使用 Tauri dialog 插件选择文件路径。
- PSB 解析能力仅在桌面模式开放，Web/单文件模式隐藏或禁用该入口。

### 9.2 Rust edition 或依赖版本不兼容

风险：

- `psb-forge` 使用 Rust 2024 edition，可能与本机 Rust 工具链或 Tauri 构建环境不匹配。

应对：

- 阶段开始先执行工具链验证。
- 若不兼容，优先评估升级 Rust；如果项目发布环境要求稳定，可将 `psb-forge` 调整为 edition 2021。

### 9.3 嵌套仓库和大文件污染主仓库

风险：

- `psb-forge/.git`、`target`、样例 PSB 大文件可能造成提交混乱或仓库膨胀。

应对：

- 阶段 6 第一批任务先治理仓库边界。
- 大文件样例只作为本地验证资源或用 Git LFS/外部制品管理。

### 9.4 用户误以为 PSB 可以直接生成长图素材

风险：

- 当前解析器不导出图层图片，如果 UI 文案不清楚，用户会期待直接生成长图。

应对：

- UI 和文档明确“结构解析”能力边界。
- 图层到素材生成能力作为后续阶段单独评估。

### 9.5 大图层树展示导致 UI 卡顿

风险：

- 大文件可能有数百到上千图层，一次性展开树节点会影响交互。

应对：

- 默认折叠图层树。
- 只展示必要字段。
- 后续如图层量级增大，再引入虚拟列表或分页展示。

## 10. 阶段完成标准

- 阶段 6 计划文档已生成并可指导实施。
- 后端、前端、UI、验证和文档任务均有可执行拆解。
- PSB 能力边界明确，不与当前图片素材导入流程混淆。
- 后续是否扩展图层图片导出有独立评估任务，不阻塞本阶段 MVP。
