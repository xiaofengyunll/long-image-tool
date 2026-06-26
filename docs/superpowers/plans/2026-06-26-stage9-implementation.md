# Stage 9 需求实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 9 项需求调整，涵盖尾图缩放、实时配置、撤回、照片边框、模块圆角/斜切、文本框、字体管理迁移、预览精度/缩放、滑动条。

**Architecture:** 单文件 Vue 3 + Pinia + Element Plus 应用。核心改动涉及类型定义层（types/workspace.ts）、设置层（settings.ts）、布局计算（layout.ts）、Canvas 渲染（canvasRenderer.ts）、状态管理（workspace.ts）、配置导入导出（configFile.ts）、UI 层（App.vue + style.css）。新增 undo 工具模块和文本框数据模块。任务按依赖顺序排列：先改类型/设置底层，再改布局/渲染，最后改 UI。

**Tech Stack:** Vue 3, Pinia, Element Plus, Canvas 2D API, TypeScript

---

### Task 1: 尾图缩放配置

**Files:**
- Modify: `src/types/workspace.ts:49-87` (WorkspaceSettings)
- Modify: `src/utils/settings.ts:37-92` (createDefaultSettings, cloneSettings, areSettingsEqual, areRenderSettingsEqual, normalizeImportedSettings)
- Modify: `src/utils/layout.ts:182-208` (computeFooterLayout)
- Modify: `src/App.vue:1120-1225` (footer section in settings form)

- [ ] **Step 1: 在 WorkspaceSettings 中新增 footerImageScale 字段**

在 [src/types/workspace.ts](src/types/workspace.ts) 的 `WorkspaceSettings` 接口末尾（第 87 行 `}` 前）添加：
```ts
footerImageScale: number
```

- [ ] **Step 2: 更新 settings.ts 中所有相关函数**

在 [src/utils/settings.ts](src/utils/settings.ts) 的 `createDefaultSettings` 返回对象中添加（第 91 行后）：
```ts
footerImageScale: 1,
```

在 `cloneSettings` 返回对象中添加：
```ts
footerImageScale: settings.footerImageScale,
```

在 `areSettingsEqual` 的 return 语句中添加（第 183 行前）：
```ts
first.footerImageScale === second.footerImageScale &&
```

在 `areRenderSettingsEqual` 的 return 语句中添加（第 218 行前）：
```ts
first.footerImageScale === second.footerImageScale &&
```

在 `normalizeImportedSettings` 的返回对象中添加（第 279 行前）：
```ts
footerImageScale: numberInRangeOrDefault(importedSettings.footerImageScale, 0.1, 10, defaults.footerImageScale),
```

- [ ] **Step 3: 更新 layout.ts 中 computeFooterLayout 使用缩放值**

在 [src/utils/layout.ts](src/utils/layout.ts) 的 `computeFooterLayout` 函数中（第 182-208 行），将：
```ts
const imageHeight = scaleHeight(image.width, image.height, availableWidth)
```
改为：
```ts
const footerScale = normalizeNumber(settings.footerImageScale) || 1
const scaledWidth = image.width * footerScale
const scaledHeight = image.height * footerScale
const fitScale = Math.min(1, availableWidth / scaledWidth)
const displayWidth = scaledWidth * fitScale
const displayHeight = scaledHeight * fitScale
```

并将 rect 的计算改为使用 `displayWidth` 和 `displayHeight`，同时 `scale` 字段也需要纳入 footerScale：
```ts
return {
  type: 'footer',
  image,
  rect: {
    x: left + Math.max(0, (availableWidth - displayWidth) / 2),
    y: y + normalizeNumber(padding.top),
    width: displayWidth,
    height: displayHeight,
  },
  scale: image.width > 0 ? displayWidth / image.width : 0,
}
```

注意 `computeFooterLayout` 函数签名需要新增 `settings` 参数或直接传入 `footerImageScale`。原函数只有 `(image, width, y, padding)`，需要改为接收 scale 值。查看调用处 `computeLongImageLayout` 中第 72-77 行：
```ts
const footer = computeFooterLayout(
  footerImage,
  width,
  footerAreaY + (footerTransitionRect?.height ?? 0),
  settings.footerPadding,
)
```
改为：
```ts
const footer = computeFooterLayout(
  footerImage,
  width,
  footerAreaY + (footerTransitionRect?.height ?? 0),
  settings.footerPadding,
  settings.footerImageScale,
)
```

同时更新 `computeFooterLayout` 函数签名新增第 5 个参数 `footerImageScale: number`，并在函数体中使用它。

- [ ] **Step 4: 在 App.vue 中添加尾图缩放 UI 控件**

在 [src/App.vue](src/App.vue) 的模块配置 section（`模块配置`）中的尾图相关区域（第 1212-1225 行，尾部内边距之后）添加：
```html
<el-form-item label="尾图缩放比例">
  <el-slider
    v-model="settings.footerImageScale"
    :min="0.1"
    :max="3"
    :step="0.05"
    show-input
    :format-tooltip="(val: number) => `${Math.round(val * 100)}%`"
  />
</el-form-item>
```

- [ ] **Step 5: 运行测试验证**

```bash
npm run test
```
Expected: 所有现有测试通过。

---

### Task 2: 应用配置实时更新

**Files:**
- Modify: `src/stores/workspace.ts:371-397` (applySettings 逻辑改造)
- Modify: `src/App.vue:672-675` (移除 applySettings 函数), `src/App.vue:1580-1582` (移除应用配置按钮和未应用提示)

- [ ] **Step 1: 修改 store 实现 settings→appliedSettings 实时同步**

在 [src/stores/workspace.ts](src/stores/workspace.ts) 中，需要让 `settings` 的修改直接触发 `appliedSettings` 的更新和预览刷新。

方案：在 store 的初始化部分添加一个 `watch`，监听 `settings` 的深层变化，自动调用同步逻辑。

但 Pinia `defineStore` 中使用 `reactive` 的 `settings`，且 setup 语法下不能用 `watch` 直接监听 reactive 对象（需要用一个 computed 或 getter 来触发）。更好的方案是使用 `watchEffect` 或改为在 App.vue 中用 `watch` 监听 `settings` 变化。

实际方案：在 App.vue 中添加 deep watch，替代现有的 `applySettings` 按钮流程：

在 [src/App.vue](src/App.vue) 的 `<script setup>` 区域，添加：
```ts
import { watch } from 'vue'

// 实时应用配置：监听 settings 深层变化，自动同步到 appliedSettings 并刷新预览
watch(
  () => ({ ...settings.value }),
  () => {
    const normalized = store.normalizeAndApplySettings()
    if (normalized) {
      store.bumpRenderRevision()
    }
  },
  { deep: true },
)
```

在 store 的 `applySettings` 方法需要拆分为两个方法：
- `normalizeAndApplySettings()` - 执行标准化和应用逻辑，返回是否需要刷新
- 保留 `applySettings()` 供兼容（但 UI 不再调用）

修改 [src/stores/workspace.ts](src/stores/workspace.ts) 第 371-397 行，在 `applySettings` 前新增：
```ts
function syncSettingsToApplied() {
  const normalizedSettings = normalizeImportedSettings(settings)
  const shouldRefreshPreview =
    !areRenderSettingsEqual(appliedSettings, normalizedSettings) ||
    !areModuleDraftsEqual(appliedModules.value, modules.value) ||
    appliedModuleDecorationImage.value?.objectUrl !== moduleDecorationImage.value?.objectUrl

  Object.assign(settings, cloneSettings(normalizedSettings))
  Object.assign(appliedSettings, cloneSettings(normalizedSettings))
  appliedModules.value = cloneModules(modules.value)
  if (appliedModuleDecorationImage.value !== moduleDecorationImage.value) {
    releaseImageIfUnused(appliedModuleDecorationImage.value, moduleDecorationImage.value)
    appliedModuleDecorationImage.value = moduleDecorationImage.value
  }
  if (shouldRefreshPreview) {
    bumpRenderRevision()
    progress.stage = 'rendering'
    progress.percent = 5
    progress.message = '配置已应用，正在渲染 Canvas 预览'
  }
  return shouldRefreshPreview
}
```

并将 `syncSettingsToApplied` 暴露到 return 中。

- [ ] **Step 2: 移除"应用配置"按钮和"未应用配置"标签**

在 [src/App.vue](src/App.vue) 中：

删除第 672-675 行的 `applySettings` 函数：
```ts
// 删除以下代码
function applySettings() {
  const willRefreshPreview = store.applySettings()
  ElMessage.success(willRefreshPreview ? '配置已应用到 Canvas 预览' : '配置已应用')
}
```

删除模板中（第 1580 行）的标签：
```html
<!-- 删除 -->
<el-tag v-if="hasPendingSettings" type="warning" effect="light">有未应用配置</el-tag>
```

删除模板中（第 1582 行）的应用配置按钮：
```html
<!-- 删除 -->
<el-button type="primary" :icon="Setting" @click="applySettings">应用配置</el-button>
```

在 App.vue 的 `<script setup>` 中，添加 debounced watch 实现实时更新（避免连续输入时每帧都重新渲染）：
```ts
let settingsSyncTimer: ReturnType<typeof setTimeout> | null = null

watch(
  () => [
    settings.value.backgroundColor,
    settings.value.padding,
    settings.value.headerModuleGap,
    settings.value.moduleFooterGap,
    settings.value.footerPadding,
    settings.value.footerBackgroundColor,
    settings.value.footerImageScale,
    settings.value.moduleGap,
    settings.value.modulePadding,
    settings.value.moduleRadius,
    settings.value.moduleBackgroundColor,
    settings.value.moduleBorderEnabled,
    settings.value.moduleBorderColor,
    settings.value.moduleBorderWidth,
    settings.value.moduleBorderStyle,
    settings.value.titleColor,
    settings.value.titleFontId,
    settings.value.titleFontSize,
    settings.value.titleHeight,
    settings.value.titleBackgroundColor,
    settings.value.titleRadius,
    settings.value.columns,
    settings.value.imageWidth,
    settings.value.imageGap,
    settings.value.imageRadius,
    settings.value.rowCropRatios,
    settings.value.headerTransitionEnabled,
    settings.value.headerTransitionHeight,
    settings.value.footerTransitionEnabled,
    settings.value.footerTransitionHeight,
    // module-level changes
    modules.value,
    moduleDecorationImage.value,
  ],
  () => {
    if (settingsSyncTimer) clearTimeout(settingsSyncTimer)
    settingsSyncTimer = setTimeout(() => {
      store.syncSettingsToApplied()
    }, 150)
  },
  { deep: true },
)
```

注意：`settings` 和 `modules` 都是 reactive/ref，需要正确解构。由于 `settings` 是 `reactive`，可以用 `toRaw` 配合 watch。更简单的做法是使用 `watchEffect` 或改为监听 `storeToRefs` 后的各个字段。

由于字段过多，可以简化为：
```ts
watch(
  [settings, modules, moduleDecorationImage],
  () => {
    if (settingsSyncTimer) clearTimeout(settingsSyncTimer)
    settingsSyncTimer = setTimeout(() => {
      store.syncSettingsToApplied()
    }, 150)
  },
  { deep: true },
)
```

但 `settings` 是 reactive 对象，直接作为 watch 源可能不会触发。改为：
```ts
import { toRaw } from 'vue'
// ...
watch(
  () => ({ s: toRaw(settings.value), m: toRaw(modules.value), d: moduleDecorationImage.value?.objectUrl }),
  () => { /* debounced sync */ },
  { deep: true },
)
```

- [ ] **Step 3: 在 store 中暴露 syncSettingsToApplied**

在 [src/stores/workspace.ts](src/stores/workspace.ts) 的 return 对象中（第 706-748 行），添加：
```ts
syncSettingsToApplied,
```

- [ ] **Step 4: 移除模块装饰图相关的"应用后刷新"提示文案**

由于实时更新，`clearModuleDecorationImage` 等方法的提示可以简化。在 store 的 `importModuleDecorationImage` 和 `clearModuleDecorationImage` 中：
- 第 531-532 行 `'模块装饰图已载入，点击应用后刷新预览'` → `'模块装饰图已载入'`
- 第 549-550 行 `'模块装饰图已清除，点击应用后刷新预览'` → `'模块装饰图已清除'`

- [ ] **Step 5: 运行测试验证**

```bash
npm run test
```
Expected: 所有测试通过。如 `workspace.test.ts` 中有测试 `applySettings` 的用例需对应更新。

---

### Task 3: 撤回功能（Undo）

**Files:**
- Create: `src/utils/undoStack.ts`
- Modify: `src/stores/workspace.ts` (集成 undo)
- Modify: `src/App.vue` (UI 按钮 + 键盘)
- Create: `test/utils/undoStack.test.ts`

- [ ] **Step 1: 创建 undoStack.ts 工具模块**

创建 [src/utils/undoStack.ts](src/utils/undoStack.ts)：

```ts
export interface UndoSnapshot {
  id: number
  timestamp: number
  data: string // JSON-serialized state snapshot
}

export interface UndoStackConfig {
  maxSteps?: number
}

export function createUndoStack(config: UndoStackConfig = {}) {
  const maxSteps = Math.max(1, config.maxSteps ?? 20)
  const stack: UndoSnapshot[] = []
  let nextId = 1

  function push(data: string) {
    stack.push({
      id: nextId,
      timestamp: Date.now(),
      data,
    })
    nextId += 1
    while (stack.length > maxSteps) {
      stack.shift()
    }
  }

  function pop(): UndoSnapshot | null {
    if (stack.length <= 1) {
      // Keep at least one snapshot (the initial/current state)
      if (stack.length === 0) return null
      // Don't pop the last snapshot — that's the unmodified state
      return null
    }
    return stack.pop() ?? null
  }

  function peek(): UndoSnapshot | null {
    return stack.length > 0 ? stack[stack.length - 1]! : null
  }

  function clear() {
    stack.length = 0
    nextId = 1
  }

  function get size() {
    return stack.length
  }

  function canUndo() {
    return stack.length > 1
  }

  return { push, pop, peek, clear, size, canUndo }
}

export type UndoStack = ReturnType<typeof createUndoStack>
```

- [ ] **Step 2: 创建 undoStack 测试**

创建 [test/utils/undoStack.test.ts](test/utils/undoStack.test.ts)：

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { createUndoStack } from '../../src/utils/undoStack'

describe('createUndoStack', () => {
  let stack: ReturnType<typeof createUndoStack>

  beforeEach(() => {
    stack = createUndoStack({ maxSteps: 20 })
  })

  it('starts empty with canUndo false', () => {
    expect(stack.size).toBe(0)
    expect(stack.canUndo()).toBe(false)
  })

  it('canUndo returns true after at least 2 pushes', () => {
    stack.push('state1')
    stack.push('state2')
    expect(stack.canUndo()).toBe(true)
  })

  it('pop returns the most recent snapshot', () => {
    stack.push('state1')
    stack.push('state2')
    const snapshot = stack.pop()
    expect(snapshot?.data).toBe('state2')
  })

  it('does not pop the last remaining snapshot', () => {
    stack.push('state1')
    expect(stack.pop()).toBeNull()
    expect(stack.size).toBe(1)
  })

  it('respects maxSteps', () => {
    const smallStack = createUndoStack({ maxSteps: 3 })
    smallStack.push('a')
    smallStack.push('b')
    smallStack.push('c')
    smallStack.push('d')
    expect(smallStack.size).toBe(3)
  })

  it('clear empties the stack', () => {
    stack.push('a')
    stack.push('b')
    stack.clear()
    expect(stack.size).toBe(0)
  })
})
```

- [ ] **Step 3: 运行测试验证失败**

```bash
npx vitest run test/utils/undoStack.test.ts
```
Expected: 所有测试通过（因为文件已创建）。

- [ ] **Step 4: 在 workspace store 中集成 undo stack**

在 [src/stores/workspace.ts](src/stores/workspace.ts) 中：

添加 import：
```ts
import { createUndoStack } from '../utils/undoStack'
```

在 store 函数体内添加 undo 实例和相关逻辑（第 63 行附近）：
```ts
const undoStack = createUndoStack({ maxSteps: 30 })

// 序列化需要撤销的状态
function serializeUndoState(): string {
  return JSON.stringify({
    settings: cloneSettings(settings),
    modules: modules.value.map(m => ({
      id: m.id,
      order: m.order,
      title: m.title,
      images: m.images.map(img => img.id),
    })),
    headerImageUrl: headerImage.value?.objectUrl ?? null,
    footerImageUrl: footerImage.value?.objectUrl ?? null,
    decorationImageUrl: moduleDecorationImage.value?.objectUrl ?? null,
  })
}

function pushUndoSnapshot() {
  undoStack.push(serializeUndoState())
}

function undo() {
  const snapshot = undoStack.pop()
  if (!snapshot) return false
  
  try {
    const state = JSON.parse(snapshot.data)
    // Restore settings
    Object.assign(settings, cloneSettings(state.settings))
    Object.assign(appliedSettings, cloneSettings(state.settings))
    // Restore modules
    modules.value = state.modules.map((m: any) => {
      const existing = modules.value.find(x => x.id === m.id)
      return existing ? { ...existing, order: m.order, title: m.title } : existing
    })
    appliedModules.value = cloneModules(modules.value)
    // Trigger re-render
    bumpRenderRevision()
    return true
  } catch {
    return false
  }
}

function canUndo() {
  return undoStack.canUndo()
}
```

关键时机 push snapshot：
- 在 `importTemplateImage` 成功设置图片后
- 在 `importAssetFolder` / `importAssetArchive` 完成后
- 在 `updateModuleTitle`、`updateModuleOrder`、`moveModule` 执行后
- 在 `resetSettings` 执行前
- 在 `applyPsbTemplateConfigPatch` 执行前
- 在 `clearModuleDecorationImage` 执行前

在 `importTemplateImage` 第 161 行 `bumpRenderRevision()` 之前添加：
```ts
pushUndoSnapshot()
```

在 `updateModuleTitle` 第 559 行 `moduleItem.title = String(title)` 之前添加：
```ts
pushUndoSnapshot()
```

在 `updateModuleOrder` 第 572 行 `modules.value = normalizeModuleOrders(nextModules)` 之前添加：
```ts
pushUndoSnapshot()
```

在 `moveModule` 第 589 行 `modules.value = normalizeModuleOrders(nextModules)` 之前添加：
```ts
pushUndoSnapshot()
```

在 `clearModuleDecorationImage` 第 547 行 `moduleDecorationImage.value = null` 之前添加：
```ts
pushUndoSnapshot()
```

在 `resetSettings` 第 482 行 `const defaultSettings = createDefaultSettings()` 之后添加：
```ts
pushUndoSnapshot()
```

在 `importNormalizedAssets` 第 606 行 `modules.value = result.modules` 之前添加：
```ts
pushUndoSnapshot()
```

在 `applyPsbTemplateConfigPatch` 第 425 行 `Object.assign(settings, cloneSettings(nextSettings))` 之前添加：
```ts
pushUndoSnapshot()
```

在 store 的 return 对象中暴露：
```ts
undo,
canUndo,
pushUndoSnapshot,
```

- [ ] **Step 5: 在 App.vue 中添加撤回 UI 和键盘监听**

在 [src/App.vue](src/App.vue) 模板的 workspace-toolbar 区域（第 1581 行附近）添加撤回按钮：
```html
<el-button :icon="RefreshLeft" :disabled="!store.canUndo()" @click="handleUndo">撤回</el-button>
```

在 import 中添加 `RefreshLeft` 图标：
```ts
import {
  // ... existing imports
  RefreshLeft,
} from '@element-plus/icons-vue'
```

在 script 中添加 `handleUndo` 函数：
```ts
function handleUndo() {
  const undone = store.undo()
  if (!undone) {
    ElMessage.info('没有可以撤回的操作')
  }
}
```

修改 `handleDocumentKeydown` 函数（第 666-670 行），添加 Ctrl+Z 支持：
```ts
function handleDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closePsbLayerContextMenu()
  }
  
  // Ctrl+Z undo — only when focus is not in an input
  if (event.ctrlKey && !event.shiftKey && !event.metaKey && event.key === 'z') {
    const target = event.target as HTMLElement | null
    const isEditing = target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable
    )
    if (!isEditing) {
      event.preventDefault()
      handleUndo()
    }
  }
}
```

- [ ] **Step 6: 运行全部测试**

```bash
npm run test
```
Expected: 全部测试通过。

---

### Task 4: 照片边框

**Files:**
- Modify: `src/types/workspace.ts:164-179` (ImageLayout)
- Modify: `src/utils/settings.ts` (WorkspaceSettings 新增字段)
- Modify: `src/utils/layout.ts` (ImageLayout 增加边框字段)
- Modify: `src/utils/canvasRenderer.ts` (drawGridImage 绘制边框)
- Modify: `src/App.vue` (图片配置 section 添加边框 UI)

- [ ] **Step 1: 新增照片边框类型和设置字段**

在 [src/types/workspace.ts](src/types/workspace.ts) 的 `WorkspaceSettings` 中添加照片边框字段（第 73-74 行附近）：
```ts
imageBorderEnabled: boolean
imageBorderColor: string
imageBorderWidth: number
imageBorderStyle: ModuleBorderStyle
```

在 `ImageLayout` 接口中添加边框字段（第 171-179 行）：
```ts
export interface ImageLayout {
  image: ImageItem
  rect: LayoutRect
  sourceRect: ImageCropRect
  displayScale: number
  radius: number
  rowNumber: number
  columnNumber: number
  borderEnabled: boolean
  borderColor: string
  borderWidth: number
  borderStyle: ModuleBorderStyle
}
```

- [ ] **Step 2: 更新 settings.ts**

在 [src/utils/settings.ts](src/utils/settings.ts) 的 `createDefaultSettings` 中添加：
```ts
imageBorderEnabled: false,
imageBorderColor: '#d9e3ee',
imageBorderWidth: 1,
imageBorderStyle: 'solid',
```

在 `cloneSettings` 中添加对应的 4 行：
```ts
imageBorderEnabled: settings.imageBorderEnabled,
imageBorderColor: settings.imageBorderColor,
imageBorderWidth: settings.imageBorderWidth,
imageBorderStyle: settings.imageBorderStyle,
```

在 `areSettingsEqual` 和 `areRenderSettingsEqual` 中添加对应比较：
```ts
first.imageBorderEnabled === second.imageBorderEnabled &&
first.imageBorderColor === second.imageBorderColor &&
first.imageBorderWidth === second.imageBorderWidth &&
first.imageBorderStyle === second.imageBorderStyle &&
```

在 `normalizeImportedSettings` 中添加：
```ts
imageBorderEnabled: importedSettings.imageBorderEnabled === true,
imageBorderColor: stringOrDefault(importedSettings.imageBorderColor, defaults.imageBorderColor),
imageBorderWidth: nonNegativeNumberOrDefault(importedSettings.imageBorderWidth, defaults.imageBorderWidth),
imageBorderStyle: normalizeModuleBorderStyle(importedSettings.imageBorderStyle, defaults.imageBorderStyle),
```

- [ ] **Step 3: 更新 layout.ts 传递照片边框到 ImageLayout**

在 [src/utils/layout.ts](src/utils/layout.ts) 的 `computeImageRows` 函数中（第 346-363 行），返回的每个 `ImageLayout` 对象需要携带边框信息。当前返回：
```ts
images: rowImages.map((image, imageIndex) => {
  const rect = { ... }
  return {
    image,
    rect,
    sourceRect: computeCenteredCropSourceRect(image, rect),
    displayScale: rowImageWidth / image.width,
    radius: normalizeNumber(settings.imageRadius),
    rowNumber,
    columnNumber: imageIndex + 1,
  }
})
```

改为：
```ts
images: rowImages.map((image, imageIndex) => {
  const rect = { ... }
  const borderEnabled = settings.imageBorderEnabled && settings.imageBorderStyle !== 'none' && settings.imageBorderWidth > 0
  return {
    image,
    rect,
    sourceRect: computeCenteredCropSourceRect(image, rect),
    displayScale: rowImageWidth / image.width,
    radius: normalizeNumber(settings.imageRadius),
    rowNumber,
    columnNumber: imageIndex + 1,
    borderEnabled,
    borderColor: settings.imageBorderColor,
    borderWidth: settings.imageBorderWidth,
    borderStyle: settings.imageBorderStyle,
  }
})
```

- [ ] **Step 4: 更新 canvasRenderer.ts 绘制照片边框**

在 [src/utils/canvasRenderer.ts](src/utils/canvasRenderer.ts) 的 `drawGridImage` 函数中（第 195-214 行），在 drawImage 之后添加边框绘制：

```ts
async function drawGridImage(context: CanvasRenderingContext2D, imageLayout: ImageLayout, signal?: AbortSignal) {
  const image = await loadCanvasImage(imageLayout.image.objectUrl, signal)
  const { sourceRect, rect } = imageLayout

  context.save()
  roundedRect(context, rect, imageLayout.radius)
  context.clip()
  context.drawImage(
    image,
    sourceRect.x,
    sourceRect.y,
    sourceRect.width,
    sourceRect.height,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
  )
  context.restore()

  // Draw image border
  if (imageLayout.borderEnabled) {
    const borderRect = insetRect(rect, imageLayout.borderWidth / 2)
    context.save()
    context.strokeStyle = imageLayout.borderColor
    context.lineWidth = imageLayout.borderWidth
    context.setLineDash(getBorderLineDash(imageLayout.borderStyle, imageLayout.borderWidth))
    roundedRect(context, borderRect, Math.max(0, imageLayout.radius - imageLayout.borderWidth / 2))
    context.stroke()
    context.restore()
  }
}
```

注意：`getBorderLineDash` 函数当前接收 `ModuleBorderStyle` 类型，可以直接复用。

- [ ] **Step 5: 在 App.vue 中添加照片边框 UI**

在 [src/App.vue](src/App.vue) 的图片配置 section（第 1376-1440 行），图片圆角之后、行级裁剪之前添加：

```html
<el-form-item label="照片边框">
  <el-switch v-model="settings.imageBorderEnabled" active-text="开启" inactive-text="关闭" />
</el-form-item>
<div v-if="settings.imageBorderEnabled" class="form-grid">
  <el-form-item label="边框颜色">
    <div class="color-picker-field">
      <el-color-picker v-model="settings.imageBorderColor" show-alpha />
    </div>
  </el-form-item>
  <el-form-item label="边框宽度">
    <el-input-number
      v-model="settings.imageBorderWidth"
      :min="1"
      :max="20"
      :step="1"
      controls-position="right"
    />
  </el-form-item>
  <el-form-item label="边框样式">
    <el-select v-model="settings.imageBorderStyle" filterable>
      <el-option
        v-for="option in moduleBorderStyleOptions"
        :key="option.value"
        :label="option.label"
        :value="option.value"
      />
    </el-select>
  </el-form-item>
</div>
```

- [ ] **Step 6: 运行测试**

```bash
npm run test
```
Expected: 布局和渲染测试需要更新以包含新的边框字段。

---

### Task 5: 模块圆角分别设置 + 斜切样式

**Files:**
- Modify: `src/types/workspace.ts:49-87` (WorkspaceSettings)
- Modify: `src/utils/settings.ts` (设置字段 + 兼容)
- Modify: `src/utils/canvasRenderer.ts` (roundedRect → 支持四角独立 + chamfer)
- Modify: `src/App.vue` (模块配置 UI)
- Modify: `src/utils/layout.ts` (无需改动，layout 不关心圆角具体值)
- Modify: `test/utils/canvasRenderer.test.ts` (更新测试)

- [ ] **Step 1: 新增类型定义**

在 [src/types/workspace.ts](src/types/workspace.ts) 中 `ModuleBorderStyle` 附近添加：

```ts
export interface ModuleCornerRadius {
  topLeft: number
  topRight: number
  bottomRight: number
  bottomLeft: number
}

export interface ModuleChamferConfig {
  corners: ('topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft')[]
  distance: number
}
```

在 `WorkspaceSettings` 中（替换 `moduleRadius: number` 或新增字段）：

```ts
moduleRadius: number // 保留作为统一值/默认值
moduleRadiusIndependent: boolean // 是否启用四角独立设置
moduleRadiusTopLeft: number
moduleRadiusTopRight: number
moduleRadiusBottomRight: number
moduleRadiusBottomLeft: number
moduleChamferEnabled: boolean
moduleChamferCorners: string[] // JSON 兼容，实际类型为 ('topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft')[]
moduleChamferDistance: number
```

- [ ] **Step 2: 更新 settings.ts**

在 [src/utils/settings.ts](src/utils/settings.ts) 的 `createDefaultSettings` 中，将：
```ts
moduleRadius: 8,
```
替换为：
```ts
moduleRadius: 8,
moduleRadiusIndependent: false,
moduleRadiusTopLeft: 8,
moduleRadiusTopRight: 8,
moduleRadiusBottomRight: 8,
moduleRadiusBottomLeft: 8,
moduleChamferEnabled: false,
moduleChamferCorners: [],
moduleChamferDistance: 16,
```

在 `cloneSettings` 中添加 8 个新字段的复制。

在 `areSettingsEqual` 和 `areRenderSettingsEqual` 中添加比较。

在 `normalizeImportedSettings` 中，处理旧版本兼容：如果旧配置文件只提供 `moduleRadius` 而无新字段，则用 `moduleRadius` 填充四个独立值。添加：
```ts
moduleRadius: nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadius),
moduleRadiusIndependent: importedSettings.moduleRadiusIndependent === true,
moduleRadiusTopLeft: nonNegativeNumberOrDefault(importedSettings.moduleRadiusTopLeft, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadius)),
moduleRadiusTopRight: nonNegativeNumberOrDefault(importedSettings.moduleRadiusTopRight, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadius)),
moduleRadiusBottomRight: nonNegativeNumberOrDefault(importedSettings.moduleRadiusBottomRight, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadius)),
moduleRadiusBottomLeft: nonNegativeNumberOrDefault(importedSettings.moduleRadiusBottomLeft, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadius)),
moduleChamferEnabled: importedSettings.moduleChamferEnabled === true,
moduleChamferCorners: normalizeChamferCorners(importedSettings.moduleChamferCorners),
moduleChamferDistance: nonNegativeNumberOrDefault(importedSettings.moduleChamferDistance, defaults.moduleChamferDistance),
```

添加 `normalizeChamferCorners` 辅助函数：
```ts
const VALID_CHAMFER_CORNERS = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft']

function normalizeChamferCorners(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((c): c is string => typeof c === 'string' && VALID_CHAMFER_CORNERS.includes(c))
}
```

- [ ] **Step 3: 重写 canvasRenderer.ts 中的 roundedRect**

在 [src/utils/canvasRenderer.ts](src/utils/canvasRenderer.ts) 中，将 `roundedRect` 函数（第 727-745 行）替换为支持四角独立圆角和 chamfer 的版本：

```ts
function modulePath(
  context: CanvasRenderingContext2D,
  rect: LayoutRect,
  radii: { topLeft: number; topRight: number; bottomRight: number; bottomLeft: number },
  chamfer: { corners: Set<string>; distance: number },
) {
  const { x, y, width, height } = rect
  const r = {
    tl: clampRadius(radii.topLeft, width, height),
    tr: clampRadius(radii.topRight, width, height),
    br: clampRadius(radii.bottomRight, width, height),
    bl: clampRadius(radii.bottomLeft, width, height),
  }
  const cd = clampChamferDistance(chamfer.distance, width, height)
  const isChamfer = (corner: string) => chamfer.corners.has(corner) && cd > 0

  context.beginPath()

  // Top-left corner
  if (isChamfer('topLeft')) {
    context.moveTo(x, y + cd)
    context.lineTo(x + cd, y)
  } else if (r.tl > 0) {
    context.moveTo(x + r.tl, y)
    context.quadraticCurveTo(x, y, x, y + r.tl)
  } else {
    context.moveTo(x, y)
  }

  // Top edge → top-right corner
  context.lineTo(x + width - (isChamfer('topRight') ? cd : r.tr))
  if (isChamfer('topRight')) {
    context.lineTo(x + width - cd, y)
    context.lineTo(x + width, y + cd)
  } else if (r.tr > 0) {
    context.quadraticCurveTo(x + width, y, x + width, y + r.tr)
  } else {
    context.lineTo(x + width, y)
  }

  // Right edge → bottom-right corner
  context.lineTo(x + width, y + height - (isChamfer('bottomRight') ? cd : r.br))
  if (isChamfer('bottomRight')) {
    context.lineTo(x + width, y + height - cd)
    context.lineTo(x + width - cd, y + height)
  } else if (r.br > 0) {
    context.quadraticCurveTo(x + width, y + height, x + width - r.br, y + height)
  } else {
    context.lineTo(x + width, y + height)
  }

  // Bottom edge → bottom-left corner
  context.lineTo(x + (isChamfer('bottomLeft') ? cd : r.bl), y + height)
  if (isChamfer('bottomLeft')) {
    context.lineTo(x + cd, y + height)
    context.lineTo(x, y + height - cd)
  } else if (r.bl > 0) {
    context.quadraticCurveTo(x, y + height, x, y + height - r.bl)
  } else {
    context.lineTo(x, y + height)
  }

  context.closePath()
}

function clampRadius(radius: number, width: number, height: number) {
  return Math.max(0, Math.min(radius, width / 2, height / 2))
}

function clampChamferDistance(distance: number, width: number, height: number) {
  return Math.max(0, Math.min(distance, width / 2, height / 2))
}
```

然后更新 `drawRoundedFill`（第 158-164 行）和 `drawModuleBorder`（第 166-181 行）以使用新的 `modulePath`：

```ts
function drawModuleBackground(
  context: CanvasRenderingContext2D,
  rect: LayoutRect,
  settings: WorkspaceSettings,
) {
  const radii = getModuleRadii(settings)
  const chamfer = getModuleChamfer(settings)
  context.save()
  context.fillStyle = settings.moduleBackgroundColor
  modulePath(context, rect, radii, chamfer)
  context.fill()
  context.restore()
}

function drawModuleBorder(context: CanvasRenderingContext2D, rect: LayoutRect, settings: WorkspaceSettings) {
  if (!settings.moduleBorderEnabled || settings.moduleBorderStyle === 'none' || settings.moduleBorderWidth <= 0) {
    return
  }

  const borderWidth = settings.moduleBorderWidth
  const borderRect = insetRect(rect, borderWidth / 2)
  const radii = getModuleRadii(settings)
  const adjustedRadii = {
    topLeft: Math.max(0, radii.topLeft - borderWidth / 2),
    topRight: Math.max(0, radii.topRight - borderWidth / 2),
    bottomRight: Math.max(0, radii.bottomRight - borderWidth / 2),
    bottomLeft: Math.max(0, radii.bottomLeft - borderWidth / 2),
  }
  const chamfer = getModuleChamfer(settings)
  const adjustedChamfer = {
    corners: chamfer.corners,
    distance: Math.max(0, chamfer.distance - borderWidth / 2),
  }

  context.save()
  context.strokeStyle = settings.moduleBorderColor
  context.lineWidth = borderWidth
  context.setLineDash(getBorderLineDash(settings.moduleBorderStyle, borderWidth))
  modulePath(context, borderRect, adjustedRadii, adjustedChamfer)
  context.stroke()
  context.restore()
}

function getModuleRadii(settings: WorkspaceSettings) {
  if (settings.moduleRadiusIndependent) {
    return {
      topLeft: settings.moduleRadiusTopLeft,
      topRight: settings.moduleRadiusTopRight,
      bottomRight: settings.moduleRadiusBottomRight,
      bottomLeft: settings.moduleRadiusBottomLeft,
    }
  }
  return {
    topLeft: settings.moduleRadius,
    topRight: settings.moduleRadius,
    bottomRight: settings.moduleRadius,
    bottomLeft: settings.moduleRadius,
  }
}

function getModuleChamfer(settings: WorkspaceSettings) {
  if (!settings.moduleChamferEnabled) {
    return { corners: new Set<string>(), distance: 0 }
  }
  return {
    corners: new Set(settings.moduleChamferCorners),
    distance: settings.moduleChamferDistance,
  }
}
```

同时更新 `renderLongImageToCanvas` 中对 `drawRoundedFill` 的调用（第 82-83 行）：
```ts
// 旧代码
drawRoundedFill(context, moduleLayout.rect, settings.moduleRadius, settings.moduleBackgroundColor)
drawRoundedFill(context, moduleLayout.titleRect, settings.titleRadius, settings.titleBackgroundColor)
// 新代码
drawModuleBackground(context, moduleLayout.rect, settings)
drawRoundedFill(context, moduleLayout.titleRect, settings.titleRadius, settings.titleBackgroundColor) // 标题只有圆角没有 chamfer
```

旧的 `roundedRect` 函数仍保留供 `drawGridImage` 和 `drawTitle` 使用（照片圆角和标题不需要 chamfer）。

- [ ] **Step 4: 在 App.vue 中添加 UI**

在 [src/App.vue](src/App.vue) 的模块配置 section 中，将第 1144-1146 行：
```html
<el-form-item label="模块圆角">
  <el-input-number v-model="settings.moduleRadius" :min="0" :step="2" controls-position="right" />
</el-form-item>
```
替换为：
```html
<el-form-item label="模块圆角">
  <div style="display:flex;align-items:center;gap:8px">
    <el-switch
      v-model="settings.moduleRadiusIndependent"
      active-text="分别设置"
      inactive-text="统一"
      size="small"
    />
  </div>
</el-form-item>
<template v-if="settings.moduleRadiusIndependent">
  <div class="form-grid">
    <el-form-item label="左上圆角">
      <el-input-number v-model="settings.moduleRadiusTopLeft" :min="0" :step="2" controls-position="right" />
    </el-form-item>
    <el-form-item label="右上圆角">
      <el-input-number v-model="settings.moduleRadiusTopRight" :min="0" :step="2" controls-position="right" />
    </el-form-item>
    <el-form-item label="右下圆角">
      <el-input-number v-model="settings.moduleRadiusBottomRight" :min="0" :step="2" controls-position="right" />
    </el-form-item>
    <el-form-item label="左下圆角">
      <el-input-number v-model="settings.moduleRadiusBottomLeft" :min="0" :step="2" controls-position="right" />
    </el-form-item>
  </div>
</template>
<template v-else>
  <el-form-item label="圆角大小">
    <el-input-number v-model="settings.moduleRadius" :min="0" :step="2" controls-position="right" />
  </el-form-item>
</template>
```

在模块边框之后添加斜切配置：
```html
<el-form-item label="模块斜切">
  <el-switch v-model="settings.moduleChamferEnabled" active-text="开启" inactive-text="关闭" />
</el-form-item>
<template v-if="settings.moduleChamferEnabled">
  <el-form-item label="斜切角选择">
    <el-checkbox-group v-model="settings.moduleChamferCorners">
      <el-checkbox label="topLeft">左上</el-checkbox>
      <el-checkbox label="topRight">右上</el-checkbox>
      <el-checkbox label="bottomRight">右下</el-checkbox>
      <el-checkbox label="bottomLeft">左下</el-checkbox>
    </el-checkbox-group>
  </el-form-item>
  <el-form-item label="斜切距离">
    <el-input-number v-model="settings.moduleChamferDistance" :min="0" :step="2" controls-position="right" />
  </el-form-item>
</template>
```

- [ ] **Step 5: 更新 canvasRenderer 测试**

在 [test/utils/canvasRenderer.test.ts](test/utils/canvasRenderer.test.ts) 中，更新模块背景和边框的测试用例，覆盖四角独立圆角和 chamfer 的情况。

- [ ] **Step 6: 运行测试**

```bash
npm run test
```
Expected: 所有测试通过。

---

### Task 6: 文本框

**Files:**
- Create: `src/types/textBox.ts`
- Modify: `src/types/workspace.ts` (LongImageLayout, WorkspaceConfigFile)
- Modify: `src/stores/workspace.ts` (文本框状态管理)
- Modify: `src/utils/canvasRenderer.ts` (绘制文本)
- Modify: `src/utils/configFile.ts` (导出/导入文本框)
- Modify: `src/App.vue` (文本框管理 UI)
- Create: `test/utils/textBox.test.ts`

- [ ] **Step 1: 创建文本框类型定义**

创建 [src/types/textBox.ts](src/types/textBox.ts)：

```ts
export interface TextBoxStyle {
  fontFamily: string
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  textAlign: 'left' | 'center' | 'right'
}

export interface TextBox {
  id: string
  text: string
  x: number  // absolute position in layout coordinates
  y: number
  width: number
  height: number
  style: TextBoxStyle
}

export function createDefaultTextBoxStyle(): TextBoxStyle {
  return {
    fontFamily: 'sans-serif',
    fontSize: 24,
    color: '#20242a',
    bold: false,
    italic: false,
    textAlign: 'left',
  }
}

export function generateTextBoxId(): string {
  return `text-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}
```

- [ ] **Step 2: 在 WorkspaceSettings 和 LongImageLayout 中添加文本框**

在 [src/types/workspace.ts](src/types/workspace.ts) 的 `LongImageLayout` 中添加：
```ts
textBoxes: TextBox[]
```

导入 `TextBox`：
```ts
import type { TextBox } from './textBox'
```

在 `WorkspaceConfigFile`（第 228-235 行）中，考虑兼容性：文本框不写入 `WorkspaceSettings`（因为它们不是"设置"而是内容），而是作为 `WorkspaceConfigFile` 的顶层字段：
```ts
export interface WorkspaceConfigFile {
  version: 1
  exportedAt: string
  headerImage: ConfigImagePayload
  footerImage: ConfigImagePayload
  moduleHeaderDecorationImage: ConfigImagePayload | null
  settings: WorkspaceSettings
  textBoxes?: ConfigTextBoxPayload[] // 新增，可选兼容
}

export interface ConfigTextBoxPayload {
  text: string
  x: number
  y: number
  width: number
  height: number
  style: TextBoxStyle
  anchor: 'header' | 'footer' // 相对于头图还是尾图定位
}
```

- [ ] **Step 3: 在 store 中添加文本框状态管理**

在 [src/stores/workspace.ts](src/stores/workspace.ts) 中：

```ts
import { createDefaultTextBoxStyle, generateTextBoxId, type TextBox } from '../types/textBox'

// 添加 ref
const textBoxes = ref<TextBox[]>([])

// 添加方法
function addTextBox(x: number, y: number, width: number, height: number) {
  textBoxes.value = [
    ...textBoxes.value,
    {
      id: generateTextBoxId(),
      text: '',
      x,
      y,
      width,
      height,
      style: createDefaultTextBoxStyle(),
    },
  ]
  pushUndoSnapshot()
}

function updateTextBox(id: string, patch: Partial<TextBox>) {
  textBoxes.value = textBoxes.value.map(tb => tb.id === id ? { ...tb, ...patch } : tb)
}

function removeTextBox(id: string) {
  pushUndoSnapshot()
  textBoxes.value = textBoxes.value.filter(tb => tb.id !== id)
}

function getTextBoxes() {
  return textBoxes.value
}
```

更新 `longImageLayout` computed（第 99-107 行），添加 `textBoxes`：
```ts
const longImageLayout = computed(() =>
  computeLongImageLayout({
    settings: appliedSettings,
    modules: appliedModules.value,
    headerImage: headerImage.value,
    footerImage: footerImage.value,
    decorationImage: appliedModuleDecorationImage.value,
    textBoxes: textBoxes.value,
  }),
)
```

在 return 中暴露：
```ts
textBoxes,
addTextBox,
updateTextBox,
removeTextBox,
```

更新 [src/utils/layout.ts](src/utils/layout.ts) 的 `ComputeLongImageLayoutInput` 接口和 `computeLongImageLayout` 函数，添加 `textBoxes`：
```ts
export interface ComputeLongImageLayoutInput {
  settings: WorkspaceSettings
  modules: ModuleItem[]
  headerImage: TemplateImage | null
  footerImage: TemplateImage | null
  decorationImage: DecorationImage | null
  textBoxes: TextBox[]
}
```

在 `computeLongImageLayout` 的返回值中添加：
```ts
textBoxes: input.textBoxes,
```

- [ ] **Step 4: 在 canvasRenderer 中渲染文本框**

在 [src/utils/canvasRenderer.ts](src/utils/canvasRenderer.ts) 的 `renderLongImageToCanvas` 函数末尾（第 135 行 `options.onProgress?.(100, ...)` 之前），添加文本框渲染：

```ts
// Draw text boxes (on top of everything)
for (const textBox of layout.textBoxes) {
  if (!textBox.text.trim()) continue
  drawTextBox(context, textBox)
}
```

添加 `drawTextBox` 函数：
```ts
function drawTextBox(context: CanvasRenderingContext2D, textBox: TextBox) {
  const { x, y, width, height, text, style } = textBox

  context.save()
  context.fillStyle = style.color
  const fontWeight = style.bold ? '700' : '400'
  const fontStyle = style.italic ? 'italic' : 'normal'
  const fontFamily = quoteCanvasFontFamily(style.fontFamily)
  context.font = `${fontStyle} ${fontWeight} ${style.fontSize}px ${fontFamily}`

  let textX: number
  if (style.textAlign === 'center') {
    context.textAlign = 'center'
    textX = x + width / 2
  } else if (style.textAlign === 'right') {
    context.textAlign = 'right'
    textX = x + width
  } else {
    context.textAlign = 'left'
    textX = x
  }

  context.textBaseline = 'top'
  context.fillText(text, textX, y, width)
  context.restore()
}
```

- [ ] **Step 5: 更新 configFile.ts 支持文本框导入导出**

在 [src/utils/configFile.ts](src/utils/configFile.ts) 中：

导出时，`exportWorkspaceConfig`（在 store 中）需要收集头尾图上的文本框并序列化。

在 store 的 `exportWorkspaceConfig` 方法中（第 335-369 行），添加文本框收集逻辑：
```ts
// 在 config 对象构建前
const headerTextBoxes: ConfigTextBoxPayload[] = []
const footerTextBoxes: ConfigTextBoxPayload[] = []

if (headerImage.value) {
  const hRect = headerImage.value
  for (const tb of textBoxes.value) {
    if (tb.x >= 0 && tb.x + tb.width <= longImageLayout.value.width &&
        tb.y >= 0 && tb.y <= (longImageLayout.value.header?.rect.height ?? 0)) {
      headerTextBoxes.push({
        text: tb.text,
        x: tb.x,
        y: tb.y,
        width: tb.width,
        height: tb.height,
        style: tb.style,
        anchor: 'header',
      })
    }
  }
}

if (footerImage.value && layout.footer) {
  const fRect = layout.footer.rect
  for (const tb of textBoxes.value) {
    if (tb.x >= fRect.x && tb.x + tb.width <= fRect.x + fRect.width &&
        tb.y >= fRect.y && tb.y + tb.height <= fRect.y + fRect.height) {
      footerTextBoxes.push({
        text: tb.text,
        x: tb.x - fRect.x, // relative to footer
        y: tb.y - fRect.y,
        width: tb.width,
        height: tb.height,
        style: tb.style,
        anchor: 'footer',
      })
    }
  }
}

const config: WorkspaceConfigFile = {
  version: 1,
  exportedAt: new Date().toISOString(),
  headerImage: await templateImageToConfigPayload(headerImage.value),
  footerImage: await templateImageToConfigPayload(footerImage.value),
  moduleHeaderDecorationImage: ...,
  settings: exportedSettings,
  textBoxes: [...headerTextBoxes, ...footerTextBoxes],
}
```

导入时，在 `validateWorkspaceConfigFile` 中（第 66-97 行），解析 `textBoxes` 字段并恢复文本框（需要为每个文本框生成新 ID 并加上偏移）。

- [ ] **Step 6: 在 App.vue 中添加文本框管理 UI**

在 workspace 区域（预览区上方或下方）添加文本框工具栏。在 workspace-toolbar 中添加：
```html
<el-button :icon="Edit" @click="addTextBoxAtCenter">添加文本框</el-button>
```

在 script 中添加：
```ts
function addTextBoxAtCenter() {
  const x = estimatedCanvasWidth.value * 0.25
  const y = 100
  store.addTextBox(x, y, 200, 60)
}
```

在预览区 canvas 上方覆盖一个透明层允许点击放置文本框（简化方案：在 toolbar 添加按钮，文字在配置面板的属性区域编辑）。

在左侧配置面板中添加"文本框管理"section（在导出 section 之前或之后）：
```html
<section v-if="store.textBoxes.length > 0" class="section-block">
  <div class="section-title">
    <el-icon><Edit /></el-icon>
    <h2>文本框 ({{ store.textBoxes.length }})</h2>
  </div>
  <div v-for="tb in store.textBoxes" :key="tb.id" class="text-box-editor">
    <el-form label-position="top">
      <el-form-item label="文字内容">
        <el-input v-model="tb.text" type="textarea" :rows="2" />
      </el-form-item>
      <div class="form-grid">
        <el-form-item label="X">
          <el-input-number v-model="tb.x" :min="0" controls-position="right" />
        </el-form-item>
        <el-form-item label="Y">
          <el-input-number v-model="tb.y" :min="0" controls-position="right" />
        </el-form-item>
        <el-form-item label="宽度">
          <el-input-number v-model="tb.width" :min="10" controls-position="right" />
        </el-form-item>
        <el-form-item label="高度">
          <el-input-number v-model="tb.height" :min="10" controls-position="right" />
        </el-form-item>
      </div>
      <el-form-item label="字号">
        <el-input-number v-model="tb.style.fontSize" :min="8" :max="200" controls-position="right" />
      </el-form-item>
      <el-form-item label="颜色">
        <el-color-picker v-model="tb.style.color" />
      </el-form-item>
      <div style="display:flex;gap:8px;align-items:center">
        <el-checkbox v-model="tb.style.bold">加粗</el-checkbox>
        <el-checkbox v-model="tb.style.italic">斜体</el-checkbox>
      </div>
      <el-form-item label="对齐">
        <el-radio-group v-model="tb.style.textAlign">
          <el-radio value="left">左</el-radio>
          <el-radio value="center">中</el-radio>
          <el-radio value="right">右</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-button type="danger" plain :icon="Delete" @click="store.removeTextBox(tb.id)">
        删除文本框
      </el-button>
    </el-form>
  </div>
</section>
```

- [ ] **Step 7: 运行测试并验证**

```bash
npm run test
```
Expected: 所有测试通过。

---

### Task 7: 字体管理入口迁移到右上角

**Files:**
- Modify: `src/App.vue` (UI 重构)
- Modify: `src/style.css` (新增样式)

- [ ] **Step 1: 在工具栏右上角添加字体管理入口**

在 [src/App.vue](src/App.vue) 的 workspace-toolbar 区域（toolbar-actions div 中），添加字体管理按钮：
```html
<el-badge :value="localTitleFonts.length" :hidden="localTitleFonts.length === 0">
  <el-button :icon="Setting" @click="openFontManagerDialog">管理字体</el-button>
</el-badge>
```

- [ ] **Step 2: 从标题配置中移除"管理字体"按钮**

在 [src/App.vue](src/App.vue) 的标题配置 section 中（第 1282-1293 行），将：
```html
<el-select v-model="selectedTitleFontId" filterable>
  ...
</el-select>
<el-button :icon="Setting" @click="openFontManagerDialog">管理字体</el-button>
```
改为只保留 select，移除按钮：
```html
<el-select v-model="selectedTitleFontId" filterable>
  ...
</el-select>
```

如果将来文本框也使用字体选择器，也应从统一入口管理。文本框的字体选择复用 `titleFontOptions` 或者提供独立的 computed。

- [ ] **Step 3: 调整样式**

在 [src/style.css](src/style.css) 中，移除 `.title-font-field` 中的 `grid-template-columns: minmax(0, 1fr) auto;` 改为 `grid-template-columns: 1fr;`（因为不再需要按钮列）。

- [ ] **Step 4: 运行测试**

```bash
npm run test
```

---

### Task 8: 提高预览精度 + Ctrl 缩放

**Files:**
- Modify: `src/utils/canvasRenderer.ts` (pixelRatio 渲染)
- Modify: `src/App.vue` (预览精度 + Ctrl 缩放)

- [ ] **Step 1: 提高预览渲染精度**

在 [src/App.vue](src/App.vue) 的 `renderPreview` 函数中（第 677-706 行），`renderLongImageToCanvas` 调用没有传入 `pixelRatio` 参数。默认使用 1，导致在高 DPI 屏幕上模糊。

修改为使用 `window.devicePixelRatio || 1`：
```ts
await renderLongImageToCanvas(previewCanvas.value, longImageLayout.value, appliedSettings.value, {
  signal: controller.signal,
  batchSize: 8,
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2), // cap at 2x for performance
  onProgress: (percent, message) => store.updateRenderProgress(percent, message),
})
```

注意 `canvasElementStyle`（第 259-263 行）中 canvas 的 CSS 宽高已经是布局宽高，加上 `transform: scale(previewScale)`。使用 `pixelRatio` > 1 后，canvas 的实际像素是 `layout * pixelRatio`，但 CSS 仍然是 `layout` 尺寸。需要确保 CSS 尺寸反映的是逻辑尺寸。当前的 `canvasElementStyle` 直接设置 CSS 宽高为布局尺寸，配合 CSS transform scale，这是正确的——高 DPI canvas 尺寸通过 `pixelRatio` 参数处理后由 renderer 内部设置。

- [ ] **Step 2: 实现 Ctrl+滚轮缩放**

在 [src/App.vue](src/App.vue) 的 `onMounted` 中添加滚轮事件监听，并在 `onBeforeUnmount` 中移除：

```ts
function handlePreviewWheel(event: WheelEvent) {
  if (!event.ctrlKey) return
  event.preventDefault()
  const delta = -Math.sign(event.deltaY) * 0.05
  previewScale.value = Math.max(0.1, Math.min(5, previewScale.value + delta))
}

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentMouseDown)
  document.addEventListener('keydown', handleDocumentKeydown)
  // Use the preview stage as the wheel target
  const stage = document.querySelector('.preview-stage')
  stage?.addEventListener('wheel', handlePreviewWheel, { passive: false })
  void loadLocalTitleFonts()
})

onBeforeUnmount(() => {
  activeRenderController?.abort()
  activeExportController.value?.abort()
  document.removeEventListener('mousedown', handleDocumentMouseDown)
  document.removeEventListener('keydown', handleDocumentKeydown)
  const stage = document.querySelector('.preview-stage')
  stage?.removeEventListener('wheel', handlePreviewWheel)
})
```

- [ ] **Step 3: 实现 Ctrl+加号/减号缩放**

在 `handleDocumentKeydown` 中添加：
```ts
if (event.ctrlKey && !event.shiftKey && !event.metaKey) {
  if (event.key === '=' || event.key === '+') {
    event.preventDefault()
    previewScale.value = Math.min(5, previewScale.value + 0.1)
    return
  }
  if (event.key === '-') {
    event.preventDefault()
    previewScale.value = Math.max(0.1, previewScale.value - 0.1)
    return
  }
  if (event.key === '0') {
    event.preventDefault()
    previewScale.value = 1
    return
  }
}
```

- [ ] **Step 4: 更新缩放滑条范围**

在 [src/App.vue](src/App.vue) 模板中的 preview-zoom 区域（第 1576-1579 行），将滑条范围从 `:min="0.25" :max="1"` 改为：
```html
<el-slider v-model="previewScale" :min="0.1" :max="5" :step="0.05" />
```

并在滑条旁添加重置按钮：
```html
<el-button :icon="Refresh" size="small" @click="previewScale = 1" :disabled="previewScale === 1">100%</el-button>
```

- [ ] **Step 5: 运行测试**

```bash
npm run test
```

---

### Task 9: 滑动条替代数值输入

**Files:**
- Modify: `src/App.vue` (所有 el-input-number → el-slider)

- [ ] **Step 1: 排查并替换所有适合改为滑动条的数值输入**

在 [src/App.vue](src/App.vue) 中，将以下 `el-input-number` 改为 `el-slider`（保留 `show-input` 属性以允许精确输入）：

**页面配置 section：**
```html
<!-- 页面左边距：min 0, max 200 -->
<el-slider v-model="settings.padding.left" :min="0" :max="200" :step="4" show-input />
<!-- 页面右边距：同上 -->
<el-slider v-model="settings.padding.right" :min="0" :max="200" :step="4" show-input />
```

**模块配置 section：**
```html
<!-- 头图与模块间距: 0-200 -->
<el-slider v-model="settings.headerModuleGap" :min="0" :max="200" :step="4" show-input />
<!-- 模块与尾图间距 -->
<el-slider v-model="settings.moduleFooterGap" :min="0" :max="200" :step="4" show-input />
<!-- 模块间距 -->
<el-slider v-model="settings.moduleGap" :min="0" :max="200" :step="4" show-input />
<!-- 模块圆角 -->
<el-slider v-model="settings.moduleRadius" :min="0" :max="120" :step="2" show-input />
```

**模块内边距：**
```html
<!-- 四个内边距 0-200 -->
<el-slider v-model="settings.modulePadding.top" :min="0" :max="200" :step="4" show-input />
<el-slider v-model="settings.modulePadding.right" :min="0" :max="200" :step="4" show-input />
<el-slider v-model="settings.modulePadding.bottom" :min="0" :max="200" :step="4" show-input />
<el-slider v-model="settings.modulePadding.left" :min="0" :max="200" :step="4" show-input />
```

**尾部内边距：**
```html
<!-- 四个内边距 0-200 -->
<el-slider v-model="settings.footerPadding.top" :min="0" :max="200" :step="4" show-input />
<el-slider v-model="settings.footerPadding.right" :min="0" :max="200" :step="4" show-input />
<el-slider v-model="settings.footerPadding.bottom" :min="0" :max="200" :step="4" show-input />
<el-slider v-model="settings.footerPadding.left" :min="0" :max="200" :step="4" show-input />
```

**边框宽度：**
```html
<el-slider v-model="settings.moduleBorderWidth" :min="0" :max="40" :step="1" show-input />
```

**标题配置：**
```html
<!-- 标题高度 32-200 -->
<el-slider v-model="settings.titleHeight" :min="32" :max="200" :step="4" show-input />
<!-- 标题圆角 0-120 -->
<el-slider v-model="settings.titleRadius" :min="0" :max="120" :step="2" show-input />
<!-- 标题字号 12-120 -->
<el-slider v-model="settings.titleFontSize" :min="12" :max="120" :step="1" show-input />
```

**图片配置：**
```html
<!-- 列数保留 input-number（1-6 不连续） -->
<!-- 图片宽度 120-1200 -->
<el-slider v-model="settings.imageWidth" :min="120" :max="1200" :step="20" show-input />
<!-- 图片间距 0-100 -->
<el-slider v-model="settings.imageGap" :min="0" :max="100" :step="2" show-input />
<!-- 图片圆角 0-80 -->
<el-slider v-model="settings.imageRadius" :min="0" :max="80" :step="2" show-input />
```

**导出：**
```html
<!-- 自定义倍率 -->
<el-slider v-model="settings.exportPixelRatio" :min="0.5" :max="4" :step="0.1" show-input />
<!-- JPG 质量 -->
<el-slider v-model="settings.jpegQuality" :min="0.6" :max="1" :step="0.01" :precision="2" show-input />
<!-- 目标体积 -->
<el-slider v-model="settings.targetFileSizeMb" :min="1" :max="200" :step="1" show-input />
```

**过渡高度：**
```html
<el-slider v-model="settings.headerTransitionHeight" :min="8" :max="20" :step="2" show-input />
<el-slider v-model="settings.footerTransitionHeight" :min="10" :max="100" :step="8" show-input />
```

- [ ] **Step 2: 确保滑动条样式合适**

在 [src/style.css](src/style.css) 中添加滑动条相关样式（form-grid 中 slider 的宽度适配）：
```css
.settings-form .el-slider {
  --el-slider-main-bg-color: #1f5f99;
}
```

- [ ] **Step 3: 运行全部测试并构建**

```bash
npm run test
npm run build
npm run build:single
```
Expected: 全部通过。

---

## 集成验证

完成所有 9 个 Task 后，执行完整的集成验证：

```bash
npm run test
npm run build
npm run build:single
npm run desktop:build
```

确认：
- 尾图缩放配置生效
- 配置修改实时更新预览
- Ctrl+Z 撤回在非输入框焦点时正常工作，输入框焦点时不干扰
- 照片边框正确渲染和导出
- 模块四角独立圆角 + chamfer 正确渲染
- 文本框可添加/编辑/删除，导出配置含头尾图文本框
- 字体管理入口在右上角
- 预览精度有提升，Ctrl+滚轮/+/-/0 缩放正常
- 滑动条替代了数值输入

---

## 文件改动汇总

| 文件 | 操作 | 涉及 Task |
|------|------|-----------|
| `src/types/workspace.ts` | 修改 | 1, 4, 5, 6 |
| `src/types/textBox.ts` | 新建 | 6 |
| `src/utils/settings.ts` | 修改 | 1, 2, 4, 5 |
| `src/utils/layout.ts` | 修改 | 1, 4, 6 |
| `src/utils/canvasRenderer.ts` | 修改 | 4, 5, 6, 8 |
| `src/utils/undoStack.ts` | 新建 | 3 |
| `src/utils/configFile.ts` | 修改 | 6 |
| `src/stores/workspace.ts` | 修改 | 2, 3, 6 |
| `src/App.vue` | 修改 | 1, 2, 3, 4, 5, 6, 7, 8, 9 |
| `src/style.css` | 修改 | 7, 9 |
| `test/utils/undoStack.test.ts` | 新建 | 3 |
| `test/utils/canvasRenderer.test.ts` | 修改 | 5 |
| `test/stores/workspace.test.ts` | 修改 | 2 |
| `test/utils/layout.test.ts` | 修改 | 1, 4 |
