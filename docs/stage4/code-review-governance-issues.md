# 长图处理工具项目治理审查问题文档

审查日期：2026-05-26  
审查范围：`src/`、`docs/`、`package.json`、`vite.config.ts`、`scripts/`、`public/`  
审查视角：需求/设计一致性、前端架构、模块边界、可维护性、测试验证、安全与非功能质量

## 1. 总体工程质量评估

- 架构质量：可接受
- 可维护性：可接受，局部偏弱
- 可扩展性：可接受，导入与主页面区域存在扩展压力
- 技术债务风险：中
- 模块边界健康度：局部模糊
- 团队协作友好度：中

简要结论：

当前项目已经形成了较清晰的工具型前端结构：`types` 定义配置与布局模型，`utils` 承载导入、布局、渲染、导出和配置文件逻辑，`stores/workspace.ts` 负责工作区状态，`App.vue` 承载主页面交互。核心功能可构建，配置模型、Canvas 渲染和导出链路有基本分层。

主要风险不在语法层面，而在核心纯逻辑缺少自动化回归、主组件和 store 职责过重，以及后续归档解析能力已经预埋但尚未进入完整验证闭环。当前按产品决策通过 `.env` 保留 ZIP-only 入口，非 ZIP 拦截不作为缺陷；若后续开放 tar/rar/7z、更多模板能力或复杂配置，建议先治理测试与模块边界。

## 2. 风险概览

- 合并/发布建议：可带债发布
- 准入条件状态：部分满足
- 准出条件状态：部分满足
- 修复同步状态（2026-05-28）：已补齐 Vitest 基线、配置导入可解码图片校验、libarchive public 静态副本清理和构建体积基线；阶段 4 仍未全部关闭，非 ZIP 真实验证、页面人工回归和 App/store 拆分继续作为技术债管理。
- 已运行验证命令：
  - `npm run build`：通过；存在第三方 `INVALID_ANNOTATION` 警告和 chunk 体积提示。
  - `npm run build:single`：沙箱内首次因 Windows `spawn EPERM` 失败；授权后通过，输出 `dist-single/index.html` 约 3.04 MB，gzip 约 1.09 MB。
- 未运行或无法验证的风险：
  - 未发现自动化测试脚本，未运行单元测试、组件测试、E2E 或视觉回归。
  - 未执行浏览器人工验证，无法确认侧边栏高度、导出闪烁、预览/导出一致性、配置文件往返等页面行为。
  - 当前公开入口保留 ZIP-only，未使用真实 `.tar`、`.tar.gz`、`.tgz`、`.rar`、`.7z` 夹具验证后续预埋解析能力。

| 风险等级 | 数量 | 是否影响发布 | 说明 |
| --- | ---: | --- | --- |
| 致命 | 0 | 否 | 未发现会直接导致构建失败或核心链路完全不可用的问题 |
| 高风险 | 1 | 是 | 核心链路缺少自动化回归 |
| 中风险 | 5 | 视发布范围而定 | 非 ZIP 解析能力预埋并由环境变量控制、主组件/store 过重、渲染监听成本、归档资源策略重复、配置导入缺少边界防护 |
| 建议优化 | 2 | 否 | README 命令和文档路径存在误导，构建警告与包体需跟踪 |

## 3. 核心发现

### 3.1 [中风险] 非 ZIP 解析能力已预埋并改为环境变量控制，仍需后续验证闭环

- 问题位置：
  - `.env:1`
  - `src/App.vue:74`
  - `src/App.vue:76`
  - `src/stores/workspace.ts:285`
  - `src/utils/fileImport.ts:36`
  - `src/utils/fileImport.ts:156`
  - `src/utils/fileImport.ts:188`
- 问题原因：`fileImport.ts` 已声明 `.7z`、`.rar`、`.tar`、`.tgz`、`.tar.gz` 支持，并提供 `parseArchiveToNormalizedAssets` 统一入口；当前已通过 `.env` 的 `VITE_SUPPORTED_ARCHIVE_FORMATS=zip` 控制公开入口，UI `accept/文案` 和 store 校验都从同一配置读取。
- 为什么这是问题：非 ZIP 拦截本身不是缺陷，而是当前发布范围控制。剩余风险在于底层 libarchive/WASM 代码已经进入主包和构建产物，后续开放非 ZIP 时仍需要真实格式夹具、浏览器兼容和单文件版本验证。
- 长期影响：环境变量已经避免了后续开放时直接改业务代码；但如果缺少验证闭环，改配置开放格式后仍可能出现运行时兼容或包体治理问题。
- 推荐方案：
  - 当前阶段继续保留 `.env` 中的 `VITE_SUPPORTED_ARCHIVE_FORMATS=zip`。
  - 决定预埋策略：若保留 libarchive 预研代码，建议动态加载并建立后续开放任务；若短期不开放，考虑移出主包以降低体积。
  - 后续开放时只修改 `VITE_SUPPORTED_ARCHIVE_FORMATS`，并补充真实归档夹具验证。
- 是否建议立即修改：否。当前入口拦截符合产品决策，且已经改为配置控制；建议补充后续验证任务。
- 是否阻塞合并：否。
- 验证证据：构建通过；ZIP-only 入口拦截符合当前用户确认。
- 未验证风险：rar/7z 浏览器端兼容性、WASM Worker 在单文件版本中的真实运行行为。

### 3.2 [高风险] 核心布局、导入、配置兼容和导出链路没有自动化测试保护

- 问题位置：
  - `package.json:6`
  - `src/utils/layout.ts`
  - `src/utils/fileImport.ts`
  - `src/utils/configFile.ts`
  - `src/utils/canvasExport.ts`
  - `docs/stage2/long-image-tool-test-issues.md`
  - `docs/stage3/long-image-tool-next-stage-plan.md`
- 问题原因：`package.json` 只有 `dev`、`build`、`build:single`、`preview` 脚本；仓库内未发现 Vitest、Playwright、Cypress、测试目录或测试脚本。阶段文档中大量状态仍是“代码修复完成，待人工页面验证”。
- 为什么这是问题：项目最核心的价值在“配置改变后预览和导出一致、旧配置兼容、模块识别准确、长图尺寸安全”。这些逻辑多数是纯函数或可构造输入验证，但当前只能靠构建和人工检查，无法防止后续小改动破坏布局、配置迁移或导出边界。
- 长期影响：每次新增配置项、压缩包格式或渲染规则，都需要大量人工回归；多人协作时很容易出现“构建通过但行为回退”的问题。
- 推荐方案：
  - 引入 Vitest，优先覆盖 `layout.ts`、`naming.ts`、`configFile.ts` 的纯逻辑。
  - 当前阶段先为 ZIP 准备最小 fixture；后续开放非 ZIP 时，再补 tar/tgz/rar/7z fixture，覆盖根目录推断、空模块、隐藏文件、非图片过滤和错误提示。
  - 引入 Playwright 或等价浏览器测试，覆盖导入、应用配置、导出按钮、侧边栏滚动和 Element Plus 中文文案。
  - 将“待人工验证”的项目转成可重复的验收清单，保留人工视觉项但减少纯逻辑人工验证。
- 是否建议立即修改：是。至少应在继续开放非 ZIP 归档前补齐核心单元测试。
- 是否阻塞合并：不单独阻塞当前 ZIP 功能发布，但会阻塞“非 ZIP 归档/配置兼容已完成”的结论。
- 验证证据：`npm run build` 和 `npm run build:single` 通过；未发现测试脚本。
- 未验证风险：预览/导出一致性、旧配置往返、归档兼容、UI 回归。

### 3.3 [中风险] `App.vue` 与 `workspace.ts` 职责过重，后续扩展会加剧冲突和理解成本

- 问题位置：
  - `src/App.vue:45`
  - `src/App.vue:158`
  - `src/App.vue:241`
  - `src/App.vue:334`
  - `src/stores/workspace.ts:212`
  - `src/stores/workspace.ts:329`
  - `src/stores/workspace.ts:655`
- 问题原因：`App.vue` 约 729 行，同时包含导入卡片定义、渲染监听、行级裁剪规则、导出流程、配置表单和完整页面模板；`workspace.ts` 约 824 行，同时处理模板图、素材导入、归档解析入口、配置文件导入导出、对象 URL 生命周期、默认值兼容和模块操作。
- 为什么这是问题：当前项目规模还能承受，但阶段 3 后续仍可能增加非 ZIP 归档、更多验证和文档同步。如果继续把能力堆进同一组件/store，模块边界会越来越模糊，协作冲突和回归成本会升高。
- 长期影响：新成员需要一次性理解过多上下文；新增配置项会同时触碰类型、store、App 模板、布局、渲染、导出和配置兼容，缺少更小的变更单元。
- 推荐方案：
  - 将 `App.vue` 拆为 `ImportPanel`、`ModuleListEditor`、`PageSettingsForm`、`ModuleSettingsForm`、`ImageSettingsForm`、`ExportPanel`、`PreviewWorkspace`。
  - 将渲染和导出流程抽成 `useCanvasPreview`、`useLongImageExport`。
  - 将 store 中的配置规范化、对象 URL 释放、归档导入分别拆成独立 service/composable，并保留 Pinia 只管理状态与用例编排。
- 是否建议立即修改：视发布计划而定。若只修小问题可延后；若后续开放 NEXT-004，建议先拆导入链路。
- 是否阻塞合并：否。
- 验证证据：源码行数和职责分布。
- 未验证风险：拆分前缺少测试，重构风险较高。

### 3.4 [中风险] 渲染触发依赖完整 `JSON.stringify`，大素材量下可能造成不必要的序列化和渲染压力

- 问题位置：
  - `src/App.vue:104`
  - `src/App.vue:105`
  - `src/App.vue:123`
  - `src/App.vue:126`
  - `src/stores/workspace.ts:205`
  - `src/stores/workspace.ts:207`
- 问题原因：预览渲染签名通过 `JSON.stringify({ layout, settings })` 计算；未应用配置提示也通过 `JSON.stringify(settings) !== JSON.stringify(appliedSettings)` 判断。`layout` 中包含模块、图片布局、对象 URL、源文件关联信息等派生数据，素材量上来后每次响应式计算都可能序列化大量对象。
- 为什么这是问题：Canvas 渲染本身已经是重操作，序列化完整布局会放大 UI 卡顿风险，也让“哪些变更会触发渲染”不够明确。
- 长期影响：图片数量、模块数量和配置复杂度增加后，侧边栏输入、缩放、模块标题修改等交互可能出现迟滞；排查重复渲染会比较困难。
- 推荐方案：
  - 在 store 中维护显式 `appliedRevision` / `renderRevision`，只有应用配置、素材导入、模板变化时递增。
  - 渲染 watch 监听 revision 与必要尺寸，而不是完整布局 JSON。
  - `hasPendingSettings` 改为基于配置版本或精准字段比较，避免深序列化完整对象。
- 是否建议立即修改：建议在导入大量图片前优化。
- 是否阻塞合并：否。
- 验证证据：当前实现依赖深序列化；未做性能压测。
- 未验证风险：大图、多模块、低配设备上的交互耗时。

### 3.5 [中风险] libarchive 资源存在重复交付策略，增加包体和维护歧义

2026-05-28 修复状态：已选择 Vite 资源管理路径，删除 `public/libarchive.js/dist` 静态副本和 `scripts/copy-libarchive-assets.mjs`，并将 libarchive 主库、WASM URL、Worker raw source 改为非 ZIP 解析路径动态加载。`npm run build` 通过，构建产物中不再出现 `dist/libarchive.js/dist/libarchive.wasm`；仍会输出 Vite 管理的 `dist/assets/libarchive-*.wasm` 作为后续非 ZIP 能力资源。

- 问题位置：
  - `src/utils/fileImport.ts:2`
  - `src/utils/fileImport.ts:3`
  - `src/utils/fileImport.ts:4`
  - `scripts/copy-libarchive-assets.mjs:9`
  - `package.json:6`
  - `vite.config.ts:12`
  - `public/libarchive.js/dist/libarchive.wasm`
- 问题原因：源码已通过 Vite 从 `node_modules/libarchive.js/dist` 导入 WASM URL 和 worker raw 内容；同时 `public/libarchive.js/dist` 中又存在 libarchive 静态资源，`scripts/copy-libarchive-assets.mjs` 负责复制这些文件，但 `package.json` 脚本没有调用它。普通构建产物里同时出现 `dist/assets/libarchive-*.wasm` 与 `dist/libarchive.js/dist/libarchive.wasm`。
- 为什么这是问题：同一能力有两套资源分发路径，会造成包体膨胀和维护歧义。后续升级 libarchive 时，public 目录可能滞后；开发者也无法判断究竟哪套资源被运行时使用。
- 长期影响：发布包持续变大，单文件构建也会携带归档能力成本；若资源版本不一致，可能出现只在某个部署形态失败的问题。
- 推荐方案：
  - 选择一种策略：要么完全使用 Vite import 的资产引用并删除 public 复制脚本和静态副本；要么恢复 public 资源策略并在脚本中显式执行复制。
  - 对 rar/7z 支持采用动态加载，避免普通 ZIP 用户也承担 WASM 成本。
  - 将构建产物大小纳入发布检查，跟踪主 JS、WASM 和单文件 HTML 体积。
- 是否建议立即修改：建议尽快清理。
- 是否阻塞合并：否，但影响发布包质量。
- 验证证据：`npm run build` 输出主 JS 约 1.26 MB、WASM 约 1.00 MB；`dist/` 还包含 public 下复制的 libarchive 资源。
- 未验证风险：单文件模式下 libarchive Worker/WASM 的真实运行兼容性。

### 3.6 [中风险] 配置文件导入缺少结构、大小和图片 payload 边界校验

2026-05-28 修复状态：已补充配置文件大小、data URL、mime、base64、payload 容量、尺寸上限和可解码图片校验。配置导入和配置图片转换都会通过 `createImageBitmap` / `Image` 读取真实图片尺寸，`width` / `height` 仅作为元数据和上限校验输入，不再作为跳过解码的条件。对应伪图片夹具已纳入单元测试。

- 问题位置：
  - `src/utils/configFile.ts:18`
  - `src/utils/configFile.ts:38`
  - `src/utils/configFile.ts:40`
  - `src/utils/configFile.ts:46`
  - `src/utils/configFile.ts:94`
  - `src/utils/configFile.ts:101`
- 问题原因：配置文件通过 `file.text()` 后同步 `JSON.parse`，只校验 `version/headerImage/footerImage/settings` 是否存在；图片 payload 只要求 `dataUrl` 以 `data:` 开头，随后直接 `atob` 解码。缺少文件大小、字段类型、图片 mime、base64 长度和尺寸上限校验。
- 为什么这是问题：配置文件属于用户输入。错误、超大或恶意构造的 JSON/data URL 可能造成页面长时间阻塞、内存峰值过高或错误提示不清晰。
- 长期影响：配置复用能力越重要，越需要把配置文件当作公开契约治理；否则旧配置兼容和异常配置处理会长期不稳定。
- 推荐方案：
  - 定义 `WorkspaceConfigFile` 的运行时 schema 校验。
  - 限制配置 JSON 大小、单张内嵌图片 base64 大小、允许的 mime 类型和图片尺寸。
  - 对 JSON parse、data URL 解码、图片尺寸读取分别给出可行动错误提示。
  - 增加旧配置、缺字段、非法字段、超大 payload 的测试。
- 是否建议立即修改：建议在配置文件分享/复用前补齐。
- 是否阻塞合并：否。
- 验证证据：代码审查；未做异常配置压力测试。
- 未验证风险：极大配置文件导致浏览器卡死或内存不足。

### 3.7 [建议优化] README 启动命令不符合 npm 脚本调用方式，文档路径也有迁移痕迹

- 问题位置：
  - `README.md:96`
  - `README.md:99`
  - `README.md:102`
  - `README.md:105`
  - `docs/stage3/long-image-tool-next-stage-plan.md:9`
- 问题原因：README 中的 npm scripts 调用方式曾缺少 `run`，阶段 3 文档关联路径也曾指向迁移前的文档位置；实际文件已按阶段归档到 `docs/stage1`、`docs/stage2`、`docs/stage3` 和 `docs/stage4`。
- 为什么这是问题：文档是新人和交付方的入口；错误命令会导致启动失败，错误路径会降低需求追踪效率。
- 长期影响：协作中会反复产生低价值沟通成本。
- 推荐方案：同步 README 命令与当前脚本；修正阶段文档中的关联路径；把“当前仅支持 ZIP”与“libarchive 多格式计划”区分清楚。
- 是否建议立即修改：是，成本低。
- 是否阻塞合并：否。
- 验证证据：`package.json:6` 仅定义 npm scripts。
- 未验证风险：无。

### 3.8 [建议优化] 构建警告和包体增长需要进入发布质量跟踪

- 问题位置：
  - `package.json:8`
  - `package.json:9`
  - `package.json:16`
- 问题原因：构建通过但输出了 Rolldown `INVALID_ANNOTATION` 警告、chunk 大于 500 kB 的提示；普通构建主 JS 约 1.26 MB，libarchive WASM 约 1.00 MB，单文件 HTML 约 3.04 MB。
- 为什么这是问题：这些警告当前不阻塞功能，但它们是依赖升级、首屏加载和单文件交付体验的治理信号。
- 长期影响：随着 Element Plus、libarchive 和更多功能进入主包，首屏加载和离线分发体积会继续增大。
- 推荐方案：
  - 记录构建大小基线。
  - 对归档解析使用动态 import。
  - 评估 Element Plus 按需引入或构建拆包。
  - 跟踪 Vite/Rolldown 与第三方依赖的 pure annotation 警告是否已被上游修复。
- 是否建议立即修改：否，建议纳入技术债。
- 是否阻塞合并：否。
- 验证证据：`npm run build` 和 `npm run build:single` 输出。
- 未验证风险：真实弱网加载时间、单文件打开后的归档导入性能。

## 4. 需求与设计一致性审查

- 需求符合度：阶段 1/2 的多数配置与渲染修复已在代码中体现；阶段 3 的 Element Plus 中文化已实现；非 ZIP 归档当前按产品决策保留入口拦截，后续再开放。
- 设计符合度：整体仍沿用 Vue 3 + TypeScript + Pinia + Element Plus + Canvas 方案，符合文档约束。
- 任务规划完成度：阶段 3 中 NEXT-004 当前确定后续开放；已有底层接入需要作为预研/技术债管理；NEXT-001/NEXT-002/NEXT-003/NEXT-006 仍缺人工或自动化回归证据。
- 是否存在自行扩展需求：libarchive 与多格式解析能力已进入代码和包体，但产品入口按决策暂不开放，应在文档中标记为预埋能力。
- 是否存在遗漏核心需求：当前 ZIP-only 公开能力未遗漏；后续多格式压缩包导入验收标准仍未满足；测试验证要求未形成自动化资产。
- 是否存在架构绕过或临时实现长期化：归档资源 public 复制脚本与 Vite import 双轨并存，有长期化风险。

## 5. 架构层面建议

- 架构演进建议：保持当前 `types` + `utils` + `store` + `view` 的基本分层，但把归档导入、配置导入、Canvas 预览/导出从主页面和 store 中拆成更小的 use case 服务。
- 模块拆分/合并建议：优先拆 `App.vue` 页面区块和 `workspace.ts` 中的导入/配置规范化逻辑；不要急于引入复杂架构，只拆高变更、高冲突区域。
- 分层边界调整建议：`utils` 保持纯逻辑和浏览器 API 封装；Pinia 只做状态与用例编排；组件只负责交互展示。
- 数据/API/服务边界建议：把 `WorkspaceConfigFile` 当作公开契约，补充运行时 schema 与版本迁移策略。
- 测试与验证建议：先覆盖布局计算、配置迁移、归档路径识别、导出风险评估，再做浏览器 E2E。

## 6. 安全审查

- 鉴权/认证：纯前端离线工具，不涉及登录。
- 授权/越权：不涉及多用户数据权限。
- 输入校验与注入：主要风险来自用户选择的配置 JSON、图片文件和压缩包；当前图片和压缩包有基础格式判断，配置文件缺少结构和大小边界。
- XSS/CSRF/Web 安全：未发现直接把用户 HTML 注入 DOM 的路径。
- 敏感信息与日志脱敏：不涉及服务端日志；导出的配置会内嵌头尾图和装饰图，需要在产品说明中提示用户不要分享含敏感素材的配置文件。
- 依赖与供应链：libarchive.js/WASM 进入构建产物，建议跟踪依赖版本、许可证和体积。
- 文件上传/反序列化/回调安全：压缩包和 JSON 解析需要更强的异常与容量防护。

## 7. 测试与验证审查

- 单元测试：缺失。
- 集成测试：缺失。
- 契约/API/消息测试：配置文件 schema 和旧版本迁移缺失测试。
- 端到端/流程测试：缺失。
- 回归测试：阶段文档中大量人工回归项未完成或未记录。
- 数据迁移/事务/并发/异步验证：不涉及后端事务；涉及异步渲染和导入取消，缺少浏览器验证。
- 已运行验证命令：
  - `npm run build`：通过，有警告。
  - `npm run build:single`：授权后通过，有警告。
- 未验证风险：后续非 ZIP 归档、页面视觉、导出闪烁、配置往返、低配设备性能。

## 8. 非功能质量审查

- 性能影响：Canvas 分批绘制是正向设计；但 `JSON.stringify` 深序列化、libarchive 主包/WASM 成本和同步配置解析存在性能风险。
- 稳定性与容错：导出风险评估有像素上限；压缩包和配置异常提示仍需测试覆盖。
- 超时/重试/幂等/限流/熔断：前端本地工具不涉及远程重试；大压缩包解析缺少超时/取消/进度治理。
- 可观测性：页面进度消息较完整，但没有可复现的测试日志或错误分类。
- 容量与批处理：导出像素限制已考虑；配置导入和归档解析缺少文件大小上限。
- 兼容性：单文件构建通过，但 libarchive Worker/WASM 在单文件和本地 file 打开场景下仍需真实验证。
- 灰度与回滚：不涉及服务端发布；建议将 ZIP-only 与多格式版本在文档中明确区分，便于回滚。

## 9. 工程治理建议

- 目录与模块规范：保留现有目录，但新增组件和 composable 子目录承接 App 拆分。
- API 与 DTO/类型规范：为 `WorkspaceConfigFile` 增加版本迁移和运行时 schema；不要只依赖 TypeScript 编译期类型。
- 异常与日志规范：导入失败消息应区分格式不支持、加密、损坏、分卷、超限和解析器不兼容。
- 配置与常量规范：归档支持格式、UI accept、错误提示和解析入口应共用同一常量来源。
- 提交与协作规范：阶段文档状态应区分“代码完成”“构建通过”“自动化验证通过”“人工验收通过”。
- 技术债治理节奏：先补测试，再拆高变更模块，最后清理包体和归档资源策略。

## 10. 延后优化项

- Element Plus 按需引入或构建拆包。
- Canvas 渲染性能压测和大图导出内存观测。
- 预览缩放与渲染解耦，避免缩放交互引发不必要计算。
- 对配置文件增加导入前摘要预览和敏感素材提醒。
- 将 README 的功能状态拆为“已支持”和“计划支持”。

## 11. 审查假设与缺口

- 未找到独立 ADR 或架构决策记录，本审查基于 README、阶段文档和源码结构判断。
- 未使用真实素材、真实压缩包和真实历史配置文件进行页面操作。
- 未运行自动化测试，因为项目当前未提供测试脚本。
- 未审查 `node_modules` 依赖源码，仅依据构建输出和项目引用方式判断依赖风险。
- 单文件构建第一次在沙箱内失败，授权后通过；这说明失败更可能来自沙箱限制，不作为项目缺陷记录。

## 12. 豁免与技术债跟踪建议

| 问题 | 风险等级 | 批准角色 | Owner | 有效期/截止时间 | Backlog/Issue | 关闭条件 |
| --- | --- | --- | --- | --- | --- | --- |
| 非 ZIP 解析能力预埋但暂不开放 | 中风险 | Tech Lead / 产品负责人 | 待指定 | 后续开放前 | 待创建 | 文档明确 ZIP-only；开放时 UI、store、解析入口一致，真实 tar/tgz/rar/7z 验证通过 |
| 核心链路缺少自动化测试 | 高风险 | Tech Lead | 待指定 | 下一个迭代 | 待创建 | 至少覆盖布局、配置迁移、归档识别、导出风险评估 |
| App/store 职责过重 | 中风险 | 模块 Owner | 待指定 | 两个迭代内 | 待创建 | 拆出关键面板和渲染/导出 composable |
| libarchive 资源双轨 | 中风险 | 模块 Owner | 待指定 | 下一个迭代 | 构建验证通过 | public 静态副本已删除，Vite import 路径唯一，构建产物无重复 WASM |
| 配置导入缺少边界校验 | 中风险 | 模块 Owner | 待指定 | 下一个迭代 | 自动化验证通过 | schema、大小、mime、base64、可解码图片校验和异常测试齐备 |
