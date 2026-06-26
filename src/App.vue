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
  Edit,
  FolderOpened,
  Histogram,
  MagicStick,
  Picture,
  Plus,
  Refresh,
  RefreshLeft,
  Setting,
  UploadFilled,
  View,
} from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useWorkspaceStore } from './stores/workspace'
import { saveExportBlob } from './utils/canvasExport'
import { hitTestTextBox, screenToCanvas } from './utils/canvasInteraction'
import { drawTextBoxSelectionOverlay, renderLongImageToCanvas } from './utils/canvasRenderer'
import {
  optimizeCanvasExport,
  resolveExportPixelRatio,
  type ExportOptimizationProgress,
} from './utils/exportOptimizer'
import { getSupportedArchiveFormatLabel, supportedArchiveAccept } from './utils/fileImport'
import {
  registerLocalTitleFont,
  resolveTitleFontById,
  supportsCustomTitleFonts,
  unregisterLocalTitleFont,
  validateTitleFontFile,
} from './utils/fontRuntime'
import { selectDesktopFontFile } from './utils/fontFilePicker'
import { LocalTitleFontLibrary } from './utils/localFontLibrary'
import { formatPsbParseError, isTauriDesktopRuntime } from './utils/psbImport'
import { derivePsbTemplateConfigPatch, matchPsbTemplateLayers } from './utils/psbTemplate'
import { BUILT_IN_TITLE_FONTS } from './types/workspace'
import {
  DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG,
  type PsbCornerRadius,
  type PsbLayerNode,
  type PsbParseErrorDto,
  type PsbTemplateLayerMatch,
  type PsbTemplateLayerNameConfig,
  type PsbTemplateLayerRole,
} from './types/psb'
import type { ImportSlot, LocalTitleFontRecord, RowCropRatioRule, WorkspaceSettings } from './types/workspace'
import type { TextBoxStyle } from './types/textBox'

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
  textBoxes,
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
const localTitleFontLibrary = new LocalTitleFontLibrary()
const localTitleFonts = ref<LocalTitleFontRecord[]>([])
const titleFontOptions = computed(() =>
  [
    ...BUILT_IN_TITLE_FONTS.map((font) => ({ ...font, source: 'built-in' as const })),
    ...localTitleFonts.value.map((font) => ({ id: font.id, name: font.name, source: 'local' as const })),
  ].filter((font) => resolveTitleFontById(font.id).status === 'available'),
)
const unavailableLocalTitleFontCount = computed(
  () => localTitleFonts.value.filter((font) => resolveTitleFontById(font.id).status === 'missing').length,
)
const selectedTitleFontId = computed({
  get: () => settings.value.titleFontId,
  set: (fontId: string) => {
    const font = titleFontOptions.value.find((item) => item.id === fontId)
    if (font) {
      settings.value.titleFontId = font.id
      settings.value.titleFontName = font.name
    }
  },
})
const moduleBorderStyleOptions = [
  { label: '实线', value: 'solid' },
  { label: '虚线', value: 'dashed' },
  { label: '点线', value: 'dotted' },
  { label: '无边框', value: 'none' },
]
const exportScaleModeOptions = [
  {
    label: '自动高清',
    value: 'auto',
    description: '在可导出范围内自动选择较高清晰度，图片更清晰，但文件体积和内存占用可能更大。',
  },
  {
    label: '原始尺寸',
    value: 'original',
    description: '按长图布局的原始像素尺寸导出，不额外放大，清晰度与文件体积相对均衡。',
  },
  {
    label: '压缩尺寸',
    value: 'compressed',
    description: '按较低像素倍率导出，可减小导出文件体积，但图片清晰度会有所下降。',
  },
  {
    label: '自定义倍率',
    value: 'custom',
    description: '按用户设置的倍率导出；倍率越高越清晰，文件体积、内存占用和导出失败风险也越高。',
  },
]
type ColorSettingKey =
  | 'backgroundColor'
  | 'footerBackgroundColor'
  | 'moduleBackgroundColor'
  | 'moduleBorderColor'
  | 'titleColor'
  | 'titleBackgroundColor'

interface EyeDropperResult {
  sRGBHex: string
}

interface EyeDropperInstance {
  open: () => Promise<EyeDropperResult>
}

interface EyeDropperConstructor {
  new (): EyeDropperInstance
}

const targetFileSizeHelp = '该大小非精确值，实际导出图片大小会存在小幅度偏差'
const activeExportScaleHelp = ref<string | null>(null)
const rowCropPanelOpen = ref(false)
const rowCropRuleCount = computed(() => settings.value.rowCropRatios.length)
const previewScale = ref(0.58)
const previewCanvas = ref<HTMLCanvasElement | null>(null)
const textToolActive = ref(false)
const editingTextBoxId = ref<string | null>(null)
const editorText = ref('')
const editorTextareaRef = ref<HTMLTextAreaElement | null>(null)
const isExporting = ref(false)
const exportProgressDetail = ref<ExportOptimizationProgress | null>(null)
const isConfigExporting = ref(false)
const isAddFontDialogOpen = ref(false)
const isAddingFont = ref(false)
const isSelectingFontFile = ref(false)
const editingFontId = ref<string | null>(null)
const addFontName = ref('')
const addFontFile = ref<File | null>(null)
const addFontFileInput = ref<HTMLInputElement | null>(null)
const addFontError = ref('')
const canImportCustomFonts = computed(() => supportsCustomTitleFonts())
const isEditingFont = computed(() => editingFontId.value !== null)
const editingFont = computed(() => localTitleFonts.value.find((font) => font.id === editingFontId.value) ?? null)
const fontEditorFileName = computed(() => addFontFile.value?.name ?? editingFont.value?.fileName ?? '尚未选择文件')
const useDesktopFontFilePicker = computed(() => isTauriDesktopRuntime())
const canUseEyeDropper = computed(() => typeof window !== 'undefined' && 'EyeDropper' in window)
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
const activeExportController = ref<AbortController | null>(null)
let renderSequence = 0
let settingsSyncTimer: ReturnType<typeof setTimeout> | null = null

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

const editingTextBox = computed(() => {
  if (!editingTextBoxId.value) return null
  return textBoxes.value.find(tb => tb.id === editingTextBoxId.value) ?? null
})

const editorOverlayStyle = computed(() => {
  const tb = editingTextBox.value
  if (!tb) return { display: 'none' }
  return {
    left: `${tb.x}px`,
    top: `${tb.y}px`,
    width: `${Math.max(tb.width, 100)}px`,
    minHeight: `${Math.max(tb.height, tb.style.fontSize + 16)}px`,
    fontSize: `${tb.style.fontSize}px`,
    fontWeight: tb.style.bold ? '700' : '400',
    fontStyle: tb.style.italic ? 'italic' : 'normal',
    fontFamily: tb.style.fontFamily,
    color: tb.style.color,
    textAlign: tb.style.textAlign,
    transform: `scale(${previewScale.value})`,
    transformOrigin: 'top left',
  }
})

const isDraggingTextBox = ref(false)
const dragStartPos = ref({ x: 0, y: 0 })
const dragStartBox = ref({ x: 0, y: 0, width: 0, height: 0 })
const MIN_DRAG_DISTANCE = 5

function handleCanvasMouseDown(event: MouseEvent) {
  if (!textToolActive.value) return

  if (editingTextBoxId.value) return

  const canvas = previewCanvas.value
  if (!canvas) return

  const canvasRect = canvas.getBoundingClientRect()
  const canvasPos = screenToCanvas(event.clientX, event.clientY, canvasRect, previewScale.value)

  const hit = hitTestTextBox(canvasPos.x, canvasPos.y, textBoxes.value)

  if (hit) {
    enterEditMode(hit.id)
    return
  }

  isDraggingTextBox.value = true
  dragStartPos.value = { x: canvasPos.x, y: canvasPos.y }
  dragStartBox.value = { x: canvasPos.x, y: canvasPos.y, width: 0, height: 0 }
}

function handleCanvasMouseMove(event: MouseEvent) {
  if (!isDraggingTextBox.value) return

  const canvas = previewCanvas.value
  if (!canvas) return

  const canvasRect = canvas.getBoundingClientRect()
  const canvasPos = screenToCanvas(event.clientX, event.clientY, canvasRect, previewScale.value)

  dragStartBox.value = {
    x: Math.min(dragStartPos.value.x, canvasPos.x),
    y: Math.min(dragStartPos.value.y, canvasPos.y),
    width: Math.abs(canvasPos.x - dragStartPos.value.x),
    height: Math.abs(canvasPos.y - dragStartPos.value.y),
  }
}

function handleCanvasMouseUp(_event: MouseEvent) {
  if (!isDraggingTextBox.value) return
  isDraggingTextBox.value = false

  const box = dragStartBox.value
  const DEFAULT_TEXT_BOX_WIDTH = 200
  const DEFAULT_TEXT_BOX_HEIGHT = 60

  if (box.width < MIN_DRAG_DISTANCE && box.height < MIN_DRAG_DISTANCE) {
    store.addTextBox(dragStartPos.value.x, dragStartPos.value.y, DEFAULT_TEXT_BOX_WIDTH, DEFAULT_TEXT_BOX_HEIGHT)
  } else {
    const clampedX = Math.max(0, box.x)
    const clampedY = Math.max(0, box.y)
    const maxX = estimatedCanvasWidth.value
    const maxY = estimatedCanvasHeight.value
    const clampedW = Math.min(box.width, maxX - clampedX)
    const clampedH = Math.min(box.height, maxY - clampedY)

    if (clampedW >= 10 && clampedH >= 10) {
      store.addTextBox(clampedX, clampedY, clampedW, clampedH)
    }
  }

  const newBox = textBoxes.value[textBoxes.value.length - 1]
  if (newBox) {
    enterEditMode(newBox.id)
  }
}

function enterEditMode(textBoxId: string) {
  const tb = textBoxes.value.find(t => t.id === textBoxId)
  if (!tb) return
  editingTextBoxId.value = textBoxId
  editorText.value = tb.text
}

function exitEditMode() {
  editingTextBoxId.value = null
  editorText.value = ''
}

function handleEditorBlur() {
  if (!editingTextBoxId.value) return
  const trimmed = editorText.value.trim()
  if (!trimmed) {
    store.removeTextBox(editingTextBoxId.value)
  } else {
    store.updateTextBox(editingTextBoxId.value, { text: trimmed })
  }
  exitEditMode()
}

function handleEditorCancel() {
  exitEditMode()
}

watch(editingTextBoxId, (id) => {
  if (id) {
    nextTick(() => {
      const editor = document.querySelector('.text-box-editor.is-editing')
      editor?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })
  }
})

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentMouseDown)
  document.addEventListener('keydown', handleDocumentKeydown)
  const stage = document.querySelector<HTMLElement>('.preview-stage')
  stage?.addEventListener('wheel', handlePreviewWheel, { passive: false })
  stage?.addEventListener('mousedown', handleCanvasMouseDown as EventListener)
  document.addEventListener('mousemove', handleCanvasMouseMove)
  document.addEventListener('mouseup', handleCanvasMouseUp)
  void loadLocalTitleFonts()
})

onBeforeUnmount(() => {
  if (settingsSyncTimer) clearTimeout(settingsSyncTimer)
  activeRenderController?.abort()
  activeExportController.value?.abort()
  document.removeEventListener('mousedown', handleDocumentMouseDown)
  document.removeEventListener('keydown', handleDocumentKeydown)
  const stage = document.querySelector<HTMLElement>('.preview-stage')
  stage?.removeEventListener('wheel', handlePreviewWheel)
  stage?.removeEventListener('mousedown', handleCanvasMouseDown as EventListener)
  document.removeEventListener('mousemove', handleCanvasMouseMove)
  document.removeEventListener('mouseup', handleCanvasMouseUp)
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

async function pickSettingColor(key: ColorSettingKey) {
  if (!canUseEyeDropper.value) {
    return
  }

  try {
    const EyeDropper = (window as unknown as { EyeDropper: EyeDropperConstructor }).EyeDropper
    const result = await new EyeDropper().open()
    settings.value[key] = preserveColorAlpha(result.sRGBHex, settings.value[key] ?? settings.value.backgroundColor)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return
    }
    ElMessage.error('颜色吸取失败，请重试')
  }
}

function preserveColorAlpha(pickedColor: string, currentColor: string) {
  const rgbaMatch = currentColor.match(
    /^rgba?\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?(?:\s*,\s*(\d*(?:\.\d+)?))?\s*\)$/i,
  )
  const alpha = rgbaMatch?.[1]
  if (!alpha || Number(alpha) >= 1) {
    return pickedColor
  }

  const red = Number.parseInt(pickedColor.slice(1, 3), 16)
  const green = Number.parseInt(pickedColor.slice(3, 5), 16)
  const blue = Number.parseInt(pickedColor.slice(5, 7), 16)
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

async function loadLocalTitleFonts() {
  try {
    localTitleFonts.value = await localTitleFontLibrary.list()
  } catch (error) {
    console.warn('本地字体列表读取失败', error)
  }
}

function openFontManagerDialog() {
  startAddFont()
  isAddFontDialogOpen.value = true
}

function startAddFont() {
  editingFontId.value = null
  resetFontEditor()
}

function startEditFont(font: LocalTitleFontRecord) {
  editingFontId.value = font.id
  addFontName.value = font.name
  addFontFile.value = null
  addFontError.value = ''
}

function handleAddFontFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  addFontFile.value = input.files?.[0] ?? null
  addFontError.value = ''
}

function selectWebAddFontFile() {
  if (isAddingFont.value) {
    return
  }

  if (addFontFileInput.value) {
    addFontFileInput.value.value = ''
    addFontFileInput.value.click()
  }
}

async function selectAddFontFile() {
  addFontError.value = ''
  try {
    isSelectingFontFile.value = true
    const file = await selectDesktopFontFile()
    if (file) {
      addFontFile.value = file
    }
  } catch (error) {
    addFontError.value = error instanceof Error ? error.message : '字体文件读取失败'
  } finally {
    isSelectingFontFile.value = false
  }
}

function resetFontEditor() {
  addFontName.value = ''
  addFontFile.value = null
  addFontError.value = ''
}

function resetFontManagerDialog() {
  editingFontId.value = null
  resetFontEditor()
}

function cancelAddFont() {
  if (!isAddingFont.value && !isSelectingFontFile.value) {
    isAddFontDialogOpen.value = false
  }
}

async function addCustomTitleFont() {
  if (isAddingFont.value || isSelectingFontFile.value) {
    return
  }

  addFontError.value = ''
  let registeredFontId: string | null = null

  try {
    const name = addFontName.value.trim()
    if (!name) {
      throw new Error('字体名称不能为空')
    }
    if (!isEditingFont.value && !addFontFile.value) {
      throw new Error('请选择字体文件')
    }

    isAddingFont.value = true
    if (editingFontId.value) {
      const existing = localTitleFonts.value.find((font) => font.id === editingFontId.value)
      if (!existing) {
        throw new Error('字体不存在或已被删除')
      }
      const validated = addFontFile.value ? await validateTitleFontFile(name, addFontFile.value) : null
      const updated = await localTitleFontLibrary.update(existing.id, {
        name,
        ...(validated && addFontFile.value
          ? {
              fileName: addFontFile.value.name,
              format: validated.format,
              data: validated.data,
            }
          : {}),
      })
      unregisterLocalTitleFont(existing.id)
      try {
        await registerLocalTitleFont(updated)
      } catch (error) {
        await localTitleFontLibrary.update(existing.id, {
          name: existing.name,
          fileName: existing.fileName,
          format: existing.format,
          data: existing.data,
        })
        await registerLocalTitleFont(existing)
        throw error
      }
      localTitleFonts.value = localTitleFonts.value.map((font) => (font.id === updated.id ? updated : font))
      if (settings.value.titleFontId === updated.id) {
        settings.value.titleFontName = updated.name
      }
      startAddFont()
      ElMessage.success(`字体「${updated.name}」编辑成功`)
      return
    }

    const validated = await validateTitleFontFile(name, addFontFile.value!)
    const record = await localTitleFontLibrary.create({
      name,
      fileName: addFontFile.value!.name,
      format: validated.format,
      data: validated.data,
    })
    await registerLocalTitleFont(record)
    registeredFontId = record.id
    await localTitleFontLibrary.save(record)
    registeredFontId = null
    localTitleFonts.value = [...localTitleFonts.value.filter((font) => font.id !== record.id), record].sort((first, second) =>
      first.createdAt.localeCompare(second.createdAt),
    )
    settings.value.titleFontId = record.id
    settings.value.titleFontName = record.name
    startAddFont()
    ElMessage.success(`字体「${record.name}」新增成功`)
  } catch (error) {
    if (registeredFontId) {
      unregisterLocalTitleFont(registeredFontId)
    }
    addFontError.value = error instanceof Error ? error.message : isEditingFont.value ? '字体编辑失败' : '字体新增失败'
  } finally {
    isAddingFont.value = false
  }
}

async function deleteCustomTitleFont(font: LocalTitleFontRecord) {
  if (isAddingFont.value || isSelectingFontFile.value) {
    return
  }

  try {
    await ElMessageBox.confirm(`确认删除字体「${font.name}」？`, '删除字体', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
    await localTitleFontLibrary.delete(font.id)
    unregisterLocalTitleFont(font.id)
    localTitleFonts.value = localTitleFonts.value.filter((item) => item.id !== font.id)
    if (settings.value.titleFontId === font.id) {
      const fallback = BUILT_IN_TITLE_FONTS[0]
      settings.value.titleFontId = fallback.id
      settings.value.titleFontName = fallback.name
    }
    if (editingFontId.value === font.id) {
      startAddFont()
    }
    ElMessage.success(`字体「${font.name}」已删除`)
  } catch (error) {
    if (error === 'cancel' || error === 'close') {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '字体删除失败')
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
    if (editingTextBoxId.value) {
      handleEditorCancel()
      return
    }
    closePsbLayerContextMenu()
  }

  // Ctrl+Plus/Minus/0 zoom — only when focus is not in an input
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

  // Ctrl+Z undo — only when focus is not in an input
  if (event.ctrlKey && !event.shiftKey && !event.metaKey && event.key === 'z') {
    const target = event.target as HTMLElement | null
    const isEditing =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    if (!isEditing) {
      event.preventDefault()
      handleUndo()
    }
  }
}

function handlePreviewWheel(event: Event) {
  if (editingTextBoxId.value) return
  const wheelEvent = event as WheelEvent
  if (!wheelEvent.ctrlKey) return
  event.preventDefault()
  const delta = -Math.sign(wheelEvent.deltaY) * 0.05
  previewScale.value = Math.max(0.1, Math.min(5, previewScale.value + delta))
}

function handleUndo() {
  const undone = store.undo()
  if (!undone) {
    ElMessage.info('没有可以撤回的操作')
  }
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
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      onProgress: (percent, message) => store.updateRenderProgress(percent, message),
    })

    if (currentSequence === renderSequence && !controller.signal.aborted) {
      if (editingTextBoxId.value && editingTextBox.value) {
        const ctx = previewCanvas.value.getContext('2d')
        if (ctx) {
          drawTextBoxSelectionOverlay(ctx, editingTextBox.value)
        }
      }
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

  try {
    isExporting.value = true
    exportProgressDetail.value = null
    activeExportController.value?.abort()
    const exportController = new AbortController()
    activeExportController.value = exportController
    const initialPixelRatio = resolveExportPixelRatio(longImageLayout.value, appliedSettings.value)
    const optimization = await optimizeCanvasExport({
      format: appliedSettings.value.exportFormat,
      layoutWidth: longImageLayout.value.width,
      layoutHeight: longImageLayout.value.height,
      initialPixelRatio,
      jpegQuality: appliedSettings.value.jpegQuality,
      targetFileSizeEnabled: appliedSettings.value.targetFileSizeEnabled,
      targetFileSizeBytes: appliedSettings.value.targetFileSizeMb * 1024 * 1024,
      signal: exportController.signal,
      onProgress: (detail) => {
        exportProgressDetail.value = detail
        const percent = 5 + Math.round(((detail.attempt - 1) / detail.maxAttempts) * 75)
        store.updateRenderProgress(percent, `${detail.message}，当前倍率 ${detail.pixelRatio}×`)
      },
      renderCandidate: async (pixelRatio, signal) => {
        const candidateCanvas = document.createElement('canvas')
        try {
          await renderLongImageToCanvas(candidateCanvas, longImageLayout.value, appliedSettings.value, {
            pixelRatio,
            batchSize: 10,
            signal,
            onProgress: (percent, message) => store.updateRenderProgress(Math.min(82, percent), message),
          })
          return candidateCanvas
        } catch (error) {
          candidateCanvas.width = 1
          candidateCanvas.height = 1
          throw error
        }
      },
    })

    activeExportController.value = null
    store.updateRenderProgress(92, `正在保存最终 ${appliedSettings.value.exportFormat.toUpperCase()} 文件`)
    const result = await saveExportBlob(optimization.blob, {
      format: appliedSettings.value.exportFormat,
      fileName: appliedSettings.value.exportFileName,
    })
    if (result.cancelled) {
      store.completeRender('已取消导出')
      return
    }

    store.completeRender('导出完成')
    if (optimization.targetBytes !== null && !optimization.withinTolerance) {
      ElMessage.warning('未进入目标体积容差，已导出当前最佳结果')
    }
    ElMessage.success(`已导出 ${result.fileName}`)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      store.completeRender('已取消导出')
      return
    }
    const message = error instanceof Error ? error.message : '长图导出失败'
    store.failRender(message)
    ElMessage.error(message)
  } finally {
    activeExportController.value = null
    isExporting.value = false
    exportProgressDetail.value = null
  }
}

function cancelExport() {
  if (!activeExportController.value) {
    return
  }

  store.updateRenderProgress(progress.value.percent, '正在取消导出')
  activeExportController.value.abort()
  activeExportController.value = null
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
                <div class="color-picker-field">
                  <el-color-picker v-model="settings.backgroundColor" show-alpha />
                  <el-button
                    v-if="canUseEyeDropper"
                    plain
                    aria-label="吸取页面背景色"
                    @click="pickSettingColor('backgroundColor')"
                  >
                    吸取颜色
                  </el-button>
                </div>
              </el-form-item>
              <div class="form-grid">
                <el-form-item label="页面左边距">
                  <el-slider v-model="settings.padding.left" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="页面右边距">
                  <el-slider v-model="settings.padding.right" :min="0" :max="200" :step="4" show-input />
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
                  <el-slider v-model="settings.headerModuleGap" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="模块与尾图间距">
                  <el-slider v-model="settings.moduleFooterGap" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
              </div>
              <div class="form-grid">
                <el-form-item label="模块间距">
                  <el-slider v-model="settings.moduleGap" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="模块圆角">
                  <div style="display:flex;align-items:center;gap:8px">
                    <el-switch v-model="settings.moduleRadiusIndependent" active-text="分别设置" inactive-text="统一" size="small" />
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
                  <el-form-item label="">
                    <el-input-number v-model="settings.moduleRadius" :min="0" :step="2" controls-position="right" />
                  </el-form-item>
                </template>
              </div>
              <el-form-item label="模块背景色">
                <div class="color-picker-field">
                  <el-color-picker v-model="settings.moduleBackgroundColor" show-alpha />
                  <el-button
                    v-if="canUseEyeDropper"
                    plain
                    aria-label="吸取模块背景色"
                    @click="pickSettingColor('moduleBackgroundColor')"
                  >
                    吸取颜色
                  </el-button>
                </div>
              </el-form-item>
              <el-form-item label="模块边框">
                <el-switch v-model="settings.moduleBorderEnabled" active-text="开启" inactive-text="关闭" />
              </el-form-item>
              <div v-if="settings.moduleBorderEnabled" class="form-grid">
                <el-form-item label="边框颜色">
                  <div class="color-picker-field">
                    <el-color-picker v-model="settings.moduleBorderColor" show-alpha />
                    <el-button
                      v-if="canUseEyeDropper"
                      plain
                      aria-label="吸取模块边框颜色"
                      @click="pickSettingColor('moduleBorderColor')"
                    >
                      吸取颜色
                    </el-button>
                  </div>
                </el-form-item>
                <el-form-item label="边框宽度">
                  <el-slider v-model="settings.moduleBorderWidth" :min="0" :max="40" :step="1" show-input />
                </el-form-item>
                <el-form-item label="边框样式">
                  <el-select v-model="settings.moduleBorderStyle" filterable>
                    <el-option
                      v-for="option in moduleBorderStyleOptions"
                      :key="option.value"
                      :label="option.label"
                      :value="option.value"
                    />
                  </el-select>
                </el-form-item>
              </div>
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
              <div class="form-grid">
                <el-form-item label="模块上内边距">
                  <el-slider v-model="settings.modulePadding.top" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="模块右内边距">
                  <el-slider v-model="settings.modulePadding.right" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="模块下内边距">
                  <el-slider v-model="settings.modulePadding.bottom" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="模块左内边距">
                  <el-slider v-model="settings.modulePadding.left" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
              </div>
              <div class="form-grid">
                <el-form-item label="尾部上内边距">
                  <el-slider v-model="settings.footerPadding.top" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="尾部右内边距">
                  <el-slider v-model="settings.footerPadding.right" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="尾部下内边距">
                  <el-slider v-model="settings.footerPadding.bottom" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="尾部左内边距">
                  <el-slider v-model="settings.footerPadding.left" :min="0" :max="200" :step="4" show-input />
                </el-form-item>
              </div>
              <el-form-item label="尾图区域背景色">
                <div class="color-picker-field">
                  <el-color-picker v-model="settings.footerBackgroundColor" show-alpha />
                  <el-button
                    v-if="canUseEyeDropper"
                    plain
                    aria-label="吸取尾图区域背景色"
                    @click="pickSettingColor('footerBackgroundColor')"
                  >
                    吸取颜色
                  </el-button>
                  <el-button plain :disabled="settings.footerBackgroundColor === null" @click="settings.footerBackgroundColor = null">
                    跟随页面背景
                  </el-button>
                </div>
                <small class="font-field-note">未设置时使用页面背景色，用于尾图四周边距和尾图上方过渡。</small>
              </el-form-item>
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
                  <el-slider v-model="settings.titleHeight" :min="32" :max="200" :step="4" show-input />
                </el-form-item>
                <el-form-item label="标题圆角">
                  <el-slider v-model="settings.titleRadius" :min="0" :max="120" :step="2" show-input />
                </el-form-item>
                <el-form-item label="标题字号">
                  <el-slider v-model="settings.titleFontSize" :min="12" :max="120" :step="1" show-input />
                </el-form-item>
              </div>
              <el-form-item label="标题字体">
                <div class="title-font-field">
                  <el-select v-model="selectedTitleFontId" filterable>
                    <el-option
                      v-for="font in titleFontOptions"
                      :key="font.id"
                      :label="font.source === 'local' ? `${font.name}（自定义）` : font.name"
                      :value="font.id"
                    />
                  </el-select>
                </div>
                <small v-if="!canImportCustomFonts" class="font-field-note">
                  当前环境不支持 FontFace API，无法导入自定义字体。
                </small>
                <small v-else-if="unavailableLocalTitleFontCount > 0" class="font-field-note">
                  {{ unavailableLocalTitleFontCount }} 个本地字体加载失败，已从选择器中隐藏。
                </small>
              </el-form-item>
              <div class="form-grid">
                <el-form-item label="标题颜色">
                  <div class="color-picker-field">
                    <el-color-picker v-model="settings.titleColor" show-alpha />
                    <el-button
                      v-if="canUseEyeDropper"
                      plain
                      aria-label="吸取标题颜色"
                      @click="pickSettingColor('titleColor')"
                    >
                      吸取颜色
                    </el-button>
                  </div>
                </el-form-item>
                <el-form-item label="标题背景色">
                  <div class="color-picker-field">
                    <el-color-picker v-model="settings.titleBackgroundColor" show-alpha />
                    <el-button
                      v-if="canUseEyeDropper"
                      plain
                      aria-label="吸取标题背景色"
                      @click="pickSettingColor('titleBackgroundColor')"
                    >
                      吸取颜色
                    </el-button>
                  </div>
                </el-form-item>
              </div>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><MagicStick /></el-icon>
              <h2>头尾过渡</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <div class="transition-setting">
                <div class="transition-setting__header">
                  <span>头图底部自然衔接</span>
                  <el-switch v-model="settings.headerTransitionEnabled" />
                </div>
                <div v-if="settings.headerTransitionEnabled" class="form-grid">
                  <el-form-item label="底部处理目标高度（px）">
                    <el-slider v-model="settings.headerTransitionHeight" :min="8" :max="20" :step="2" show-input />
                  </el-form-item>
                </div>
              </div>
              <div class="transition-setting">
                <div class="transition-setting__header">
                  <span>尾图上方过渡</span>
                  <el-switch v-model="settings.footerTransitionEnabled" />
                </div>
                <div v-if="settings.footerTransitionEnabled" class="form-grid">
                  <el-form-item label="过渡高度（px）">
                    <el-slider v-model="settings.footerTransitionHeight" :min="10" :max="100" :step="8" show-input />
                  </el-form-item>
                </div>
              </div>
              <small class="font-field-note">导入头图后默认开启；在目标高度内保留底部纹理并逐步融合至页面背景色，消除头图与主体之间的硬边。</small>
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
                  <el-slider v-model="settings.imageWidth" :min="120" :max="1200" :step="20" show-input />
                </el-form-item>
                <el-form-item label="图片间距">
                  <el-slider v-model="settings.imageGap" :min="0" :max="100" :step="2" show-input />
                </el-form-item>
                <el-form-item label="图片圆角">
                  <el-slider v-model="settings.imageRadius" :min="0" :max="80" :step="2" show-input />
                </el-form-item>
              </div>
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

          <section v-if="editingTextBoxId && editingTextBox" class="section-block">
            <div class="section-title">
              <el-icon><Edit /></el-icon>
              <h2>文本框设置</h2>
            </div>
            <div class="text-box-editor is-editing">
              <el-form label-position="top">
                <el-form-item label="文字内容">
                  <el-input
                    :model-value="editingTextBox!.text"
                    type="textarea"
                    :rows="2"
                    @update:model-value="(val: string) => store.updateTextBox(editingTextBox!.id, { text: val })"
                  />
                </el-form-item>
                <div class="form-grid">
                  <el-form-item label="X">
                    <el-input-number
                      :model-value="editingTextBox!.x"
                      :min="0"
                      controls-position="right"
                      @update:model-value="(val: number | undefined) => store.updateTextBox(editingTextBox!.id, { x: val as number })"
                    />
                  </el-form-item>
                  <el-form-item label="Y">
                    <el-input-number
                      :model-value="editingTextBox!.y"
                      :min="0"
                      controls-position="right"
                      @update:model-value="(val: number | undefined) => store.updateTextBox(editingTextBox!.id, { y: val as number })"
                    />
                  </el-form-item>
                  <el-form-item label="宽度">
                    <el-input-number
                      :model-value="editingTextBox!.width"
                      :min="10"
                      controls-position="right"
                      @update:model-value="(val: number | undefined) => store.updateTextBox(editingTextBox!.id, { width: val as number })"
                    />
                  </el-form-item>
                  <el-form-item label="高度">
                    <el-input-number
                      :model-value="editingTextBox!.height"
                      :min="10"
                      controls-position="right"
                      @update:model-value="(val: number | undefined) => store.updateTextBox(editingTextBox!.id, { height: val as number })"
                    />
                  </el-form-item>
                </div>
                <el-form-item label="字号">
                  <el-input-number
                    :model-value="editingTextBox!.style.fontSize"
                    :min="8"
                    :max="200"
                    controls-position="right"
                    @update:model-value="(val: number | undefined) => store.updateTextBox(editingTextBox!.id, { style: { ...editingTextBox!.style, fontSize: val as number } })"
                  />
                </el-form-item>
                <el-form-item label="颜色">
                  <el-color-picker
                    :model-value="editingTextBox!.style.color"
                    @update:model-value="(val: string | null) => store.updateTextBox(editingTextBox!.id, { style: { ...editingTextBox!.style, color: val || '#20242a' } })"
                  />
                </el-form-item>
                <div style="display:flex;gap:8px;align-items:center">
                  <el-checkbox
                    :model-value="editingTextBox!.style.bold"
                    @update:model-value="(val: any) => store.updateTextBox(editingTextBox!.id, { style: { ...editingTextBox!.style, bold: Boolean(val) } })"
                  >
                    加粗
                  </el-checkbox>
                  <el-checkbox
                    :model-value="editingTextBox!.style.italic"
                    @update:model-value="(val: any) => store.updateTextBox(editingTextBox!.id, { style: { ...editingTextBox!.style, italic: Boolean(val) } })"
                  >
                    斜体
                  </el-checkbox>
                </div>
                <el-form-item label="对齐">
                  <el-radio-group
                    :model-value="editingTextBox!.style.textAlign"
                    @update:model-value="(val: any) => store.updateTextBox(editingTextBox!.id, { style: { ...editingTextBox!.style, textAlign: val as TextBoxStyle['textAlign'] } })"
                  >
                    <el-radio value="left">左</el-radio>
                    <el-radio value="center">中</el-radio>
                    <el-radio value="right">右</el-radio>
                  </el-radio-group>
                </el-form-item>
                <el-button type="danger" plain :icon="Delete" @click="store.removeTextBox(editingTextBox!.id); editingTextBoxId = null">
                  删除文本框
                </el-button>
              </el-form>
            </div>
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
              <el-form-item label="导出清晰度">
                <el-select v-model="settings.exportScaleMode" filterable>
                  <el-option
                    v-for="option in exportScaleModeOptions"
                    :key="option.value"
                    :label="option.label"
                    :value="option.value"
                  />
                </el-select>
                <div class="export-scale-help-list" aria-label="导出清晰度选项说明">
                  <div v-for="option in exportScaleModeOptions" :key="option.value" class="export-scale-help-item">
                    <span>{{ option.label }}</span>
                    <span
                      class="export-scale-help-trigger"
                      @mouseenter="activeExportScaleHelp = option.value"
                      @mouseleave="activeExportScaleHelp = null"
                    >
                      <button
                        class="export-help"
                        type="button"
                        :aria-label="`${option.label}说明`"
                        :aria-describedby="`export-scale-help-${option.value}`"
                        @focus="activeExportScaleHelp = option.value"
                        @blur="activeExportScaleHelp = null"
                      >
                        ?
                      </button>
                      <span
                        v-show="activeExportScaleHelp === option.value"
                        :id="`export-scale-help-${option.value}`"
                        class="export-help__tooltip export-scale-help-tooltip"
                        role="tooltip"
                      >
                        {{ option.description }}
                      </span>
                    </span>
                  </div>
                </div>
              </el-form-item>
              <el-form-item v-if="settings.exportScaleMode === 'custom'" label="自定义导出倍率">
                <el-slider v-model="settings.exportPixelRatio" :min="0.5" :max="4" :step="0.1" show-input />
              </el-form-item>
              <el-form-item v-if="settings.exportFormat === 'jpg'" label="JPG 质量">
                <el-slider v-model="settings.jpegQuality" :min="0.6" :max="1" :step="0.01" show-input />
              </el-form-item>
              <el-alert
                v-else
                class="export-format-alert"
                type="info"
                :closable="false"
                title="PNG 体积主要由像素尺寸决定，目标体积模式会通过降低导出倍率进行逼近。"
              />
              <div class="export-target-toggle">
                <span>目标文件体积</span>
                <el-switch v-model="settings.targetFileSizeEnabled" />
              </div>
              <el-form-item v-if="settings.targetFileSizeEnabled">
                <template #label>
                  <span class="export-target-label">
                    目标文件体积（MB）
                    <button
                      class="export-help"
                      type="button"
                      aria-label="目标文件体积说明"
                      aria-describedby="target-file-size-help"
                    >
                      ?
                    </button>
                    <span id="target-file-size-help" class="export-help__tooltip" role="tooltip">
                      {{ targetFileSizeHelp }}
                    </span>
                  </span>
                </template>
                <el-slider v-model="settings.targetFileSizeMb" :min="1" :max="200" :step="1" show-input />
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
              <section v-if="isExporting && exportProgressDetail" class="export-progress-detail" aria-live="polite">
                <strong>{{ exportProgressDetail.message }}</strong>
                <span>
                  第 {{ exportProgressDetail.attempt }} / {{ exportProgressDetail.maxAttempts }} 次 ·
                  {{ exportProgressDetail.pixelRatio }}×
                  <template v-if="exportProgressDetail.jpegQuality !== null">
                    · JPG 质量 {{ exportProgressDetail.jpegQuality }}
                  </template>
                </span>
              </section>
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
              <el-slider v-model="previewScale" :min="0.1" :max="5" :step="0.05" />
              <el-button :icon="Refresh" size="small" @click="previewScale = 1" :disabled="previewScale === 1">100%</el-button>
            </div>
            <el-badge :value="localTitleFonts.length" :hidden="localTitleFonts.length === 0">
              <el-button :icon="Setting" @click="openFontManagerDialog">管理字体</el-button>
            </el-badge>
            <el-button :icon="Edit" :type="textToolActive ? 'primary' : 'default'" @click="textToolActive = !textToolActive">
              {{ textToolActive ? '文本工具 (开)' : '添加文本框' }}
            </el-button>
            <el-button :icon="RefreshLeft" :disabled="!store.canUndo()" @click="handleUndo">撤回</el-button>
            <el-button :icon="Refresh" @click="store.resetSettings()">重置</el-button>
            <el-button v-if="isExporting && activeExportController" type="danger" plain @click="cancelExport">
              取消导出
            </el-button>
            <el-button v-else type="success" :icon="Download" :loading="isExporting" @click="exportLongImage">
              导出 {{ appliedFormatLabel }}
            </el-button>
          </div>
        </header>

        <section class="preview-stage" :class="{ 'text-tool-active': textToolActive }">
          <div v-if="hasRenderablePreview" class="canvas-preview" :style="canvasViewportStyle">
            <canvas
              ref="previewCanvas"
              class="canvas-preview__surface"
              :style="canvasElementStyle"
              aria-label="长图 Canvas 预览"
            />
          </div>
          <div v-if="editingTextBoxId && editingTextBox" class="canvas-textarea-overlay" :style="editorOverlayStyle">
            <textarea
              ref="editorTextareaRef"
              v-model="editorText"
              class="canvas-textarea-overlay__input"
              @blur="handleEditorBlur"
              @keydown.escape.prevent="handleEditorCancel"
            />
          </div>
          <el-empty v-if="!hasRenderablePreview" class="preview-empty" description="导入头尾模板和素材后生成预览" :image-size="96" />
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
      v-model="isAddFontDialogOpen"
      class="add-font-dialog"
      title="管理字体"
      width="680px"
      :close-on-click-modal="!isAddingFont && !isSelectingFontFile"
      :close-on-press-escape="!isAddingFont && !isSelectingFontFile"
      :show-close="!isAddingFont && !isSelectingFontFile"
      @closed="resetFontManagerDialog"
    >
      <section class="font-manager-list">
        <div class="font-manager-list__header">
          <strong>已导入字体</strong>
          <el-button
            :icon="Plus"
            :disabled="!canImportCustomFonts || isAddingFont || isSelectingFontFile"
            @click="startAddFont"
          >
            新增字体
          </el-button>
        </div>
        <el-empty v-if="localTitleFonts.length === 0" description="暂无自定义字体" :image-size="56" />
        <div v-else class="font-manager-list__items">
          <div v-for="font in localTitleFonts" :key="font.id" class="font-manager-item">
            <div>
              <strong>{{ font.name }}</strong>
              <small>{{ font.fileName }} · {{ font.format.toUpperCase() }}</small>
            </div>
            <div class="font-manager-item__actions">
              <el-button
                :disabled="!canImportCustomFonts || isAddingFont || isSelectingFontFile"
                @click="startEditFont(font)"
              >
                编辑
              </el-button>
              <el-button
                type="danger"
                plain
                :disabled="isAddingFont || isSelectingFontFile"
                @click="deleteCustomTitleFont(font)"
              >
                删除
              </el-button>
            </div>
          </div>
        </div>
      </section>

      <el-divider />
      <h3 class="font-manager-editor-title">{{ isEditingFont ? '编辑字体' : '新增字体' }}</h3>
      <el-form label-position="top" @submit.prevent="addCustomTitleFont">
        <el-form-item label="字体名称" required>
          <el-input
            v-model="addFontName"
            placeholder="请输入不可重复的字体名称"
            :disabled="!canImportCustomFonts || isAddingFont"
          />
        </el-form-item>
        <el-form-item :label="isEditingFont ? '字体文件（可选）' : '字体文件'" :required="!isEditingFont">
          <div v-if="useDesktopFontFilePicker" class="font-file-picker">
            <el-button
              :icon="FolderOpened"
              :loading="isSelectingFontFile"
              :disabled="!canImportCustomFonts || isAddingFont"
              @click="selectAddFontFile"
            >
              选择字体文件
            </el-button>
            <span>{{ fontEditorFileName }}</span>
          </div>
          <div v-else class="font-file-picker">
            <input
              ref="addFontFileInput"
              class="sr-only"
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
              :disabled="!canImportCustomFonts || isAddingFont"
              @change="handleAddFontFileChange"
            />
            <el-button
              :icon="FolderOpened"
              :disabled="!canImportCustomFonts || isAddingFont"
              @click="selectWebAddFontFile"
            >
              选择字体文件
            </el-button>
            <span>{{ fontEditorFileName }}</span>
          </div>
          <small class="font-field-note">
            {{ isEditingFont ? '不重新选择文件时仅修改字体名称。' : '' }}
            支持 ttf、otf、woff、woff2 格式，单个文件最大 32 MiB
          </small>
        </el-form-item>
        <el-alert v-if="addFontError" class="add-font-dialog__error" type="error" :closable="false" :title="addFontError" />
      </el-form>
      <template #footer>
        <div class="add-font-dialog__footer">
          <el-button :disabled="isAddingFont || isSelectingFontFile" @click="cancelAddFont">取消</el-button>
          <el-button
            type="primary"
            :loading="isAddingFont"
            :disabled="!canImportCustomFonts || isAddingFont || isSelectingFontFile"
            @click="addCustomTitleFont"
          >
            {{ isEditingFont ? '保存编辑' : '确认新增' }}
          </el-button>
        </div>
      </template>
    </el-dialog>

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
