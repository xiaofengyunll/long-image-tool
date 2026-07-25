import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, ref, watch, type InjectionKey } from 'vue'
import { storeToRefs } from 'pinia'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useWorkspaceStore } from '../stores/workspace'
import { selectExportBlobSaveTarget } from '../utils/canvasExport'
import { hitTestShape, hitTestTextBox, isContentEmpty, screenToCanvas } from '../utils/canvasInteraction'
import { measureTextBoxContentHeight, renderLongImageToCanvas } from '../utils/canvasRenderer'
import {
  optimizeCanvasExport,
  resolveExportPixelRatio,
  type ExportOptimizationProgress,
} from '../utils/exportOptimizer'
import { selectDesktopImportFiles } from '../utils/desktopImportPicker'
import { getSupportedArchiveFormatLabel, supportedArchiveAccept } from '../utils/fileImport'
import { selectDesktopFontFile } from '../utils/fontFilePicker'
import {
  registerLocalTitleFont,
  resolveTitleFontById,
  supportsCustomTitleFonts,
  unregisterLocalTitleFont,
  validateTitleFontFile,
} from '../utils/fontRuntime'
import { LocalTitleFontLibrary } from '../utils/localFontLibrary'
import { formatPsbParseError, isTauriDesktopRuntime } from '../utils/psbImport'
import { derivePsbTemplateConfigPatch, matchPsbTemplateLayers } from '../utils/psbTemplate'
import { normalizeImportedSettings } from '../utils/settings'
import { getMaxShapeCornerSize, getShapeSelectionRect, getShapeSvgGeometry } from '../utils/shapeGeometry'
import {
  DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG,
  type PsbCornerRadius,
  type PsbLayerNode,
  type PsbParseErrorDto,
  type PsbTemplateLayerMatch,
  type PsbTemplateLayerNameConfig,
  type PsbTemplateLayerRole,
} from '../types/psb'
import { BUILT_IN_TITLE_FONTS, type ImportSlot, type LocalTitleFontRecord, type LongImageLayout, type RowCropRatioRule } from '../types/workspace'
import { createDefaultTextBoxStyle, type TextBox } from '../types/textBox'
import {
  getDefaultShapeSize,
  getMaxParallelogramOffset,
  roundShapeDecimal,
  type PlacedShapeElement,
  type PlacedShapeKind,
} from '../types/shape'

interface PsbLayerTreeNode extends PsbLayerNode {
  label: string
}

interface PsbLayerContextMenuState {
  visible: boolean
  x: number
  y: number
  layer: PsbLayerNode | null
}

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

type TextBoxResizeHandle = 'n' | 'e' | 's' | 'w' | 'ne' | 'se' | 'sw' | 'nw'
type ShapeResizeHandle = TextBoxResizeHandle
const MIN_SHAPE_SIZE = 8

interface TextBoxPointerOperation {
  kind: 'move' | 'resize'
  handle?: TextBoxResizeHandle
  textBoxId: string
  startClientX: number
  startClientY: number
  initialX: number
  initialY: number
  initialWidth: number
  initialHeight: number
  hasUndoSnapshot?: boolean
}

interface ShapePointerOperation {
  kind: 'move' | 'resize' | 'rotate'
  handle?: ShapeResizeHandle
  shapeId: string
  startClientX: number
  startClientY: number
  initialX: number
  initialY: number
  initialWidth: number
  initialHeight: number
  initialRotation: number
  initialStrokeWidth: number
  hasUndoSnapshot?: boolean
}

interface LineResizeInput {
  handle: ShapeResizeHandle
  initialX: number
  initialWidth: number
  initialStrokeWidth: number
  deltaX: number
  deltaY: number
  canvasWidth: number
}

interface CircleResizeInput {
  handle: ShapeResizeHandle
  initialX: number
  initialY: number
  initialDiameter: number
  deltaX: number
  deltaY: number
  canvasWidth: number
  canvasHeight: number
}

export function computeLineResizePatch(input: LineResizeInput) {
  const originalLeft = input.initialX
  const originalRight = input.initialX + input.initialWidth
  let left = originalLeft
  let right = originalRight

  if (input.handle.includes('w')) {
    left = Math.max(0, Math.min(originalLeft + input.deltaX, originalRight - 8))
  }
  if (input.handle.includes('e')) {
    right = Math.max(originalLeft + 8, Math.min(input.canvasWidth, originalRight + input.deltaX))
  }

  let strokeWidth = input.initialStrokeWidth
  if (input.handle.includes('n')) {
    strokeWidth -= input.deltaY * 2
  }
  if (input.handle.includes('s')) {
    strokeWidth += input.deltaY * 2
  }

  return {
    x: roundShapeDecimal(left),
    width: roundShapeDecimal(right - left),
    strokeWidth: roundShapeDecimal(Math.max(0, Math.min(80, strokeWidth))),
  }
}

export function computeCircleResizePatch(input: CircleResizeInput) {
  const horizontalDelta = input.handle.includes('e')
    ? input.deltaX
    : input.handle.includes('w')
      ? -input.deltaX
      : null
  const verticalDelta = input.handle.includes('s')
    ? input.deltaY
    : input.handle.includes('n')
      ? -input.deltaY
      : null
  const diameterDelta = horizontalDelta === null
    ? verticalDelta ?? 0
    : verticalDelta === null
      ? horizontalDelta
      : Math.abs(horizontalDelta) >= Math.abs(verticalDelta)
        ? horizontalDelta
        : verticalDelta

  const centerX = input.initialX + input.initialDiameter / 2
  const centerY = input.initialY + input.initialDiameter / 2
  const maxWidth = input.handle.includes('w')
    ? input.initialX + input.initialDiameter
    : input.handle.includes('e')
      ? input.canvasWidth - input.initialX
      : Math.min(centerX, input.canvasWidth - centerX) * 2
  const maxHeight = input.handle.includes('n')
    ? input.initialY + input.initialDiameter
    : input.handle.includes('s')
      ? input.canvasHeight - input.initialY
      : Math.min(centerY, input.canvasHeight - centerY) * 2
  const diameter = Math.max(MIN_SHAPE_SIZE, Math.min(maxWidth, maxHeight, input.initialDiameter + diameterDelta))
  const x = input.handle.includes('w')
    ? input.initialX + input.initialDiameter - diameter
    : input.handle.includes('e')
      ? input.initialX
      : centerX - diameter / 2
  const y = input.handle.includes('n')
    ? input.initialY + input.initialDiameter - diameter
    : input.handle.includes('s')
      ? input.initialY
      : centerY - diameter / 2

  return {
    x: roundShapeDecimal(x),
    y: roundShapeDecimal(y),
    width: roundShapeDecimal(diameter),
    height: roundShapeDecimal(diameter),
  }
}

interface AnimationFrameThrottleOptions {
  requestFrame?: (callback: FrameRequestCallback) => number
  cancelFrame?: (frameId: number) => void
}

export function createAsyncAnimationFrameThrottle(
  task: () => void | Promise<void>,
  options: AnimationFrameThrottleOptions = {},
) {
  const requestFrame = options.requestFrame ?? ((callback: FrameRequestCallback) => window.requestAnimationFrame(callback))
  const cancelFrame = options.cancelFrame ?? ((frameId: number) => window.cancelAnimationFrame(frameId))
  let frameId: number | null = null
  let running = false
  let pending = false
  let disposed = false

  async function runTask() {
    try {
      await task()
    } finally {
      running = false
      if (pending && !disposed) {
        schedule()
      }
    }
  }

  function schedule() {
    if (disposed) return

    pending = true
    if (frameId !== null || running) return

    frameId = requestFrame(() => {
      frameId = null
      if (disposed || !pending) return

      pending = false
      running = true
      void runTask()
    })
  }

  function clear() {
    pending = false
    if (frameId !== null) {
      cancelFrame(frameId)
      frameId = null
    }
  }

  function cancel() {
    disposed = true
    clear()
  }

  return { schedule, clear, cancel }
}

export function clampShapePlacementPoint(
  point: { x: number; y: number },
  canvasWidth: number,
  canvasHeight: number,
  kind: PlacedShapeKind,
) {
  const shapeSize = getDefaultShapeSize(kind)
  return {
    x: Math.min(point.x, Math.max(0, canvasWidth - shapeSize.width)),
    y: Math.min(point.y, Math.max(0, canvasHeight - shapeSize.height)),
  }
}

export function shouldSelectShapeForCanvasClick(textToolActive: boolean, hasShapeHit: boolean) {
  return hasShapeHit && !textToolActive
}

export function getHorizontallyCenteredShapeX(canvasWidth: number, shapeWidth: number) {
  return roundShapeDecimal(Math.max(0, (canvasWidth - shapeWidth) / 2))
}

export const importCards: Array<{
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
    description: '可选，导入长图底部固定模板图',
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
    description: '可选，恢复图片和样式配置',
    accept: '.json,application/json',
  },
]

export const moduleBorderStyleOptions = [
  { label: '实线', value: 'solid' },
  { label: '虚线', value: 'dashed' },
  { label: '点线', value: 'dotted' },
  { label: '无边框', value: 'none' },
]

export const exportScaleModeOptions = [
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

export function createWorkspaceContext() {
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
    placedShapes,
    renderRevision,
    settings,
    textBoxes,
  } = storeToRefs(store)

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
  const textBoxFontOptions = computed(() =>
    titleFontOptions.value
      .map((font) => {
        const resolution = resolveTitleFontById(font.id)
        return resolution.status === 'available'
          ? {
              id: resolution.id,
              name: resolution.name,
              fontFamily: resolution.fontFamily,
              source: resolution.source,
            }
          : null
      })
      .filter((font): font is NonNullable<typeof font> => font !== null),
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

  const targetFileSizeHelp = '该大小非精确值，实际导出图片大小会存在小幅度偏差'
  const activeExportScaleHelp = ref<string | null>(null)
  const rowCropPanelOpen = ref(false)
  const rowCropRuleCount = computed(() => settings.value.rowCropRatios.length)
  const previewScaleValue = ref(0.58)
  const previewScale = computed({
    get: () => previewScaleValue.value,
    set: (scale: number) => updatePreviewScale(scale),
  })
  const previewCanvas = ref<HTMLCanvasElement | null>(null)
  const textToolActive = ref(false)
  const shapeToolActive = ref(false)
  const selectedShapeKind = ref<PlacedShapeKind>('rect')
  const editingTextBoxId = ref<string | null>(null)
  const editingShapeId = ref<string | null>(null)
  const liveShapeId = ref<string | null>(null)
  const editorText = ref('')
  const editorTextareaRef = ref<HTMLTextAreaElement | null>(null)
  const editorOriginalText = ref('')
  const removeEditingTextBoxOnCancel = ref(false)
  const textBoxPointerOperation = ref<TextBoxPointerOperation | null>(null)
  const shapePointerOperation = ref<ShapePointerOperation | null>(null)
  const isExporting = ref(false)
  const exportProgressDetail = ref<ExportOptimizationProgress | null>(null)
  const isConfigExporting = ref(false)
  const isSelectingImport = ref(false)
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
  const useDesktopImportPicker = computed(() => isTauriDesktopRuntime())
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
    width: `${Math.max(1, estimatedCanvasWidth.value * previewScale.value)}px`,
    height: `${Math.max(1, estimatedCanvasHeight.value * previewScale.value)}px`,
  }))
  const previewRenderPixelRatio = computed(() => {
    const deviceRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    const layoutPixels = Math.max(1, estimatedCanvasWidth.value * estimatedCanvasHeight.value)
    const desiredRatio =
      previewScale.value > 1
        ? previewScale.value * deviceRatio
        : Math.max(2, deviceRatio)
    const pixelBudgetRatio = Math.sqrt(PREVIEW_RENDER_PIXEL_BUDGET / layoutPixels)
    const limitedRatio = Math.min(PREVIEW_RENDER_MAX_PIXEL_RATIO, desiredRatio, pixelBudgetRatio)
    return Math.max(1, Math.floor(limitedRatio * 4) / 4)
  })
  let activeRenderController: AbortController | null = null
  const activeExportController = ref<AbortController | null>(null)
  let renderSequence = 0
  let settingsSyncTimer: ReturnType<typeof setTimeout> | null = null
  let textBoxHeightSyncFrame: number | null = null
  let previewScrollRestoreFrame: number | null = null
  let textBoxHeightSyncQueued = false
  let pendingTextBoxHeightSyncOptions: { refreshPreview?: boolean; recordUndo?: boolean } = {}
  const PREVIEW_RENDER_MAX_PIXEL_RATIO = 6
  const PREVIEW_RENDER_PIXEL_BUDGET = 48_000_000
  const previewRenderThrottle = createAsyncAnimationFrameThrottle(renderPreview)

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
    () =>
      [
        renderRevision.value,
        estimatedCanvasWidth.value,
        estimatedCanvasHeight.value,
        hasRenderablePreview.value,
        previewRenderPixelRatio.value,
      ] as const,
    () => {
      scheduleRenderPreview()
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
    return textBoxes.value.find((tb) => tb.id === editingTextBoxId.value) ?? null
  })
  const editingShape = computed(() => {
    if (!editingShapeId.value) return null
    return placedShapes.value.find((shape) => shape.id === editingShapeId.value) ?? null
  })
  const liveShape = computed(() => {
    if (!liveShapeId.value) return null
    return placedShapes.value.find((shape) => shape.id === liveShapeId.value) ?? null
  })

  const editorOverlayStyle = computed(() => {
    const tb = editingTextBox.value
    if (!tb) return { display: 'none' }
    const scale = previewScale.value
    return {
      left: `${tb.x * scale}px`,
      top: `${tb.y * scale}px`,
      width: `${Math.max(tb.width, MIN_TEXT_BOX_WIDTH) * scale}px`,
      height: `${Math.max(1, tb.height) * scale}px`,
      fontSize: `${tb.style.fontSize * scale}px`,
      fontWeight: tb.style.bold ? '700' : '400',
      fontStyle: tb.style.italic ? 'italic' : 'normal',
      fontFamily: tb.style.fontFamily,
      color: tb.style.color,
      textAlign: tb.style.textAlign,
      lineHeight: String(tb.style.lineHeight),
    }
  })

  const DEFAULT_TEXT_BOX_WIDTH = 200
  const DEFAULT_TEXT_BOX_STYLE = createDefaultTextBoxStyle()
  const DEFAULT_TEXT_BOX_HEIGHT = Math.round(DEFAULT_TEXT_BOX_STYLE.fontSize * DEFAULT_TEXT_BOX_STYLE.lineHeight)
  const MIN_TEXT_BOX_WIDTH = 10
  const shapeKindOptions: Array<{ label: string; value: PlacedShapeKind }> = [
    { label: '矩形', value: 'rect' },
    { label: '圆形', value: 'circle' },
    { label: '椭圆', value: 'ellipse' },
    { label: '三角形', value: 'triangle' },
    { label: '线条', value: 'line' },
    { label: '平行四边形', value: 'parallelogram' },
  ]

  function isPointerInsideCanvas(event: MouseEvent, canvasRect: DOMRect) {
    return (
      event.clientX >= canvasRect.left &&
      event.clientX <= canvasRect.right &&
      event.clientY >= canvasRect.top &&
      event.clientY <= canvasRect.bottom
    )
  }

  function clampCanvasPoint(point: { x: number; y: number }) {
    return {
      x: Math.max(0, Math.min(estimatedCanvasWidth.value, point.x)),
      y: Math.max(0, Math.min(estimatedCanvasHeight.value, point.y)),
    }
  }

  function updatePreviewScale(scale: number) {
    const nextScale = Math.round(Math.max(0.1, Math.min(5, scale)) * 100) / 100
    if (nextScale === previewScaleValue.value) return

    const scrollRatio = capturePreviewScrollRatio()
    previewScaleValue.value = nextScale
    restorePreviewScrollRatioAfterLayout(scrollRatio)
  }

  function capturePreviewScrollRatio() {
    const stage = document.querySelector<HTMLElement>('.preview-stage')
    if (!stage) {
      return null
    }

    return {
      left: stage.scrollWidth > 0 ? (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth : 0.5,
      top: stage.scrollHeight > 0 ? (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight : 0.5,
    }
  }

  function restorePreviewScrollRatioAfterLayout(scrollRatio: { left: number; top: number } | null) {
    if (!scrollRatio || typeof window === 'undefined') return

    nextTick(() => {
      if (previewScrollRestoreFrame !== null) {
        window.cancelAnimationFrame(previewScrollRestoreFrame)
      }

      previewScrollRestoreFrame = window.requestAnimationFrame(() => {
        previewScrollRestoreFrame = null
        const stage = document.querySelector<HTMLElement>('.preview-stage')
        if (!stage) return

        const maxScrollLeft = Math.max(0, stage.scrollWidth - stage.clientWidth)
        const maxScrollTop = Math.max(0, stage.scrollHeight - stage.clientHeight)
        stage.scrollLeft = Math.max(0, Math.min(maxScrollLeft, stage.scrollWidth * scrollRatio.left - stage.clientWidth / 2))
        stage.scrollTop = Math.max(0, Math.min(maxScrollTop, stage.scrollHeight * scrollRatio.top - stage.clientHeight / 2))
      })
    })
  }

  function handleCanvasMouseDown(event: MouseEvent) {
    if (editingTextBoxId.value || editingShapeId.value) return
    if (event.button !== 0) return

    const canvas = previewCanvas.value
    if (!canvas) return

    const canvasRect = canvas.getBoundingClientRect()
    if (!isPointerInsideCanvas(event, canvasRect)) return

    const canvasPos = clampCanvasPoint(screenToCanvas(event.clientX, event.clientY, canvasRect, previewScale.value))
    const hit = hitTestTextBox(canvasPos.x, canvasPos.y, textBoxes.value)

    if (hit) {
      event.preventDefault()
      event.stopPropagation()
      textToolActive.value = false
      shapeToolActive.value = false
      enterEditMode(hit.id)
      return
    }

    const shapeHit = hitTestShape(canvasPos.x, canvasPos.y, placedShapes.value)
    const shouldSelectShape = shouldSelectShapeForCanvasClick(textToolActive.value, Boolean(shapeHit))
    if (shapeHit && shouldSelectShape) {
      event.preventDefault()
      event.stopPropagation()
      textToolActive.value = false
      shapeToolActive.value = false
      enterShapeEditMode(shapeHit.id)
      return
    }

    if (shapeToolActive.value) {
      event.preventDefault()
      event.stopPropagation()
      const shapeOrigin = clampShapePlacementPoint(
        canvasPos,
        estimatedCanvasWidth.value,
        estimatedCanvasHeight.value,
        selectedShapeKind.value,
      )
      const x = shapeOrigin.x
      const y = shapeOrigin.y
      const originalShapeCount = placedShapes.value.length
      store.addShape(selectedShapeKind.value, x, y)
      shapeToolActive.value = false
      if (placedShapes.value.length > originalShapeCount) {
        const shape = placedShapes.value.at(-1)
        if (shape) {
          enterShapeEditMode(shape.id)
        }
      }
      return
    }

    if (!textToolActive.value) return
    event.preventDefault()
    event.stopPropagation()

    const originalTextBoxCount = textBoxes.value.length
    const x = Math.min(canvasPos.x, Math.max(0, estimatedCanvasWidth.value - DEFAULT_TEXT_BOX_WIDTH))
    const y = Math.min(canvasPos.y, Math.max(0, estimatedCanvasHeight.value - DEFAULT_TEXT_BOX_HEIGHT))
    const width = Math.min(DEFAULT_TEXT_BOX_WIDTH, estimatedCanvasWidth.value - x)
    const height = Math.min(DEFAULT_TEXT_BOX_HEIGHT, estimatedCanvasHeight.value - y)
    store.addTextBox(x, y, width, height)
    textToolActive.value = false

    if (textBoxes.value.length <= originalTextBoxCount) return

    const newBox = textBoxes.value.at(-1)
    if (newBox) {
      enterEditMode(newBox.id, { removeOnCancel: true })
    }
  }

  const shapeOverlayStyle = computed(() => {
    const shape = editingShape.value
    if (!shape) return { display: 'none' }
    const scale = previewScale.value
    const selectionRect = getShapeSelectionRect(shape)
    return {
      left: `${selectionRect.x * scale}px`,
      top: `${selectionRect.y * scale}px`,
      width: `${Math.max(selectionRect.width, MIN_SHAPE_SIZE) * scale}px`,
      height: `${Math.max(selectionRect.height, 1) * scale}px`,
      transform: `rotate(${shape.rotation}deg)`,
    }
  })
  const shapeLiveStyle = computed(() => {
    const shape = liveShape.value
    if (!shape) return { display: 'none' }
    const scale = previewScale.value
    return {
      left: `${shape.x * scale}px`,
      top: `${shape.y * scale}px`,
      width: `${shape.width * scale}px`,
      height: `${shape.height * scale}px`,
      opacity: shape.opacity,
      transform: `rotate(${shape.rotation}deg)`,
    }
  })
  const shapeSvgGeometry = computed(() => liveShape.value ? getShapeSvgGeometry(liveShape.value) : null)
  const editingShapeMaxOffset = computed(() => editingShape.value
    ? getMaxParallelogramOffset(editingShape.value.width)
    : 0)
  const editingShapeMaxCornerSize = computed(() => editingShape.value
    ? getMaxShapeCornerSize(editingShape.value)
    : 0)

  function handleTextBoxMovePointerDown(event: PointerEvent) {
    const tb = editingTextBox.value
    if (!tb) return

    startTextBoxPointerOperation(event, {
      kind: 'move',
      textBoxId: tb.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      initialX: tb.x,
      initialY: tb.y,
      initialWidth: tb.width,
      initialHeight: tb.height,
    })
  }

  function handleTextBoxResizePointerDown(handle: TextBoxResizeHandle, event: PointerEvent) {
    const tb = editingTextBox.value
    if (!tb) return

    startTextBoxPointerOperation(event, {
      kind: 'resize',
      handle,
      textBoxId: tb.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      initialX: tb.x,
      initialY: tb.y,
      initialWidth: tb.width,
      initialHeight: tb.height,
    })
  }

  function startTextBoxPointerOperation(event: PointerEvent, operation: TextBoxPointerOperation) {
    event.preventDefault()
    event.stopPropagation()
    textBoxPointerOperation.value = operation
    document.addEventListener('pointermove', handleTextBoxPointerMove)
    document.addEventListener('pointerup', handleTextBoxPointerUp)
    document.addEventListener('pointercancel', handleTextBoxPointerUp)
  }

  function handleTextBoxPointerMove(event: PointerEvent) {
    const operation = textBoxPointerOperation.value
    if (!operation) return

    event.preventDefault()
    const deltaX = (event.clientX - operation.startClientX) / previewScale.value
    const deltaY = (event.clientY - operation.startClientY) / previewScale.value

    if (!operation.hasUndoSnapshot) {
      store.pushUndoSnapshot()
      operation.hasUndoSnapshot = true
    }

    if (operation.kind === 'move') {
      const maxX = Math.max(0, estimatedCanvasWidth.value - operation.initialWidth)
      const maxY = Math.max(0, estimatedCanvasHeight.value - operation.initialHeight)
      store.updateTextBox(operation.textBoxId, {
        x: roundShapeDecimal(Math.max(0, Math.min(maxX, operation.initialX + deltaX))),
        y: roundShapeDecimal(Math.max(0, Math.min(maxY, operation.initialY + deltaY))),
      }, { recordUndo: false, refreshPreview: false })
      return
    }

    const handle = operation.handle
    if (!handle) return

    const originalLeft = operation.initialX
    const originalRight = operation.initialX + operation.initialWidth
    let left = originalLeft
    let right = originalRight

    if (handle.includes('w')) {
      left = Math.max(0, Math.min(originalLeft + deltaX, originalRight - MIN_TEXT_BOX_WIDTH))
    }
    if (handle.includes('e')) {
      right = Math.max(originalLeft + MIN_TEXT_BOX_WIDTH, Math.min(estimatedCanvasWidth.value, originalRight + deltaX))
    }

    store.updateTextBox(operation.textBoxId, {
      x: roundShapeDecimal(left),
      width: roundShapeDecimal(right - left),
    }, { recordUndo: false, refreshPreview: false })
  }

  function handleTextBoxPointerUp() {
    if (!textBoxPointerOperation.value) return
    textBoxPointerOperation.value = null
    document.removeEventListener('pointermove', handleTextBoxPointerMove)
    document.removeEventListener('pointerup', handleTextBoxPointerUp)
    document.removeEventListener('pointercancel', handleTextBoxPointerUp)
  }

  function handleShapeMovePointerDown(event: PointerEvent) {
    const shape = editingShape.value
    if (!shape) return

    startShapePointerOperation(event, {
      kind: 'move',
      shapeId: shape.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      initialX: shape.x,
      initialY: shape.y,
      initialWidth: shape.width,
      initialHeight: shape.height,
      initialRotation: shape.rotation,
      initialStrokeWidth: shape.strokeWidth,
    })
  }

  function handleShapeResizePointerDown(handle: ShapeResizeHandle, event: PointerEvent) {
    const shape = editingShape.value
    if (!shape) return

    startShapePointerOperation(event, {
      kind: 'resize',
      handle,
      shapeId: shape.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      initialX: shape.x,
      initialY: shape.y,
      initialWidth: shape.width,
      initialHeight: shape.height,
      initialRotation: shape.rotation,
      initialStrokeWidth: shape.strokeWidth,
    })
  }

  function handleShapeRotatePointerDown(event: PointerEvent) {
    const shape = editingShape.value
    if (!shape) return

    startShapePointerOperation(event, {
      kind: 'rotate',
      shapeId: shape.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      initialX: shape.x,
      initialY: shape.y,
      initialWidth: shape.width,
      initialHeight: shape.height,
      initialRotation: shape.rotation,
      initialStrokeWidth: shape.strokeWidth,
    })
  }

  function startShapePointerOperation(event: PointerEvent, operation: ShapePointerOperation) {
    event.preventDefault()
    event.stopPropagation()
    shapePointerOperation.value = operation
    document.addEventListener('pointermove', handleShapePointerMove)
    document.addEventListener('pointerup', handleShapePointerUp)
    document.addEventListener('pointercancel', handleShapePointerUp)
  }

  function handleShapePointerMove(event: PointerEvent) {
    const operation = shapePointerOperation.value
    if (!operation) return

    event.preventDefault()
    if (!operation.hasUndoSnapshot) {
      store.pushUndoSnapshot()
      operation.hasUndoSnapshot = true
    }

    const deltaX = (event.clientX - operation.startClientX) / previewScale.value
    const deltaY = (event.clientY - operation.startClientY) / previewScale.value

    if (operation.kind === 'move') {
      const maxX = Math.max(0, estimatedCanvasWidth.value - operation.initialWidth)
      const maxY = Math.max(0, estimatedCanvasHeight.value - operation.initialHeight)
      store.updateShape(operation.shapeId, {
        x: roundShapeDecimal(Math.max(0, Math.min(maxX, operation.initialX + deltaX))),
        y: roundShapeDecimal(Math.max(0, Math.min(maxY, operation.initialY + deltaY))),
      }, { recordUndo: false, refreshPreview: false })
      return
    }

    if (operation.kind === 'rotate') {
      const canvas = previewCanvas.value
      if (!canvas) return
      const canvasRect = canvas.getBoundingClientRect()
      const centerX = (operation.initialX + operation.initialWidth / 2) * previewScale.value + canvasRect.left
      const centerY = (operation.initialY + operation.initialHeight / 2) * previewScale.value + canvasRect.top
      const angle = Math.atan2(event.clientY - centerY, event.clientX - centerX) * 180 / Math.PI + 90
      store.updateShape(
        operation.shapeId,
        { rotation: Math.round(angle) },
        { recordUndo: false, refreshPreview: false },
      )
      return
    }

    const handle = operation.handle
    if (!handle) return

    const activeShape = placedShapes.value.find((shape) => shape.id === operation.shapeId)
    if (activeShape?.kind === 'line') {
      store.updateShape(
        operation.shapeId,
        computeLineResizePatch({
          handle,
          initialX: operation.initialX,
          initialWidth: operation.initialWidth,
          initialStrokeWidth: operation.initialStrokeWidth,
          deltaX,
          deltaY,
          canvasWidth: estimatedCanvasWidth.value,
        }),
        { recordUndo: false, refreshPreview: false },
      )
      return
    }

    if (activeShape?.kind === 'circle') {
      store.updateShape(
        operation.shapeId,
        computeCircleResizePatch({
          handle,
          initialX: operation.initialX,
          initialY: operation.initialY,
          initialDiameter: operation.initialWidth,
          deltaX,
          deltaY,
          canvasWidth: estimatedCanvasWidth.value,
          canvasHeight: estimatedCanvasHeight.value,
        }),
        { recordUndo: false, refreshPreview: false },
      )
      return
    }

    const originalLeft = operation.initialX
    const originalTop = operation.initialY
    const originalRight = operation.initialX + operation.initialWidth
    const originalBottom = operation.initialY + operation.initialHeight
    let left = originalLeft
    let top = originalTop
    let right = originalRight
    let bottom = originalBottom

    if (handle.includes('w')) {
      left = Math.max(0, Math.min(originalLeft + deltaX, originalRight - MIN_SHAPE_SIZE))
    }
    if (handle.includes('e')) {
      right = Math.max(originalLeft + MIN_SHAPE_SIZE, Math.min(estimatedCanvasWidth.value, originalRight + deltaX))
    }
    if (handle.includes('n')) {
      top = Math.max(0, Math.min(originalTop + deltaY, originalBottom - MIN_SHAPE_SIZE))
    }
    if (handle.includes('s')) {
      bottom = Math.max(originalTop + MIN_SHAPE_SIZE, Math.min(estimatedCanvasHeight.value, originalBottom + deltaY))
    }

    store.updateShape(operation.shapeId, {
      x: roundShapeDecimal(left),
      y: roundShapeDecimal(top),
      width: roundShapeDecimal(right - left),
      height: roundShapeDecimal(bottom - top),
    }, { recordUndo: false, refreshPreview: false })
  }

  function handleShapePointerUp() {
    const operation = shapePointerOperation.value
    if (!operation) return
    shapePointerOperation.value = null
    document.removeEventListener('pointermove', handleShapePointerMove)
    document.removeEventListener('pointerup', handleShapePointerUp)
    document.removeEventListener('pointercancel', handleShapePointerUp)
    if (operation.hasUndoSnapshot) {
      store.requestPreviewRefresh()
    }
  }

  function measureEditingTextareaContentHeight() {
    const textarea = editorTextareaRef.value
    const tb = editingTextBox.value
    if (!textarea || !tb) return null

    const probe = textarea.cloneNode() as HTMLTextAreaElement
    probe.value = editorText.value
    probe.style.position = 'fixed'
    probe.style.left = '-9999px'
    probe.style.top = '0'
    probe.style.width = `${tb.width}px`
    probe.style.height = '0px'
    probe.style.minHeight = '0'
    probe.style.fontFamily = tb.style.fontFamily
    probe.style.fontSize = `${tb.style.fontSize}px`
    probe.style.fontStyle = tb.style.italic ? 'italic' : 'normal'
    probe.style.fontWeight = tb.style.bold ? '700' : '400'
    probe.style.lineHeight = String(tb.style.lineHeight)
    probe.style.visibility = 'hidden'
    probe.style.pointerEvents = 'none'
    probe.style.overflow = 'hidden'
    document.body.appendChild(probe)
    const scrollHeight = Math.ceil(probe.scrollHeight)
    document.body.removeChild(probe)

    return scrollHeight
  }

  function syncEditingTextBoxHeight(options: { refreshPreview?: boolean; recordUndo?: boolean } = {}) {
    const textBoxId = editingTextBoxId.value
    const tb = editingTextBox.value
    if (!textBoxId || !tb) return

    const measuredHeight = Math.max(
      measureTextBoxContentHeight({
        text: editorText.value,
        width: tb.width,
        style: tb.style,
      }),
      measureEditingTextareaContentHeight() ?? 0,
    )

    const maxHeight = Math.max(1, estimatedCanvasHeight.value - tb.y)
    const nextHeight = Math.min(measuredHeight, maxHeight)

    if (Math.abs(nextHeight - tb.height) > 0.5) {
      store.updateTextBox(textBoxId, { height: nextHeight }, { ...options, recordUndo: options.recordUndo ?? false })
    }
  }

  function syncEditingTextBoxHeightAfterLayout(options: { refreshPreview?: boolean; recordUndo?: boolean } = {}) {
    pendingTextBoxHeightSyncOptions = {
      refreshPreview:
        pendingTextBoxHeightSyncOptions.refreshPreview === false && options.refreshPreview === false
          ? false
          : options.refreshPreview,
      recordUndo:
        pendingTextBoxHeightSyncOptions.recordUndo === true || options.recordUndo === true
          ? true
          : options.recordUndo,
    }

    if (textBoxHeightSyncFrame !== null || textBoxHeightSyncQueued) {
      return
    }

    textBoxHeightSyncQueued = true
    nextTick(() => {
      textBoxHeightSyncQueued = false
      if (textBoxHeightSyncFrame !== null) {
        return
      }

      textBoxHeightSyncFrame = window.requestAnimationFrame(() => {
        const nextOptions = pendingTextBoxHeightSyncOptions
        pendingTextBoxHeightSyncOptions = {}
        textBoxHeightSyncFrame = null
        syncEditingTextBoxHeight(nextOptions)
      })
    })
  }

  function enterEditMode(textBoxId: string, options: { removeOnCancel?: boolean } = {}) {
    const tb = textBoxes.value.find((t) => t.id === textBoxId)
    if (!tb) return
    editingTextBoxId.value = textBoxId
    editingShapeId.value = null
    editorText.value = tb.text
    editorOriginalText.value = tb.text
    removeEditingTextBoxOnCancel.value = Boolean(options.removeOnCancel)
  }

  function enterShapeEditMode(shapeId: string) {
    const shape = placedShapes.value.find((item) => item.id === shapeId)
    if (!shape) return
    if (editingTextBoxId.value && !commitEditorText()) {
      exitEditMode()
    } else {
      exitEditMode()
    }
    editingShapeId.value = shapeId
    liveShapeId.value = shapeId
    scheduleRenderPreview()
  }

  function exitEditMode() {
    editingTextBoxId.value = null
    editorText.value = ''
    editorOriginalText.value = ''
    removeEditingTextBoxOnCancel.value = false
  }

  function exitShapeEditMode() {
    if (!editingShapeId.value) return
    editingShapeId.value = null
    scheduleRenderPreview()
  }

  function commitEditorText() {
    const textBoxId = editingTextBoxId.value
    if (!textBoxId) return false

    if (isContentEmpty(editorText.value)) {
      store.removeTextBox(textBoxId)
      return false
    }

    store.updateTextBox(textBoxId, { text: editorText.value })
    return true
  }

  function isTextBoxConfigInteractionTarget(target: Element | null) {
    return Boolean(
      target?.closest(
        [
          '.control-panel',
          '.canvas-textarea-overlay',
          '.el-popper',
          '.el-overlay',
          '.el-select-dropdown',
          '.el-color-dropdown',
          '.el-picker__popper',
        ].join(','),
      ),
    )
  }

  function deselectEditingTextBox() {
    if (!editingTextBoxId.value) return

    if (!commitEditorText()) {
      exitEditMode()
      return
    }

    exitEditMode()
  }

  function deselectEditingShape() {
    exitShapeEditMode()
  }

  /**
   * When the user clicks inside a safe zone (sidebar, popover, etc.),
   * handleDocumentMouseDown records it here so handleEditorBlur can
   * ignore the subsequent blur event even when the click target itself
   * isn't focusable (e.g. plain divs, section headers).
   */
  let safeMouseDownTarget: Element | null = null

  function rememberTextBoxConfigInteractionTarget(target: Element | null) {
    if (!target || !editingTextBoxId.value) return

    safeMouseDownTarget = target
    // Keep the fallback through the browser's blur/focus sequence for this
    // pointer interaction, then clear it if handleEditorBlur did not consume it.
    window.setTimeout(() => {
      if (safeMouseDownTarget === target) {
        safeMouseDownTarget = null
      }
    }, 0)
  }

  function handleTextBoxConfigPointerDown(event: PointerEvent) {
    const target =
      event.target instanceof Element
        ? event.target
        : event.currentTarget instanceof Element
          ? event.currentTarget
          : null

    rememberTextBoxConfigInteractionTarget(target)
  }

  function handleEditorBlur(event?: FocusEvent) {
    if (!editingTextBoxId.value) return

    const blurTarget =
      event?.relatedTarget instanceof Element ? event.relatedTarget : safeMouseDownTarget

    const shouldKeepEditing =
      blurTarget instanceof Element && isTextBoxConfigInteractionTarget(blurTarget)

    safeMouseDownTarget = null

    if (!commitEditorText()) {
      exitEditMode()
      return
    }

    if (!shouldKeepEditing) {
      exitEditMode()
    }
  }

  function handleEditorCancel() {
    const textBoxId = editingTextBoxId.value
    if (!textBoxId) return

    if (removeEditingTextBoxOnCancel.value) {
      store.removeTextBox(textBoxId)
    } else {
      store.updateTextBox(textBoxId, { text: editorOriginalText.value })
    }
    exitEditMode()
  }

  function deleteEditingTextBox() {
    const textBoxId = editingTextBoxId.value
    if (!textBoxId) return

    store.removeTextBox(textBoxId)
    exitEditMode()
  }

  function updateEditingTextBox(patch: Partial<TextBox>) {
    const textBoxId = editingTextBoxId.value
    if (!textBoxId) return

    // The selected text box is already represented by the HTML editor layer.
    // Keep continuous controls off the expensive long-image Canvas path; the
    // editing-id watcher commits the final state once editing ends.
    store.updateTextBox(textBoxId, patch, { refreshPreview: false })
  }

  function centerEditingTextBoxHorizontally() {
    const textBox = editingTextBox.value
    if (!textBox) return

    updateEditingTextBox({
      x: getHorizontallyCenteredShapeX(estimatedCanvasWidth.value, textBox.width),
    })
  }

  watch(editingTextBoxId, (id) => {
    if (id) {
      nextTick(() => {
        editorTextareaRef.value?.focus()
        editorTextareaRef.value?.setSelectionRange(editorText.value.length, editorText.value.length)
        syncEditingTextBoxHeight()
        const editor = document.querySelector('.text-box-editor.is-editing')
        editor?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    }
    scheduleRenderPreview()
  })

  watch(editorText, (text) => {
    if (!editingTextBoxId.value) return
    store.updateTextBox(editingTextBoxId.value, { text }, { refreshPreview: false })
    syncEditingTextBoxHeightAfterLayout({ refreshPreview: false })
  })

  watch(
    () => [
      editingTextBox.value?.width,
      editingTextBox.value?.style.fontFamily,
      editingTextBox.value?.style.fontSize,
      editingTextBox.value?.style.lineHeight,
      editingTextBox.value?.style.bold,
      editingTextBox.value?.style.italic,
    ],
    () => {
      if (editingTextBoxId.value) {
        syncEditingTextBoxHeightAfterLayout({ refreshPreview: false })
      }
    },
    { flush: 'post' },
  )

  onMounted(() => {
    document.addEventListener('mousedown', handleDocumentMouseDown)
    document.addEventListener('keydown', handleDocumentKeydown)
    const stage = document.querySelector<HTMLElement>('.preview-stage')
    stage?.addEventListener('wheel', handlePreviewWheel, { passive: false })
    stage?.addEventListener('mousedown', handleCanvasMouseDown as EventListener)
    void loadLocalTitleFonts()
  })

  onBeforeUnmount(() => {
    if (settingsSyncTimer) clearTimeout(settingsSyncTimer)
    previewRenderThrottle.cancel()
    activeRenderController?.abort()
    activeExportController.value?.abort()
    handleTextBoxPointerUp()
    if (textBoxHeightSyncFrame !== null) {
      window.cancelAnimationFrame(textBoxHeightSyncFrame)
      textBoxHeightSyncFrame = null
    }
    if (previewScrollRestoreFrame !== null) {
      window.cancelAnimationFrame(previewScrollRestoreFrame)
      previewScrollRestoreFrame = null
    }
    textBoxHeightSyncQueued = false
    document.removeEventListener('mousedown', handleDocumentMouseDown)
    document.removeEventListener('keydown', handleDocumentKeydown)
    const stage = document.querySelector<HTMLElement>('.preview-stage')
    stage?.removeEventListener('wheel', handlePreviewWheel)
    stage?.removeEventListener('mousedown', handleCanvasMouseDown as EventListener)
  })

  async function handleFileChange(event: Event, slot: ImportSlot) {
    const input = event.target as HTMLInputElement
    try {
      await store.recordImport(slot, input.files)
    } finally {
      input.value = ''
    }
  }

  async function handleImportCardClick(slot: ImportSlot) {
    if (!useDesktopImportPicker.value || isSelectingImport.value) {
      return
    }

    try {
      isSelectingImport.value = true
      const files = await selectDesktopImportFiles(slot)
      if (files) {
        await store.recordImport(slot, files)
      }
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : '导入文件选择失败')
    } finally {
      isSelectingImport.value = false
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

    if (shapePointerOperation.value) {
      return
    }

    if (editingShapeId.value) {
      if (isTextBoxConfigInteractionTarget(target)) {
        return
      }
      deselectEditingShape()
      return
    }

    if (!editingTextBoxId.value || textBoxPointerOperation.value) {
      return
    }

    if (isTextBoxConfigInteractionTarget(target)) {
      rememberTextBoxConfigInteractionTarget(target)
      return
    }

    safeMouseDownTarget = null
    deselectEditingTextBox()
  }

  function handleDocumentKeydown(event: KeyboardEvent) {
    if (event.key === 'Delete' && editingShapeId.value && !shapePointerOperation.value) {
      event.preventDefault()
      deleteEditingShape()
      return
    }

    if (event.key === 'Delete' && editingTextBoxId.value && !textBoxPointerOperation.value) {
      event.preventDefault()
      deleteEditingTextBox()
      return
    }

    if (event.key === 'Escape') {
      if (editingTextBoxId.value) {
        handleEditorCancel()
        return
      }
      if (editingShapeId.value) {
        exitShapeEditMode()
        return
      }
      closePsbLayerContextMenu()
    }

    if (event.ctrlKey && !event.shiftKey && !event.metaKey) {
      if (event.key === '=' || event.key === '+') {
        event.preventDefault()
        previewScale.value += 0.1
        return
      }
      if (event.key === '-') {
        event.preventDefault()
        previewScale.value -= 0.1
        return
      }
      if (event.key === '0') {
        event.preventDefault()
        previewScale.value = 1
        return
      }
    }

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
    if (editingTextBoxId.value || editingShapeId.value) return
    const wheelEvent = event as WheelEvent
    if (!wheelEvent.ctrlKey) return
    event.preventDefault()
    const delta = -Math.sign(wheelEvent.deltaY) * 0.05
    previewScale.value += delta
  }

  function handleUndo() {
    const undone = store.undo()
    if (!undone) {
      ElMessage.info('没有可以撤回的操作')
    }
  }

  function resetWorkspace() {
    activeRenderController?.abort()
    activeRenderController = null
    cancelExport()
    handleTextBoxPointerUp()
    handleShapePointerUp()
    exitEditMode()
    exitShapeEditMode()
    textToolActive.value = false
    shapeToolActive.value = false
    rowCropPanelOpen.value = false
    isPsbTemplateDialogOpen.value = false
    isPsbTemplateGenerating.value = false
    psbTemplateLayerNames.value = { ...DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG }
    closePsbLayerContextMenu()
    resetFontManagerDialog()
    store.resetSettings()
  }

  function getPreviewRenderLayout(): LongImageLayout {
    const textBoxId = editingTextBoxId.value
    const shapeId = editingShapeId.value
    const layout = longImageLayout.value
    if (!textBoxId && !shapeId) {
      return layout
    }

    return {
      ...layout,
      textBoxes: textBoxId ? layout.textBoxes.filter((textBox) => textBox.id !== textBoxId) : layout.textBoxes,
      placedShapes: shapeId ? layout.placedShapes.filter((shape) => shape.id !== shapeId) : layout.placedShapes,
    }
  }

  function selectShapeTool(command: string | number | object) {
    const kind = String(command) as PlacedShapeKind
    if (!shapeKindOptions.some((option) => option.value === kind)) {
      return
    }
    selectedShapeKind.value = kind
    shapeToolActive.value = true
    textToolActive.value = false
    exitEditMode()
    exitShapeEditMode()
  }

  function toggleTextTool() {
    textToolActive.value = !textToolActive.value
    if (textToolActive.value) {
      shapeToolActive.value = false
      exitShapeEditMode()
    }
  }

  function deleteEditingShape() {
    const shapeId = editingShapeId.value
    if (!shapeId) return

    store.removeShape(shapeId)
    exitShapeEditMode()
  }

  function updateEditingShape(patch: Partial<PlacedShapeElement>) {
    const shapeId = editingShapeId.value
    if (!shapeId) return

    // The selected shape is rendered by the lightweight SVG layer. Updating
    // the full long-image Canvas here would make sliders and color controls
    // wait on an expensive render for every emitted value. Deselecting the
    // shape performs the single Canvas commit for the final state.
    store.updateShape(shapeId, patch, { refreshPreview: false })
  }

  function centerEditingShapeHorizontally() {
    const shape = editingShape.value
    if (!shape) return

    updateEditingShape({
      x: getHorizontallyCenteredShapeX(estimatedCanvasWidth.value, shape.width),
    })
  }

  function scheduleRenderPreview() {
    if (isExporting.value || isConfigExporting.value) {
      return
    }
    activeRenderController?.abort()
    previewRenderThrottle.schedule()
  }

  async function renderPreview() {
    if (isExporting.value || isConfigExporting.value) {
      return
    }

    activeRenderController?.abort()
    const controller = new AbortController()
    activeRenderController = controller
    const currentSequence = renderSequence + 1
    renderSequence = currentSequence
    await nextTick()

    const targetCanvas = previewCanvas.value
    if (!targetCanvas || !hasRenderablePreview.value) {
      return
    }

    try {
      store.updateRenderProgress(4, '正在初始化 Canvas 预览')
      const bufferCanvas = document.createElement('canvas')
      await renderLongImageToCanvas(bufferCanvas, getPreviewRenderLayout(), appliedSettings.value, {
        signal: controller.signal,
        batchSize: 8,
        pixelRatio: previewRenderPixelRatio.value,
        onProgress: (percent, message) => store.updateRenderProgress(percent, message),
      })

      if (currentSequence === renderSequence && !controller.signal.aborted) {
        const targetContext = targetCanvas.getContext('2d')
        if (!targetContext) {
          throw new Error('当前浏览器无法初始化 Canvas')
        }

        targetCanvas.width = bufferCanvas.width
        targetCanvas.height = bufferCanvas.height
        targetContext.setTransform(1, 0, 0, 1, 0, 0)
        targetContext.imageSmoothingEnabled = true
        targetContext.imageSmoothingQuality = 'high'
        targetContext.clearRect(0, 0, targetCanvas.width, targetCanvas.height)
        targetContext.drawImage(bufferCanvas, 0, 0)
        if (!editingShapeId.value) {
          liveShapeId.value = null
        }
        store.completeRender(`Canvas 预览已更新：${estimatedCanvasWidth.value} × ${estimatedCanvasHeight.value}px`)
      }
    } catch (error) {
      if (controller.signal.aborted) {
        return
      }
      store.failRender(error instanceof Error ? error.message : 'Canvas 预览渲染失败')
    } finally {
      if (activeRenderController === controller) {
        activeRenderController = null
      }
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
      ElMessage.warning('请先导入模板或素材，生成预览后再导出')
      return
    }

    try {
      isExporting.value = true
      previewRenderThrottle.clear()
      activeRenderController?.abort()
      if (editingTextBoxId.value && !commitEditorText()) {
        exitEditMode()
      }
      store.syncSettingsToApplied()
      await nextTick()

      exportProgressDetail.value = null
      activeExportController.value?.abort()
      const exportController = new AbortController()
      activeExportController.value = exportController
      const exportLayout = {
        ...longImageLayout.value,
        textBoxes: textBoxes.value.map((textBox) => ({
          ...textBox,
          style: { ...textBox.style },
        })),
        placedShapes: placedShapes.value.map((shape) => ({ ...shape })),
      }
      const exportSettings = normalizeImportedSettings(appliedSettings.value)
      const saveTarget = await selectExportBlobSaveTarget({
        format: exportSettings.exportFormat,
        fileName: exportSettings.exportFileName,
      })
      if (!saveTarget) {
        store.completeRender('已取消导出')
        return
      }
      const initialPixelRatio = resolveExportPixelRatio(exportLayout, exportSettings)
      const optimization = await optimizeCanvasExport({
        format: exportSettings.exportFormat,
        layoutWidth: exportLayout.width,
        layoutHeight: exportLayout.height,
        initialPixelRatio,
        jpegQuality: exportSettings.jpegQuality,
        targetFileSizeEnabled: exportSettings.targetFileSizeEnabled,
        targetFileSizeBytes: exportSettings.targetFileSizeMb * 1024 * 1024,
        signal: exportController.signal,
        onProgress: (detail) => {
          exportProgressDetail.value = detail
          const percent = 5 + Math.round(((detail.attempt - 1) / detail.maxAttempts) * 75)
          store.updateRenderProgress(percent, `${detail.message}，当前倍率 ${detail.pixelRatio}×`)
        },
        renderCandidate: async (pixelRatio, signal) => {
          const candidateCanvas = document.createElement('canvas')
          try {
            await renderLongImageToCanvas(candidateCanvas, exportLayout, exportSettings, {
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
      store.updateRenderProgress(92, `正在保存最终 ${exportSettings.exportFormat.toUpperCase()} 文件`)
      const result = await saveTarget.save(optimization.blob)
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
      if (editingTextBoxId.value && !commitEditorText()) {
        exitEditMode()
      }
      await nextTick()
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

  return {
    store,
    activeExportController,
    activeExportScaleHelp,
    addCustomTitleFont,
    addFontError,
    addFontFileInput,
    addFontName,
    appliedFormatLabel,
    assetStats,
    canImportCustomFonts,
    canUseEyeDropper,
    canUsePsbImport,
    cancelAddFont,
    cancelExport,
    centerEditingTextBoxHorizontally,
    centerEditingShapeHorizontally,
    canvasElementStyle,
    canvasViewportStyle,
    copyPsbLayerNameFromMenu,
    deleteCustomTitleFont,
    deleteEditingTextBox,
    deleteEditingShape,
    editingFontId,
    editingTextBox,
    editingTextBoxId,
    editingShape,
    editingShapeMaxCornerSize,
    editingShapeMaxOffset,
    editingShapeId,
    editorOverlayStyle,
    editorText,
    editorTextareaRef,
    errors,
    estimatedCanvasHeight,
    estimatedCanvasWidth,
    estimatedLayoutRows,
    estimatedMegaPixels,
    exportConfigFile,
    exportLongImage,
    exportProgressDetail,
    exportScaleModeOptions,
    fontEditorFileName,
    formatCornerRadius,
    formatLayerBounds,
    formatLayerColor,
    formatOpacity,
    formatPsbIssue,
    generatePsbTemplateConfig,
    getPsbTemplateRoleLabel,
    handleAddFontFileChange,
    handleDecorationFileChange,
    handleEditorBlur,
    handleEditorCancel,
    handleFileChange,
    handleImportCardClick,
    handlePsbImport,
    handleTextBoxConfigPointerDown,
    handleTextBoxMovePointerDown,
    handleTextBoxResizePointerDown,
    handleShapeMovePointerDown,
    handleShapeResizePointerDown,
    handleShapeRotatePointerDown,
    handleUndo,
    hasRenderablePreview,
    imageCount,
    importCards,
    imports,
    isAddFontDialogOpen,
    isAddingFont,
    isConfigExporting,
    isEditingFont,
    isExporting,
    isPsbTemplateDialogOpen,
    isPsbTemplateGenerating,
    isSelectingFontFile,
    isSelectingImport,
    localTitleFonts,
    liveShape,
    moduleBorderStyleOptions,
    moduleCount,
    moduleDecorationImage,
    modules,
    openFontManagerDialog,
    openPsbLayerContextMenu,
    pickSettingColor,
    previewCanvas,
    previewScale,
    progress,
    psbFormattedFileSize,
    psbImport,
    psbLayerContextMenu,
    psbLayerContextMenuStyle,
    psbLayerTotal,
    psbLayerTree,
    psbMaxDepth,
    psbSourceName,
    psbTemplateCanGenerate,
    psbTemplateLayerNames,
    psbTemplateMatchedCount,
    psbTemplateMatches,
    psbTopLayerCount,
    removeRowCropRatioRule,
    resetWorkspace,
    selectShapeTool,
    rowCropPanelOpen,
    rowCropRuleCount,
    selectAddFontFile,
    selectPsbTemplateFile,
    selectWebAddFontFile,
    selectedTitleFontId,
    settings,
    shapeKindOptions,
    shapeLiveStyle,
    shapeOverlayStyle,
    shapeSvgGeometry,
    shapeToolActive,
    startAddFont,
    startEditFont,
    targetFileSizeHelp,
    textBoxFontOptions,
    textToolActive,
    toggleTextTool,
    titleFontOptions,
    unavailableLocalTitleFontCount,
    useDesktopImportPicker,
    updateRowCropRatioRule,
    updateEditingShape,
    updateEditingTextBox,
    useDesktopFontFilePicker,
    addRowCropRatioRule,
    resetFontManagerDialog,
  }
}

export type WorkspaceContext = ReturnType<typeof createWorkspaceContext>

const workspaceContextKey: InjectionKey<WorkspaceContext> = Symbol('workspace-context')

export function provideWorkspaceContext(context: WorkspaceContext) {
  provide(workspaceContextKey, context)
}

export function useWorkspaceContext() {
  const context = inject(workspaceContextKey)
  if (!context) {
    throw new Error('Workspace context has not been provided')
  }

  return context
}
