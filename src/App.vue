<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import {
  ArrowDown,
  ArrowUp,
  Box,
  Delete,
  Document,
  Download,
  FolderOpened,
  Histogram,
  MagicStick,
  Picture,
  Plus,
  Refresh,
  Setting,
  UploadFilled,
  View,
} from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { useWorkspaceStore } from './stores/workspace'
import { assessCanvasExportRisk, exportCanvasToFile, resolveHighQualityExportPixelRatio } from './utils/canvasExport'
import { renderLongImageToCanvas } from './utils/canvasRenderer'
import { getSupportedArchiveFormatLabel, supportedArchiveAccept } from './utils/fileImport'
import { formatPsbParseError, isTauriDesktopRuntime } from './utils/psbImport'
import { derivePsbTemplateConfigPatch, matchPsbTemplateLayers } from './utils/psbTemplate'
import { BUILT_IN_TITLE_FONT_FAMILIES } from './types/workspace'
import {
  DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG,
  type PsbCornerRadius,
  type PsbLayerNode,
  type PsbParseErrorDto,
  type PsbTemplateLayerMatch,
  type PsbTemplateLayerNameConfig,
  type PsbTemplateLayerRole,
} from './types/psb'
import type { ImportSlot, RowCropRatioRule } from './types/workspace'

const store = useWorkspaceStore()
const {
  appliedSettings,
  assetStats,
  errors,
  estimatedCanvasWidth,
  estimatedCanvasHeight,
  estimatedLayoutRows,
  imageCount,
  imports,
  longImageLayout,
  moduleCount,
  modules,
  moduleDecorationImage,
  progress,
  psbImport,
  renderRevision,
  settings,
  hasPendingSettings,
} = storeToRefs(store)

interface PsbLayerTreeNode extends PsbLayerNode {
  label: string
}

interface PsbLayerContextMenuState {
  visible: boolean
  x: number
  y: number
  layer: PsbLayerNode | null
}

const importCards: Array<{
  slot: ImportSlot
  title: string
  description: string
  accept?: string
  directory?: boolean
}> = [
  {
    slot: 'header',
    title: '头部模板',
    description: '导入长图顶部固定模板图',
    accept: 'image/*',
  },
  {
    slot: 'footer',
    title: '尾部模板',
    description: '导入长图底部固定模板图',
    accept: 'image/*',
  },
  {
    slot: 'assetsFolder',
    title: '素材文件夹',
    description: '按模块文件夹组织活动图片',
    accept: 'image/*',
    directory: true,
  },
  {
    slot: 'assetsArchive',
    title: '素材压缩包',
    description: `支持 ${getSupportedArchiveFormatLabel()}`,
    accept: supportedArchiveAccept,
  },
  {
    slot: 'config',
    title: '历史配置',
    description: '可选，恢复头尾图和样式配置',
    accept: '.json,application/json',
  },
]

const formatLabel = computed(() => settings.value.exportFormat.toUpperCase())
const appliedFormatLabel = computed(() => appliedSettings.value.exportFormat.toUpperCase())
const estimatedMegaPixels = computed(() =>
  assetStats.value ? (assetStats.value.estimatedPixels / 1_000_000).toFixed(2) : '0.00',
)
const titleFontOptions = BUILT_IN_TITLE_FONT_FAMILIES
const moduleBorderStyleOptions = [
  { label: '实线', value: 'solid' },
  { label: '虚线', value: 'dashed' },
  { label: '点线', value: 'dotted' },
  { label: '无边框', value: 'none' },
]
const rowCropPanelOpen = ref(false)
const rowCropRuleCount = computed(() => settings.value.rowCropRatios.length)
const previewScale = ref(0.58)
const previewCanvas = ref<HTMLCanvasElement | null>(null)
const isExporting = ref(false)
const isConfigExporting = ref(false)
const isPsbTemplateDialogOpen = ref(false)
const isPsbTemplateGenerating = ref(false)
const psbTemplateLayerNames = ref<PsbTemplateLayerNameConfig>({
  ...DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG,
})
const psbLayerContextMenu = ref<PsbLayerContextMenuState>({
  visible: false,
  x: 0,
  y: 0,
  layer: null,
})
const hasRenderablePreview = computed(() => estimatedCanvasWidth.value > 0 && estimatedCanvasHeight.value > 0)
const canUsePsbImport = computed(() => isTauriDesktopRuntime())
const psbLayerTree = computed<PsbLayerTreeNode[]>(() => toPsbLayerTree(psbImport.value.result?.layers ?? []))
const psbLayerTotal = computed(() => countPsbLayers(psbImport.value.result?.layers ?? []))
const psbMaxDepth = computed(() => getPsbLayerMaxDepth(psbImport.value.result?.layers ?? []))
const psbTopLayerCount = computed(() => psbImport.value.result?.layers.length ?? 0)
const psbSourceName = computed(() => getPathFileName(psbImport.value.sourcePath || psbImport.value.result?.source.path || ''))
const psbFormattedFileSize = computed(() =>
  psbImport.value.result ? formatFileSize(psbImport.value.result.source.fileSize) : '0 B',
)
const psbTemplateMatches = computed<PsbTemplateLayerMatch[]>(() =>
  psbImport.value.result ? matchPsbTemplateLayers(psbImport.value.result.layers, psbTemplateLayerNames.value) : [],
)
const psbTemplateMatchedCount = computed(() => psbTemplateMatches.value.filter((match) => match.matched).length)
const psbTemplateCanGenerate = computed(
  () => psbImport.value.status === 'ready' && Boolean(psbImport.value.result && psbImport.value.sourcePath),
)
const psbLayerContextMenuStyle = computed(() => ({
  left: `${psbLayerContextMenu.value.x}px`,
  top: `${psbLayerContextMenu.value.y}px`,
}))
const canvasViewportStyle = computed(() => ({
  width: `${Math.max(1, estimatedCanvasWidth.value * previewScale.value)}px`,
  height: `${Math.max(1, estimatedCanvasHeight.value * previewScale.value)}px`,
}))
const canvasElementStyle = computed(() => ({
  width: `${estimatedCanvasWidth.value}px`,
  height: `${estimatedCanvasHeight.value}px`,
  transform: `scale(${previewScale.value})`,
}))

let activeRenderController: AbortController | null = null
let renderSequence = 0

watch(
  () => [renderRevision.value, estimatedCanvasWidth.value, estimatedCanvasHeight.value, hasRenderablePreview.value] as const,
  () => {
    void renderPreview()
  },
  { flush: 'post' },
)

watch(isPsbTemplateDialogOpen, (isOpen) => {
  if (!isOpen) {
    closePsbLayerContextMenu()
  }
})

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentMouseDown)
  document.addEventListener('keydown', handleDocumentKeydown)
})

onBeforeUnmount(() => {
  activeRenderController?.abort()
  document.removeEventListener('mousedown', handleDocumentMouseDown)
  document.removeEventListener('keydown', handleDocumentKeydown)
})

async function handleFileChange(event: Event, slot: ImportSlot) {
  const input = event.target as HTMLInputElement
  try {
    await store.recordImport(slot, input.files)
  } finally {
    input.value = ''
  }
}

async function handleDecorationFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  try {
    await store.importModuleDecorationImage(input.files)
  } finally {
    input.value = ''
  }
}

async function handlePsbImport() {
  if (!canUsePsbImport.value) {
    ElMessage.warning('PSB/PSD 结构解析需要在桌面端使用')
    return
  }

  isPsbTemplateDialogOpen.value = true
}

async function selectPsbTemplateFile() {
  try {
    await store.importPsbFile()
    if (psbImport.value.status === 'ready') {
      ElMessage.success('PSB/PSD 结构解析完成')
    } else if (psbImport.value.status === 'error') {
      ElMessage.error(psbImport.value.error?.message || 'PSB/PSD 解析失败')
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PSB/PSD 解析失败'
    ElMessage.error(message)
  }
}

async function generatePsbTemplateConfig() {
  if (!psbTemplateCanGenerate.value || !psbImport.value.result) {
    ElMessage.warning('请先选择并解析 PSB/PSD 文件')
    return
  }

  try {
    isPsbTemplateGenerating.value = true
    const patch = await derivePsbTemplateConfigPatch({
      sourcePath: psbImport.value.sourcePath,
      parseResult: psbImport.value.result,
      matches: psbTemplateMatches.value,
    })
    await store.applyPsbTemplateConfigPatch(patch)
    isPsbTemplateDialogOpen.value = false
    ElMessage.success('PSB 模板配置已生成并应用')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PSB 模板配置生成失败'
    ElMessage.error(message)
  } finally {
    isPsbTemplateGenerating.value = false
  }
}

function getPsbTemplateRoleLabel(role: PsbTemplateLayerRole) {
  const labels: Record<PsbTemplateLayerRole, string> = {
    header: '头图',
    footer: '尾图',
    contentContainer: '内容区/模块容器',
    moduleBackground: '模块背景',
    moduleTitleDecoration: '模块标题饰图',
  }

  return labels[role]
}

function openPsbLayerContextMenu(event: MouseEvent, layer: PsbLayerNode) {
  const menuWidth = 168
  const menuHeight = 44
  const maxX = Math.max(8, window.innerWidth - menuWidth - 8)
  const maxY = Math.max(8, window.innerHeight - menuHeight - 8)

  psbLayerContextMenu.value = {
    visible: true,
    x: Math.max(8, Math.min(event.clientX, maxX)),
    y: Math.max(8, Math.min(event.clientY, maxY)),
    layer,
  }
}

function closePsbLayerContextMenu() {
  psbLayerContextMenu.value = {
    ...psbLayerContextMenu.value,
    visible: false,
    layer: null,
  }
}

async function copyPsbLayerNameFromMenu() {
  const layer = psbLayerContextMenu.value.layer
  if (!layer) {
    return
  }

  const layerName = getPsbLayerName(layer)
  try {
    await writeTextToClipboard(layerName)
    ElMessage.success(`已复制图层名称：${layerName}`)
  } catch {
    ElMessage.error('复制图层名称失败')
  } finally {
    closePsbLayerContextMenu()
  }
}

function getPsbLayerName(layer: PsbLayerNode) {
  return layer.name || layer.id
}

async function writeTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  document.body.removeChild(textarea)

  if (!copied) {
    throw new Error('Clipboard copy failed')
  }
}

function handleDocumentMouseDown(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.psb-layer-context-menu')) {
    return
  }

  closePsbLayerContextMenu()
}

function handleDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closePsbLayerContextMenu()
  }
}

function applySettings() {
  const willRefreshPreview = store.applySettings()
  ElMessage.success(willRefreshPreview ? '配置已应用到 Canvas 预览' : '配置已应用')
}

async function renderPreview() {
  activeRenderController?.abort()
  const controller = new AbortController()
  activeRenderController = controller
  const currentSequence = renderSequence + 1
  renderSequence = currentSequence
  await nextTick()

  if (!previewCanvas.value || !hasRenderablePreview.value) {
    return
  }

  try {
    store.updateRenderProgress(4, '正在初始化 Canvas 预览')
    await renderLongImageToCanvas(previewCanvas.value, longImageLayout.value, appliedSettings.value, {
      signal: controller.signal,
      batchSize: 8,
      onProgress: (percent, message) => store.updateRenderProgress(percent, message),
    })

    if (currentSequence === renderSequence && !controller.signal.aborted) {
      store.completeRender(`Canvas 预览已更新：${estimatedCanvasWidth.value} × ${estimatedCanvasHeight.value}px`)
    }
  } catch (error) {
    if (controller.signal.aborted) {
      return
    }
    store.failRender(error instanceof Error ? error.message : 'Canvas 预览渲染失败')
  }
}

function addRowCropRatioRule() {
  const usedRows = new Set(settings.value.rowCropRatios.map((rule) => rule.row))
  let nextRow = 1
  while (usedRows.has(nextRow)) {
    nextRow += 1
  }

  settings.value.rowCropRatios = normalizeRowCropRatioRules([
    ...settings.value.rowCropRatios,
    {
      row: nextRow,
      ratio: 1,
    },
  ])
  rowCropPanelOpen.value = true
}

function updateRowCropRatioRule(index: number, field: keyof RowCropRatioRule, value: number | undefined) {
  if (!Number.isFinite(value)) {
    return
  }

  const nextRules = settings.value.rowCropRatios.map((rule, ruleIndex) => {
    if (ruleIndex !== index) {
      return rule
    }

    return {
      ...rule,
      [field]: field === 'row' ? Math.max(1, Math.floor(Number(value))) : Math.max(0.1, Math.min(3, Number(value))),
    }
  })

  settings.value.rowCropRatios = normalizeRowCropRatioRules(nextRules)
}

function removeRowCropRatioRule(index: number) {
  settings.value.rowCropRatios = settings.value.rowCropRatios.filter((_, ruleIndex) => ruleIndex !== index)
}

function normalizeRowCropRatioRules(rules: RowCropRatioRule[]) {
  const normalizedRules = new Map<number, number>()

  for (const rule of rules) {
    if (Number.isInteger(rule.row) && rule.row >= 1 && Number.isFinite(rule.ratio) && rule.ratio >= 0.1 && rule.ratio <= 3) {
      normalizedRules.set(rule.row, rule.ratio)
    }
  }

  return Array.from(normalizedRules, ([row, ratio]) => ({ row, ratio })).sort((first, second) => first.row - second.row)
}

function toPsbLayerTree(layers: PsbLayerNode[]): PsbLayerTreeNode[] {
  return layers.map((layer) => ({
    ...layer,
    label: layer.name || layer.id,
    children: toPsbLayerTree(layer.children),
  }))
}

function countPsbLayers(layers: PsbLayerNode[]): number {
  return layers.reduce((total, layer) => total + 1 + countPsbLayers(layer.children), 0)
}

function getPsbLayerMaxDepth(layers: PsbLayerNode[], depth = 1): number {
  if (layers.length === 0) {
    return 0
  }

  return Math.max(...layers.map((layer) => Math.max(depth, getPsbLayerMaxDepth(layer.children, depth + 1))))
}

function formatFileSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) {
    return '0 B'
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let nextSize = size
  let unitIndex = 0
  while (nextSize >= 1024 && unitIndex < units.length - 1) {
    nextSize /= 1024
    unitIndex += 1
  }

  return `${nextSize.toFixed(unitIndex === 0 ? 0 : 2)} ${units[unitIndex]}`
}

function getPathFileName(path: string) {
  const segments = path.split(/[\\/]/).filter(Boolean)
  return segments.at(-1) ?? ''
}

function formatLayerBounds(layer: PsbLayerNode) {
  const width = Math.max(0, layer.bbox.right - layer.bbox.left)
  const height = Math.max(0, layer.bbox.bottom - layer.bbox.top)
  return `${width} × ${height} @ ${layer.bbox.left}, ${layer.bbox.top}`
}

function formatOpacity(opacity: number) {
  return `${Math.round((Math.max(0, Math.min(255, opacity)) / 255) * 100)}%`
}

function formatLayerColor(layer: PsbLayerNode) {
  return layer.colors.label || layer.colors.fill?.hex || layer.colors.stroke?.hex || layer.colors.text?.hex || ''
}

function formatCornerRadius(cornerRadius: PsbCornerRadius | null) {
  if (cornerRadius === null) {
    return ''
  }

  if (typeof cornerRadius === 'number') {
    return `${cornerRadius}px`
  }

  return `${cornerRadius.topLeft}/${cornerRadius.topRight}/${cornerRadius.bottomRight}/${cornerRadius.bottomLeft}px`
}

function formatPsbIssue(issue: PsbParseErrorDto) {
  return formatPsbParseError(issue)
}

async function exportLongImage() {
  if (isExporting.value) {
    return
  }

  if (!hasRenderablePreview.value) {
    ElMessage.warning('请先导入头尾模板和素材，生成预览后再导出')
    return
  }

  const exportCanvas = document.createElement('canvas')

  try {
    isExporting.value = true
    const exportPixelRatio = resolveHighQualityExportPixelRatio(longImageLayout.value)
    exportCanvas.width = Math.max(1, Math.ceil(longImageLayout.value.width * exportPixelRatio))
    exportCanvas.height = Math.max(1, Math.ceil(longImageLayout.value.height * exportPixelRatio))

    const initialRisk = assessCanvasExportRisk(exportCanvas)
    if (initialRisk.level === 'blocked') {
      store.failRender(initialRisk.message)
      ElMessage.error(initialRisk.message)
      return
    }

    store.updateRenderProgress(8, `正在准备 ${exportPixelRatio}× 高清导出画布`)
    await renderLongImageToCanvas(exportCanvas, longImageLayout.value, appliedSettings.value, {
      pixelRatio: exportPixelRatio,
      batchSize: 10,
      onProgress: (percent, message) => store.updateRenderProgress(Math.min(88, percent), message),
    })

    const risk = assessCanvasExportRisk(exportCanvas)
    if (risk.level === 'blocked') {
      store.failRender(risk.message)
      ElMessage.error(risk.message)
      return
    }

    if (risk.level === 'warning') {
      ElMessage.warning(risk.message)
    }

    store.updateRenderProgress(92, `正在生成 ${appliedSettings.value.exportFormat.toUpperCase()} 文件`)
    const result = await exportCanvasToFile(exportCanvas, {
      format: appliedSettings.value.exportFormat,
      fileName: appliedSettings.value.exportFileName,
    })
    if (result.cancelled) {
      store.completeRender('已取消导出')
      return
    }

    const fileSize = (result.size / 1024 / 1024).toFixed(2)
    store.completeRender(`导出完成：${result.fileName}（${fileSize} MB）`)
    ElMessage.success(`已导出 ${result.fileName}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : '长图导出失败'
    store.failRender(message)
    ElMessage.error(message)
  } finally {
    exportCanvas.width = 1
    exportCanvas.height = 1
    isExporting.value = false
  }
}

async function exportConfigFile() {
  if (isConfigExporting.value) {
    return
  }

  try {
    isConfigExporting.value = true
    const result = await store.exportWorkspaceConfig()
    if (result?.cancelled) {
      return
    }

    ElMessage.success('配置文件已导出')
  } catch (error) {
    const message = error instanceof Error ? error.message : '配置文件导出失败'
    store.failRender(message)
    ElMessage.error(message)
  } finally {
    isConfigExporting.value = false
  }
}
</script>

<template>
  <el-config-provider size="default">
    <main class="app-shell">
      <aside class="control-panel" aria-label="长图配置面板">
        <section class="panel-header">
          <div>
            <p class="eyebrow">Long Image Tool</p>
            <h1>长图处理工具</h1>
          </div>
        </section>

        <el-scrollbar class="panel-scroll" height="100%">
          <section class="section-block">
            <div class="section-title">
              <el-icon><UploadFilled /></el-icon>
              <h2>导入</h2>
            </div>
            <div class="import-grid">
              <label
                v-for="item in importCards"
                :key="item.slot"
                class="import-card"
                :class="{ 'is-ready': imports[item.slot] }"
              >
                <input
                  class="sr-only"
                  type="file"
                  :accept="item.accept"
                  :multiple="item.slot === 'assetsFolder'"
                  :webkitdirectory="item.directory ? '' : undefined"
                  @change="handleFileChange($event, item.slot)"
                />
                <span class="import-card__icon">
                  <el-icon v-if="item.slot === 'assetsFolder'"><FolderOpened /></el-icon>
                  <el-icon v-else-if="item.slot === 'assetsArchive'"><Box /></el-icon>
                  <el-icon v-else><Picture /></el-icon>
                </span>
                <span>
                  <strong>{{ item.title }}</strong>
                  <small>{{ imports[item.slot]?.name || item.description }}</small>
                </span>
              </label>
            </div>
            <el-alert
              v-if="errors.length > 0"
              class="inline-alert"
              type="warning"
              :closable="false"
              show-icon
              :title="errors[0]"
            />
          </section>

          <section class="section-block psb-section">
            <div class="section-title">
              <el-icon><Document /></el-icon>
              <h2>PSB 解析</h2>
            </div>
            <button
              class="psb-import-card"
              :class="{ 'is-ready': psbImport.status === 'ready', 'is-error': psbImport.status === 'error' }"
              type="button"
              :disabled="!canUsePsbImport"
              @click="handlePsbImport"
            >
              <span class="import-card__icon">
                <el-icon><Document /></el-icon>
              </span>
              <span>
                <strong>PSB 模板配置</strong>
                <small>{{ psbSourceName || (canUsePsbImport ? '打开弹窗生成长图配置' : '桌面端可用') }}</small>
              </span>
              <el-icon v-if="psbImport.isParsing" class="psb-import-card__status"><Refresh /></el-icon>
            </button>
            <p class="psb-boundary">配置生成会直接应用可解析字段，未命中的字段保留当前值。</p>

            <el-alert
              v-if="psbImport.error"
              class="inline-alert"
              type="error"
              :closable="false"
              show-icon
              :title="formatPsbIssue(psbImport.error)"
            />
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Histogram /></el-icon>
              <h2>导入统计</h2>
            </div>
            <div class="stats-list">
              <span>总文件 <strong>{{ assetStats?.totalFiles ?? 0 }}</strong></span>
              <span>有效图片 <strong>{{ assetStats?.imageFiles ?? 0 }}</strong></span>
              <span>已忽略 <strong>{{ assetStats?.ignoredFiles ?? 0 }}</strong></span>
              <span>估算像素 <strong>{{ estimatedMegaPixels }} MP</strong></span>
            </div>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><FolderOpened /></el-icon>
              <h2>模块管理</h2>
            </div>
            <div v-if="modules.length > 0" class="module-list">
              <div v-for="moduleItem in modules" :key="moduleItem.id" class="module-editor">
                <div class="module-editor__order">
                  <el-form label-position="top">
                    <el-form-item label="顺序">
                      <el-input-number
                        :model-value="moduleItem.order"
                        :min="1"
                        :max="modules.length"
                        controls-position="right"
                        @change="(value) => store.updateModuleOrder(moduleItem.id, Number(value))"
                      />
                    </el-form-item>
                  </el-form>
                </div>
                <div class="module-editor__main">
                  <el-form label-position="top">
                    <el-form-item label="模块名称">
                      <el-input
                        :model-value="moduleItem.title"
                        :placeholder="moduleItem.sourceName"
                        @input="(value) => store.updateModuleTitle(moduleItem.id, value)"
                      />
                    </el-form-item>
                  </el-form>
                  <p>{{ moduleItem.sourceName }} · {{ moduleItem.images.length }} 张图片 · 图片顺序按文件名自动排序</p>
                </div>
                <div class="module-editor__actions">
                  <el-button
                    :icon="ArrowUp"
                    :disabled="moduleItem.order === 1"
                    circle
                    aria-label="上移模块"
                    @click="store.moveModule(moduleItem.id, 'up')"
                  />
                  <el-button
                    :icon="ArrowDown"
                    :disabled="moduleItem.order === modules.length"
                    circle
                    aria-label="下移模块"
                    @click="store.moveModule(moduleItem.id, 'down')"
                  />
                </div>
              </div>
            </div>
            <el-empty v-else description="导入素材后可编辑模块名称和顺序" :image-size="64" />
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Setting /></el-icon>
              <h2>页面配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <el-form-item label="页面背景色">
                <el-color-picker v-model="settings.backgroundColor" show-alpha />
              </el-form-item>
              <div class="form-grid">
                <el-form-item label="页面左边距">
                  <el-input-number v-model="settings.padding.left" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="页面右边距">
                  <el-input-number v-model="settings.padding.right" :min="0" :step="4" controls-position="right" />
                </el-form-item>
              </div>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><MagicStick /></el-icon>
              <h2>模块配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <div class="form-grid">
                <el-form-item label="头图与模块间距">
                  <el-input-number v-model="settings.headerModuleGap" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块与尾图间距">
                  <el-input-number v-model="settings.moduleFooterGap" :min="0" :step="4" controls-position="right" />
                </el-form-item>
              </div>
              <div class="form-grid">
                <el-form-item label="模块间距">
                  <el-input-number v-model="settings.moduleGap" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块圆角">
                  <el-input-number v-model="settings.moduleRadius" :min="0" :step="2" controls-position="right" />
                </el-form-item>
              </div>
              <el-form-item label="模块背景色">
                <el-color-picker v-model="settings.moduleBackgroundColor" show-alpha />
              </el-form-item>
              <el-form-item label="模块边框">
                <el-switch v-model="settings.moduleBorderEnabled" active-text="开启" inactive-text="关闭" />
              </el-form-item>
              <div v-if="settings.moduleBorderEnabled" class="form-grid">
                <el-form-item label="边框颜色">
                  <el-color-picker v-model="settings.moduleBorderColor" show-alpha />
                </el-form-item>
                <el-form-item label="边框宽度">
                  <el-input-number
                    v-model="settings.moduleBorderWidth"
                    :min="0"
                    :max="40"
                    :step="1"
                    controls-position="right"
                  />
                </el-form-item>
                <el-form-item label="边框样式">
                  <el-select v-model="settings.moduleBorderStyle">
                    <el-option
                      v-for="option in moduleBorderStyleOptions"
                      :key="option.value"
                      :label="option.label"
                      :value="option.value"
                    />
                  </el-select>
                </el-form-item>
              </div>
              <div class="form-grid">
                <el-form-item label="模块上内边距">
                  <el-input-number v-model="settings.modulePadding.top" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块右内边距">
                  <el-input-number v-model="settings.modulePadding.right" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块下内边距">
                  <el-input-number v-model="settings.modulePadding.bottom" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块左内边距">
                  <el-input-number v-model="settings.modulePadding.left" :min="0" :step="4" controls-position="right" />
                </el-form-item>
              </div>
              <div class="form-grid">
                <el-form-item label="尾部上内边距">
                  <el-input-number v-model="settings.footerPadding.top" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="尾部右内边距">
                  <el-input-number v-model="settings.footerPadding.right" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="尾部下内边距">
                  <el-input-number v-model="settings.footerPadding.bottom" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="尾部左内边距">
                  <el-input-number v-model="settings.footerPadding.left" :min="0" :step="4" controls-position="right" />
                </el-form-item>
              </div>
              <div class="decoration-field">
                <label class="decoration-upload" :class="{ 'is-ready': moduleDecorationImage }">
                  <input class="sr-only" type="file" accept="image/*" @change="handleDecorationFileChange" />
                  <span class="import-card__icon">
                    <el-icon><Picture /></el-icon>
                  </span>
                  <span>
                    <strong>模块头部装饰图</strong>
                    <small>{{ moduleDecorationImage?.name || '所有模块共用，等比完整显示' }}</small>
                  </span>
                </label>
                <el-button
                  :icon="Delete"
                  :disabled="!moduleDecorationImage"
                  circle
                  aria-label="清除模块头部装饰图"
                  @click="store.clearModuleDecorationImage()"
                />
              </div>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Setting /></el-icon>
              <h2>标题配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <div class="form-grid">
                <el-form-item label="标题高度">
                  <el-input-number v-model="settings.titleHeight" :min="32" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="标题圆角">
                  <el-input-number v-model="settings.titleRadius" :min="0" :step="2" controls-position="right" />
                </el-form-item>
                <el-form-item label="标题字号">
                  <el-input-number v-model="settings.titleFontSize" :min="12" :step="1" controls-position="right" />
                </el-form-item>
              </div>
              <el-form-item label="标题字体">
                <el-select v-model="settings.titleFontFamily">
                  <el-option v-for="fontFamily in titleFontOptions" :key="fontFamily" :label="fontFamily" :value="fontFamily" />
                </el-select>
              </el-form-item>
              <div class="form-grid">
                <el-form-item label="标题颜色">
                  <el-color-picker v-model="settings.titleColor" show-alpha />
                </el-form-item>
                <el-form-item label="标题背景色">
                  <el-color-picker v-model="settings.titleBackgroundColor" show-alpha />
                </el-form-item>
              </div>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Picture /></el-icon>
              <h2>图片配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <div class="form-grid">
                <el-form-item label="列数">
                  <el-input-number v-model="settings.columns" :min="1" :max="6" controls-position="right" />
                </el-form-item>
                <el-form-item label="图片宽度">
                  <el-input-number v-model="settings.imageWidth" :min="120" :step="20" controls-position="right" />
                </el-form-item>
                <el-form-item label="图片间距">
                  <el-input-number v-model="settings.imageGap" :min="0" :step="2" controls-position="right" />
                </el-form-item>
                <el-form-item label="图片圆角">
                  <el-input-number v-model="settings.imageRadius" :min="0" :step="2" controls-position="right" />
                </el-form-item>
              </div>
              <div class="row-crop-panel">
                <div class="row-crop-panel__header">
                  <div class="row-crop-panel__summary">
                    <span>行级裁剪比例</span>
                    <small>已配置 {{ rowCropRuleCount }} 条特殊行</small>
                  </div>
                  <el-button
                    plain
                    size="small"
                    :icon="rowCropPanelOpen ? ArrowUp : ArrowDown"
                    @click="rowCropPanelOpen = !rowCropPanelOpen"
                  >
                    {{ rowCropPanelOpen ? '收起' : '展开' }}
                  </el-button>
                </div>
                <div v-if="rowCropPanelOpen" class="row-crop-panel__body">
                  <div v-for="(rule, index) in settings.rowCropRatios" :key="`${rule.row}-${index}`" class="row-crop-rule">
                    <el-form-item label="行号">
                      <el-input-number
                        :model-value="rule.row"
                        :min="1"
                        :step="1"
                        step-strictly
                        controls-position="right"
                        @change="(value) => updateRowCropRatioRule(index, 'row', Number(value))"
                      />
                    </el-form-item>
                    <el-form-item label="比例">
                      <el-input-number
                        :model-value="rule.ratio"
                        :min="0.1"
                        :max="3"
                        :step="0.05"
                        controls-position="right"
                        @change="(value) => updateRowCropRatioRule(index, 'ratio', Number(value))"
                      />
                    </el-form-item>
                    <el-button :icon="Delete" circle aria-label="删除行级裁剪规则" @click="removeRowCropRatioRule(index)" />
                  </div>
                  <el-empty v-if="settings.rowCropRatios.length === 0" description="暂无特殊行" :image-size="48" />
                  <el-button class="wide-action" :icon="Plus" @click="addRowCropRatioRule">新增特殊行</el-button>
                </div>
              </div>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Download /></el-icon>
              <h2>导出</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <el-form-item label="导出格式">
                <el-segmented v-model="settings.exportFormat" :options="['png', 'jpg']" />
              </el-form-item>
              <el-form-item label="导出文件名">
                <el-input v-model="settings.exportFileName" placeholder="activity-long-image" />
              </el-form-item>
              <el-form-item label="配置文件名">
                <el-input v-model="settings.configExportFileName" placeholder="long-image-config" />
              </el-form-item>
              <el-button class="wide-action" :icon="Download" :loading="isConfigExporting" @click="exportConfigFile">
                导出配置文件
              </el-button>
            </el-form>
          </section>
        </el-scrollbar>
      </aside>

      <section class="workspace">
        <header class="workspace-toolbar">
          <div>
            <p class="toolbar-kicker">布局尺寸</p>
            <strong>{{ estimatedCanvasWidth }} × {{ estimatedCanvasHeight }} px</strong>
          </div>
          <div class="toolbar-actions">
            <div class="preview-zoom" aria-label="预览缩放">
              <span>{{ Math.round(previewScale * 100) }}%</span>
              <el-slider v-model="previewScale" :min="0.25" :max="1" :step="0.05" />
            </div>
            <el-tag v-if="hasPendingSettings" type="warning" effect="light">有未应用配置</el-tag>
            <el-button :icon="Refresh" @click="store.resetSettings()">重置</el-button>
            <el-button type="primary" :icon="Setting" @click="applySettings">应用配置</el-button>
            <el-button type="success" :icon="Download" :loading="isExporting" @click="exportLongImage">
              导出 {{ appliedFormatLabel }}
            </el-button>
          </div>
        </header>

        <section class="preview-stage">
          <div v-if="hasRenderablePreview" class="canvas-preview" :style="canvasViewportStyle">
            <canvas
              ref="previewCanvas"
              class="canvas-preview__surface"
              :style="canvasElementStyle"
              aria-label="长图 Canvas 预览"
            />
          </div>
          <el-empty v-else class="preview-empty" description="导入头尾模板和素材后生成预览" :image-size="96" />
        </section>

        <footer class="status-bar">
          <div class="stat-group">
            <span>模块 {{ moduleCount }}</span>
            <span>图片 {{ imageCount }}</span>
            <span>布局行 {{ estimatedLayoutRows }}</span>
            <span>{{ progress.message }}</span>
          </div>
          <el-progress :percentage="progress.percent" :stroke-width="8" :show-text="false" />
        </footer>
      </section>
    </main>

    <el-dialog
      v-model="isPsbTemplateDialogOpen"
      class="psb-template-dialog"
      title="PSB 模板配置"
      width="1080px"
      :close-on-click-modal="!isPsbTemplateGenerating && !psbImport.isParsing"
    >
      <div class="psb-template-dialog__body">
        <section class="psb-template-tree-panel">
          <div class="psb-tree-block__header">
            <span>图层树</span>
            <small v-if="psbImport.result">
              顶层 {{ psbTopLayerCount }} · 总图层 {{ psbLayerTotal }} · 最大层级 {{ psbMaxDepth }}
            </small>
            <small v-else>选择文件后显示</small>
          </div>
          <el-tree
            v-if="psbLayerTree.length > 0"
            class="psb-layer-tree"
            :data="psbLayerTree"
            node-key="id"
            :props="{ label: 'label', children: 'children' }"
            :expand-on-click-node="false"
          >
            <template #default="{ data }">
              <div class="psb-layer-node" @contextmenu.prevent.stop="openPsbLayerContextMenu($event, data)">
                <div class="psb-layer-node__main">
                  <span class="psb-layer-name">{{ data.name || data.id }}</span>
                  <span class="psb-layer-meta">{{ formatLayerBounds(data) }}</span>
                </div>
                <div class="psb-layer-node__badges">
                  <el-tag size="small" :type="data.visible ? 'success' : 'info'" effect="plain">
                    <el-icon><View /></el-icon>
                    {{ data.visible ? '可见' : '隐藏' }}
                  </el-tag>
                  <el-tag size="small" effect="plain">{{ formatOpacity(data.opacity) }}</el-tag>
                  <el-tag v-if="formatLayerColor(data)" size="small" type="warning" effect="plain">
                    {{ formatLayerColor(data) }}
                  </el-tag>
                  <el-tag v-if="formatCornerRadius(data.shape.cornerRadius)" size="small" type="primary" effect="plain">
                    R {{ formatCornerRadius(data.shape.cornerRadius) }}
                  </el-tag>
                </div>
              </div>
            </template>
          </el-tree>
          <el-empty v-else description="未识别到图层" :image-size="64" />
        </section>

        <div class="psb-template-config-panel">
          <section class="psb-template-file">
            <div class="psb-template-file__summary">
              <span class="import-card__icon">
                <el-icon><Document /></el-icon>
              </span>
              <span>
                <strong>{{ psbSourceName || '尚未选择 PSB/PSD 文件' }}</strong>
                <small v-if="psbImport.result">
                  {{ psbImport.result.document.format }} · {{ psbImport.result.document.width }} ×
                  {{ psbImport.result.document.height }} · {{ psbFormattedFileSize }}
                </small>
                <small v-else>选择文件后会立即解析结构</small>
              </span>
            </div>
            <el-button :icon="Document" :loading="psbImport.isParsing" @click="selectPsbTemplateFile">
              选择 PSB/PSD
            </el-button>
          </section>

          <el-alert
            v-if="psbImport.error"
            type="error"
            :closable="false"
            show-icon
            :title="formatPsbIssue(psbImport.error)"
          />

          <el-form label-position="top" class="psb-template-form">
            <div class="psb-template-form__grid">
              <el-form-item label="头图图层名称">
                <el-input v-model="psbTemplateLayerNames.header" />
              </el-form-item>
              <el-form-item label="尾图图层名称">
                <el-input v-model="psbTemplateLayerNames.footer" />
              </el-form-item>
              <el-form-item label="内容区/模块容器图层名称">
                <el-input v-model="psbTemplateLayerNames.contentContainer" />
              </el-form-item>
              <el-form-item label="模块背景图层名称">
                <el-input v-model="psbTemplateLayerNames.moduleBackground" />
              </el-form-item>
              <el-form-item label="模块标题饰图图层名称">
                <el-input v-model="psbTemplateLayerNames.moduleTitleDecoration" />
              </el-form-item>
            </div>
          </el-form>

          <section class="psb-template-matches">
            <div class="psb-template-matches__header">
              <span>匹配结果</span>
              <small>{{ psbTemplateMatchedCount }} / {{ psbTemplateMatches.length }} 命中</small>
            </div>
            <div v-if="psbTemplateMatches.length > 0" class="psb-template-match-list">
              <div
                v-for="match in psbTemplateMatches"
                :key="match.role"
                class="psb-template-match"
                :class="{ 'is-matched': match.matched }"
              >
                <span>{{ getPsbTemplateRoleLabel(match.role) }}</span>
                <strong>{{ match.layerName || '保留当前值' }}</strong>
              </div>
            </div>
            <el-empty v-else description="解析 PSB/PSD 后显示图层匹配结果" :image-size="56" />
          </section>
        </div>
      </div>

      <template #footer>
        <div class="psb-template-dialog__footer">
          <el-button :disabled="isPsbTemplateGenerating" @click="isPsbTemplateDialogOpen = false">取消</el-button>
          <el-button :icon="Document" :loading="psbImport.isParsing" @click="selectPsbTemplateFile">
            选择 PSB/PSD
          </el-button>
          <el-button
            type="primary"
            :icon="MagicStick"
            :loading="isPsbTemplateGenerating"
            :disabled="!psbTemplateCanGenerate"
            @click="generatePsbTemplateConfig"
          >
            生成并应用配置
          </el-button>
        </div>
      </template>
    </el-dialog>

    <div
      v-if="psbLayerContextMenu.visible"
      class="psb-layer-context-menu"
      :style="psbLayerContextMenuStyle"
      role="menu"
      @click.stop
      @contextmenu.prevent
    >
      <button class="psb-layer-context-menu__item" type="button" role="menuitem" @click="copyPsbLayerNameFromMenu">
        复制图层名称
      </button>
    </div>
  </el-config-provider>
</template>
