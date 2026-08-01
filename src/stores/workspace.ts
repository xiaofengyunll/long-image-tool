import { computed, reactive, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  filesToNormalizedAssets,
  getArchiveFormatLabel,
  getUnsupportedArchiveMessage,
  isSupportedImageFile,
  isSupportedArchiveFile,
  parseArchiveToNormalizedAssets,
  parseAssets,
  readImageDimensions,
} from '../utils/fileImport'
import {
  configPayloadToTemplateImage,
  readWorkspaceConfigFile,
  selectWorkspaceConfigSaveTarget,
  templateImageToConfigPayload,
} from '../utils/configFile'
import { normalizePsbImportError, parsePsb, selectPsbFile } from '../utils/psbImport'
import {
  areModuleDraftsEqual,
  areRenderSettingsEqual,
  areSettingsEqual,
  cloneModules,
  cloneSettings,
  createDefaultSettings,
  normalizeImportedSettings,
} from '../utils/settings'
import { clearCanvasImageCache } from '../utils/canvasRenderer'
import { createUndoStack } from '../utils/undoStack'
import { resolveAvailableTitleFontReference } from '../utils/fontRuntime'
import { computeLongImageLayout } from '../utils/layout'
import { configPayloadToShape, shapeToTemplateConfigPayload } from '../utils/shapeConfig'
import { configPayloadToTextBox, textBoxToTemplateConfigPayload } from '../utils/textBoxConfig'
import { createDefaultShape, generateShapeId, normalizePlacedShape, type PlacedShapeElement, type PlacedShapeKind } from '../types/shape'
import { createDefaultTextBoxStyle, generateTextBoxId, normalizeTextBoxStyle } from '../types/textBox'
import type {
  AssetImportStats,
  ConfigShapePayload,
  ConfigTextBoxPayload,
  DecorationImage,
  ImportedFileSummary,
  ImageItem,
  ImportSlot,
  ModuleItem,
  RenderProgress,
  TemplateImage,
  WorkspaceConfigFile,
  WorkspaceSettings,
} from '../types/workspace'
import type { TextBox } from '../types/textBox'
import type { PsbImportState, PsbTemplateConfigPatch } from '../types/psb'

const formatTime = () =>
  new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date())

const createSummary = (files: FileList | File[]): ImportedFileSummary => {
  const fileArray = Array.from(files)
  const firstFile = fileArray[0]

  return {
    name: fileArray.length === 1 ? firstFile.name : `${firstFile.name} 等 ${fileArray.length} 个文件`,
    count: fileArray.length,
    updatedAt: formatTime(),
  }
}

interface UpdateTextBoxOptions {
  refreshPreview?: boolean
  recordUndo?: boolean
}

interface UpdateShapeOptions {
  refreshPreview?: boolean
  recordUndo?: boolean
}

interface SerializeUndoStateOverrides {
  settings?: WorkspaceSettings
  textBoxes?: TextBox[]
  placedShapes?: PlacedShapeElement[]
}

interface ImportNormalizedAssetsOptions {
  importSlot: 'assetsFolder' | 'assetsArchive'
  importSummary: ImportedFileSummary
  sourceName: string
}

interface PushUndoSnapshotOptions {
  coalesceKey?: string
}

interface UndoCoalesceEntry {
  key: string
  updatedAt: number
}

const UNDO_COALESCE_WINDOW_MS = 600

export const useWorkspaceStore = defineStore('workspace', () => {
  const settings = reactive<WorkspaceSettings>(createDefaultSettings())
  const appliedSettings = reactive<WorkspaceSettings>(cloneSettings(settings))
  const imports = reactive<Record<ImportSlot, ImportedFileSummary | null>>({
    header: null,
    footer: null,
    assetsFolder: null,
    assetsArchive: null,
    config: null,
  })
  const progress = reactive<RenderProgress>({
    stage: 'idle',
    percent: 0,
    message: '等待导入素材',
  })
  const headerImage = ref<TemplateImage | null>(null)
  const footerImage = ref<TemplateImage | null>(null)
  const moduleDecorationImage = ref<DecorationImage | null>(null)
  const appliedModuleDecorationImage = ref<DecorationImage | null>(null)
  const modules = ref<ModuleItem[]>([])
  const imageRegistry = new Map<string, ImageItem>()
  const moduleRegistry = new Map<string, ModuleItem>()
  const appliedModules = ref<ModuleItem[]>([])
  const assetStats = ref<AssetImportStats | null>(null)
  const errors = ref<string[]>([])
  const moduleCount = ref(0)
  const imageCount = ref(0)
  const renderRevision = ref(0)
  const textBoxes = ref<TextBox[]>([])
  const placedShapes = ref<PlacedShapeElement[]>([])
  const psbImport = reactive<PsbImportState>({
    sourcePath: '',
    result: null,
    warnings: [],
    error: null,
    parsedAt: null,
    isParsing: false,
    status: 'idle',
  })

  const longImageLayout = computed(() =>
    computeLongImageLayout({
      settings: appliedSettings,
      modules: appliedModules.value,
      headerImage: headerImage.value,
      footerImage: footerImage.value,
      decorationImage: appliedModuleDecorationImage.value,
      textBoxes: textBoxes.value,
      placedShapes: placedShapes.value,
    }),
  )
  const estimatedCanvasWidth = computed(() => Math.round(longImageLayout.value.width))
  const estimatedCanvasHeight = computed(() => Math.round(longImageLayout.value.height))
  const estimatedLayoutRows = computed(() => longImageLayout.value.stats.rowCount)

  const hasRequiredImages = computed(() => Boolean(headerImage.value))
  const hasPendingSettings = computed(
    () =>
      !areSettingsEqual(settings, appliedSettings) ||
      moduleDecorationImage.value?.objectUrl !== appliedModuleDecorationImage.value?.objectUrl ||
      !areModuleDraftsEqual(modules.value, appliedModules.value),
  )

  async function importTemplateImage(slot: 'header' | 'footer', files: FileList | File[] | null) {
    if (!files || files.length === 0) {
      return
    }

    const firstFile = files[0]
    if (!isSupportedImageFile(firstFile)) {
      setError(`${firstFile.name} 不是支持的图片文件`)
      return
    }

    progress.stage = 'importing'
    progress.percent = slot === 'header' ? 8 : 16
    progress.message = `正在读取${slot === 'header' ? '头部' : '尾部'}模板`

    let objectUrl = ''
    try {
      objectUrl = URL.createObjectURL(firstFile)
      const dimensions = await readImageDimensions(firstFile, objectUrl)
      const image: TemplateImage = {
        name: firstFile.name,
        type: firstFile.type,
        size: firstFile.size,
        width: dimensions.width,
        height: dimensions.height,
        objectUrl,
      }

      pushUndoSnapshot()

      if (slot === 'header') {
        releaseTemplateImage(headerImage.value)
        headerImage.value = image
      } else {
        releaseTemplateImage(footerImage.value)
        footerImage.value = image
      }

      imports[slot] = {
        name: firstFile.name,
        count: 1,
        updatedAt: formatTime(),
      }
      bumpRenderRevision()

      progress.stage = hasRequiredImages.value ? 'ready' : 'importing'
      progress.percent = hasRequiredImages.value ? 35 : 18
      progress.message = hasRequiredImages.value ? '模板已就绪' : '继续导入头部模板'
    } catch (error) {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
      setError(error instanceof Error ? error.message : '模板图片读取失败')
    }
  }

  async function importAssetFolder(files: FileList | File[] | null) {
    if (!files || files.length === 0) {
      return
    }

    const importSummary = createSummary(files)
    progress.stage = 'importing'
    progress.percent = 5
    progress.message = '正在解析素材文件夹'

    await importNormalizedAssets(filesToNormalizedAssets(files), {
      importSlot: 'assetsFolder',
      importSummary,
      sourceName: importSummary.name,
    })
  }

  async function importAssetArchive(files: FileList | File[] | null) {
    if (!files || files.length === 0) {
      return
    }

    const firstFile = files[0]
    if (!isSupportedArchiveFile(firstFile)) {
      setError(getUnsupportedArchiveMessage(firstFile))
      return
    }

    const importSummary = createSummary([firstFile])
    progress.stage = 'importing'
    progress.percent = 5
    progress.message = `正在读取 ${getArchiveFormatLabel(firstFile)} 压缩包`

    try {
      const normalizedBundle = await parseArchiveToNormalizedAssets(firstFile, ({ done, total, message }) => {
        progress.percent = total === 0 ? 10 : Math.round((done / total) * 35)
        progress.message = message
      })
      await importNormalizedAssets(normalizedBundle.assets, {
        importSlot: 'assetsArchive',
        importSummary,
        sourceName: firstFile.name,
      }, normalizedBundle.knownModuleNames)
    } catch (error) {
      setError(error instanceof Error ? error.message : '素材压缩包解析失败')
    }
  }

  async function recordImport(slot: ImportSlot, files: FileList | File[] | null) {
    if (slot === 'header' || slot === 'footer') {
      await importTemplateImage(slot, files)
      return
    }

    if (slot === 'assetsFolder') {
      await importAssetFolder(files)
      return
    }

    if (slot === 'assetsArchive') {
      await importAssetArchive(files)
      return
    }

    if (slot === 'config') {
      await importWorkspaceConfig(files)
      return
    }
  }

  async function importWorkspaceConfig(files: FileList | File[] | null) {
    if (!files || files.length === 0) {
      return
    }

    const firstFile = files[0]
    const importSummary = createSummary([firstFile])
    progress.stage = 'importing'
    progress.percent = 10
    progress.message = '正在读取历史配置'
    errors.value = []
    let nextHeaderImage: TemplateImage | null = null
    let nextFooterImage: TemplateImage | null = null
    let nextDecorationImage: TemplateImage | null = null

    try {
      const config = await readWorkspaceConfigFile(firstFile)
      const nextSettings = cloneSettings(config.settings)
      const resolvedFont = resolveAvailableTitleFontReference(nextSettings.titleFontId, nextSettings.titleFontName)
      nextSettings.titleFontId = resolvedFont.titleFontId
      nextSettings.titleFontName = resolvedFont.titleFontName
      nextHeaderImage = await configPayloadToTemplateImage(config.headerImage)
      nextFooterImage = config.footerImage ? await configPayloadToTemplateImage(config.footerImage) : null
      nextDecorationImage = config.moduleHeaderDecorationImage
        ? await configPayloadToTemplateImage(config.moduleHeaderDecorationImage)
        : null

      pushUndoSnapshot()
      releaseUniqueImages([
        headerImage.value,
        footerImage.value,
        moduleDecorationImage.value,
        appliedModuleDecorationImage.value,
      ])
      Object.assign(settings, cloneSettings(nextSettings))
      Object.assign(appliedSettings, cloneSettings(nextSettings))
      resetSettingsUndoBaseline()
      headerImage.value = nextHeaderImage
      footerImage.value = nextFooterImage
      moduleDecorationImage.value = nextDecorationImage
      appliedModuleDecorationImage.value = nextDecorationImage
      imports.config = importSummary
      imports.header = createTemplateSummary(nextHeaderImage)
      imports.footer = nextFooterImage ? createTemplateSummary(nextFooterImage) : null

      const layoutForTextBoxImport = longImageLayout.value
      textBoxes.value = (config.textBoxes ?? []).map((tb: ConfigTextBoxPayload) => ({
        ...configPayloadToTextBox(tb, layoutForTextBoxImport),
        id: generateTextBoxId(),
        style: normalizeTextBoxStyle(tb.style),
      }))
      placedShapes.value = (config.shapes ?? []).map((shape: ConfigShapePayload) =>
        normalizePlacedShape({
          ...configPayloadToShape(shape, layoutForTextBoxImport),
          id: generateShapeId(),
        }),
      )

      clearCanvasImageCache()
      bumpRenderRevision()

      progress.stage = 'rendering'
      progress.percent = 35
      if (resolvedFont.missingFontName) {
        errors.value = [
          `当前环境中缺少字体「${resolvedFont.missingFontName}」，已切换为默认字体「${resolvedFont.titleFontName}」`,
        ]
      }
      progress.message = resolvedFont.missingFontName
        ? '历史配置已导入，缺失字体已回退，正在刷新预览'
        : '历史配置已导入，正在刷新预览'
    } catch (error) {
      releaseUniqueImages([nextHeaderImage, nextFooterImage, nextDecorationImage])
      setError(error instanceof Error ? error.message : '历史配置导入失败')
    }
  }

  async function importPsbFile() {
    const selectedPath = await selectPsbFile()
    if (!selectedPath) {
      return
    }

    await parseSelectedPsb(selectedPath)
  }

  async function parseSelectedPsb(path: string) {
    psbImport.sourcePath = path
    psbImport.result = null
    psbImport.warnings = []
    psbImport.error = null
    psbImport.parsedAt = null
    psbImport.isParsing = true
    psbImport.status = 'parsing'

    try {
      const result = await parsePsb(path)
      psbImport.result = result
      psbImport.warnings = result.warnings
      psbImport.error = null
      psbImport.parsedAt = formatTime()
      psbImport.status = 'ready'
    } catch (error) {
      const normalizedError = normalizePsbImportError(error)
      psbImport.error = normalizedError.dto ?? {
        code: 'PSB_PARSE_FAILED',
        section: 'Frontend',
        offset: 0,
        message: normalizedError.message,
      }
      psbImport.status = 'error'
    } finally {
      psbImport.isParsing = false
    }
  }

  async function exportWorkspaceConfig() {
    if (!headerImage.value) {
      throw new Error('请先导入头部模板后再导出配置')
    }

    const saveTarget = await selectWorkspaceConfigSaveTarget(settings.configExportFileName)
    if (!saveTarget) {
      progress.stage = 'ready'
      progress.percent = 100
      progress.message = '已取消配置文件导出'
      return {
        fileName: settings.configExportFileName,
        size: 0,
        cancelled: true,
      }
    }

    progress.stage = 'rendering'
    progress.percent = 20
    progress.message = '正在打包配置文件'

    const exportedSettings = cloneSettings(normalizeImportedSettings(appliedSettings))
    exportedSettings.configExportFileName = settings.configExportFileName
    const config: WorkspaceConfigFile = {
      version: 1,
      exportedAt: new Date().toISOString(),
      headerImage: await templateImageToConfigPayload(headerImage.value),
      footerImage: footerImage.value ? await templateImageToConfigPayload(footerImage.value) : null,
      moduleHeaderDecorationImage: appliedModuleDecorationImage.value
        ? await templateImageToConfigPayload(appliedModuleDecorationImage.value)
        : null,
      settings: exportedSettings,
      textBoxes: textBoxes.value.flatMap((textBox) => {
        const payload = textBoxToTemplateConfigPayload(textBox, longImageLayout.value)
        return payload ? [payload] : []
      }),
      shapes: placedShapes.value.flatMap((shape) => {
        const payload = shapeToTemplateConfigPayload(shape, longImageLayout.value)
        return payload ? [payload] : []
      }),
    }

    const result = await saveTarget.save(config)

    progress.stage = 'done'
    progress.percent = 100
    progress.message = `配置文件已导出：${result.fileName}`
    return result
  }

  function syncSettingsToApplied() {
    const normalizedSettings = normalizeImportedSettings(settings)
    const shouldRefreshPreview =
      !areRenderSettingsEqual(appliedSettings, normalizedSettings) ||
      !areModuleDraftsEqual(appliedModules.value, modules.value) ||
      appliedModuleDecorationImage.value?.objectUrl !== moduleDecorationImage.value?.objectUrl

    // Only write to settings if values differ — avoids re-triggering the watch
    if (!areSettingsEqual(settings, normalizedSettings)) {
      Object.assign(settings, cloneSettings(normalizedSettings))
      resetSettingsUndoBaseline()
    }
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

  function applySettings() {
    const shouldRefreshPreview = syncSettingsToApplied()
    if (!shouldRefreshPreview) {
      progress.stage = 'ready'
      progress.percent = 100
      progress.message = '配置已应用'
    }
    return shouldRefreshPreview
  }

  async function applyPsbTemplateConfigPatch(patch: PsbTemplateConfigPatch) {
    const nextSettings = normalizeImportedSettings({
      ...settings,
      ...patch.settings,
    })
    let nextHeaderImage: TemplateImage | null = null
    let nextFooterImage: TemplateImage | null = null
    let nextDecorationImage: TemplateImage | null = null

    try {
      nextHeaderImage = patch.headerImage ? await configPayloadToTemplateImage(patch.headerImage) : null
      nextFooterImage = patch.footerImage ? await configPayloadToTemplateImage(patch.footerImage) : null
      nextDecorationImage = patch.moduleHeaderDecorationImage
        ? await configPayloadToTemplateImage(patch.moduleHeaderDecorationImage)
        : null
    } catch (error) {
      releaseUniqueImages([nextHeaderImage, nextFooterImage, nextDecorationImage])
      throw error
    }

    const shouldRefreshPreview =
      !areRenderSettingsEqual(appliedSettings, nextSettings) ||
      Boolean(nextHeaderImage) ||
      Boolean(nextFooterImage) ||
      Boolean(nextDecorationImage)
    const replacedImages: Array<TemplateImage | null> = []

    pushUndoSnapshot()
    Object.assign(settings, cloneSettings(nextSettings))
    Object.assign(appliedSettings, cloneSettings(nextSettings))
    resetSettingsUndoBaseline()

    if (nextHeaderImage) {
      replacedImages.push(headerImage.value)
      headerImage.value = nextHeaderImage
      imports.header = createTemplateSummary(nextHeaderImage)
    }

    if (nextFooterImage) {
      replacedImages.push(footerImage.value)
      footerImage.value = nextFooterImage
      imports.footer = createTemplateSummary(nextFooterImage)
    }

    if (nextDecorationImage) {
      replacedImages.push(moduleDecorationImage.value, appliedModuleDecorationImage.value)
      moduleDecorationImage.value = nextDecorationImage
      appliedModuleDecorationImage.value = nextDecorationImage
    }

    if (replacedImages.length > 0) {
      releaseUniqueImages(replacedImages)
    }

    if (shouldRefreshPreview) {
      bumpRenderRevision()
      progress.stage = 'rendering'
      progress.percent = 5
      progress.message = 'PSB 模板配置已应用，正在渲染 Canvas 预览'
    } else {
      progress.stage = 'ready'
      progress.percent = 100
      progress.message = 'PSB 模板配置已应用'
    }

    return shouldRefreshPreview
  }

  function updateRenderProgress(percent: number, message: string) {
    progress.stage = 'rendering'
    progress.percent = Math.max(0, Math.min(100, Math.round(percent)))
    progress.message = message
  }

  function completeRender(message = 'Canvas 预览已更新') {
    progress.stage = 'done'
    progress.percent = 100
    progress.message = message
  }

  function failRender(message: string) {
    setError(message)
  }

  function resetSettings() {
    const defaultSettings = createDefaultSettings()

    releaseUniqueImages([
      headerImage.value,
      footerImage.value,
      moduleDecorationImage.value,
      appliedModuleDecorationImage.value,
    ])
    releaseModules()

    Object.assign(settings, cloneSettings(defaultSettings))
    Object.assign(appliedSettings, cloneSettings(defaultSettings))
    Object.assign(imports, {
      header: null,
      footer: null,
      assetsFolder: null,
      assetsArchive: null,
      config: null,
    })

    headerImage.value = null
    footerImage.value = null
    moduleDecorationImage.value = null
    appliedModuleDecorationImage.value = null
    assetStats.value = null
    errors.value = []
    textBoxes.value = []
    placedShapes.value = []
    psbImport.sourcePath = ''
    psbImport.result = null
    psbImport.warnings = []
    psbImport.error = null
    psbImport.parsedAt = null
    psbImport.isParsing = false
    psbImport.status = 'idle'

    undoStack.clear()
    resetSettingsUndoBaseline()
    clearCanvasImageCache()
    bumpRenderRevision()
    progress.stage = 'idle'
    progress.percent = 0
    progress.message = '已重置工作区'
  }

  async function importModuleDecorationImage(files: FileList | File[] | null) {
    if (!files || files.length === 0) {
      return
    }

    const firstFile = files[0]
    if (!isSupportedImageFile(firstFile)) {
      setError(`${firstFile.name} 不是支持的模块装饰图片`)
      return
    }

    progress.stage = 'importing'
    progress.percent = 18
    progress.message = '正在读取模块头部装饰图片'

    let objectUrl = ''
    try {
      objectUrl = URL.createObjectURL(firstFile)
      const dimensions = await readImageDimensions(firstFile, objectUrl)
      const image: DecorationImage = {
        name: firstFile.name,
        type: firstFile.type,
        size: firstFile.size,
        width: dimensions.width,
        height: dimensions.height,
        objectUrl,
      }

      pushUndoSnapshot()
      releaseImageIfUnused(moduleDecorationImage.value, appliedModuleDecorationImage.value)
      moduleDecorationImage.value = image
      progress.stage = 'ready'
      progress.percent = 45
      progress.message = '模块装饰图已载入'
    } catch (error) {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
      setError(error instanceof Error ? error.message : '模块装饰图片读取失败')
    }
  }

  function clearModuleDecorationImage() {
    if (!moduleDecorationImage.value) {
      return
    }

    pushUndoSnapshot()
    releaseImageIfUnused(moduleDecorationImage.value, appliedModuleDecorationImage.value)
    moduleDecorationImage.value = null
    progress.stage = 'ready'
    progress.percent = 45
    progress.message = '模块装饰图已清除'
  }

  function updateModuleTitle(moduleId: string, title: string | number) {
    const moduleItem = modules.value.find((item) => item.id === moduleId)
    if (!moduleItem) {
      return
    }

    pushUndoSnapshot()
    moduleItem.title = String(title)
  }

  function updateModuleOrder(moduleId: string, order: number | undefined) {
    const currentIndex = modules.value.findIndex((item) => item.id === moduleId)
    if (currentIndex < 0 || !Number.isFinite(order)) {
      return
    }

    const nextIndex = Math.max(0, Math.min(modules.value.length - 1, Math.round(Number(order)) - 1))
    const nextModules = [...modules.value]
    const [movedModule] = nextModules.splice(currentIndex, 1)
    nextModules.splice(nextIndex, 0, movedModule)
    pushUndoSnapshot()
    modules.value = normalizeModuleOrders(nextModules)
  }

  function moveModule(moduleId: string, direction: 'up' | 'down') {
    const currentIndex = modules.value.findIndex((item) => item.id === moduleId)
    if (currentIndex < 0) {
      return
    }

    const nextIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1
    if (nextIndex < 0 || nextIndex >= modules.value.length) {
      return
    }

    const nextModules = [...modules.value]
    const [movedModule] = nextModules.splice(currentIndex, 1)
    nextModules.splice(nextIndex, 0, movedModule)
    pushUndoSnapshot()
    modules.value = normalizeModuleOrders(nextModules)
  }

  async function importNormalizedAssets(
    assets: ReturnType<typeof filesToNormalizedAssets>,
    options: ImportNormalizedAssetsOptions,
    knownModuleNames: string[] = [],
  ) {
    try {
      errors.value = []
      const result = await parseAssets(assets, knownModuleNames, ({ done, total, message }) => {
        progress.stage = 'importing'
        progress.percent = total === 0 ? 40 : 40 + Math.round((done / total) * 50)
        progress.message = message
      })

      if (result.modules.length === 0) {
        bumpRenderRevision()
        setError('未识别到有效模块图片，请确认图片位于第一层模块文件夹内')
        return
      }

      pushUndoSnapshot()
      releaseModules({ revokeObjectUrls: false })
      setAssetImportSummary(options.importSlot, options.importSummary)
      registerModuleImages(result.modules)
      modules.value = result.modules
      appliedModules.value = cloneModules(result.modules)
      moduleCount.value = result.modules.length
      imageCount.value = result.imageFiles
      assetStats.value = {
        sourceName: options.sourceName,
        totalFiles: result.totalFiles,
        imageFiles: result.imageFiles,
        ignoredFiles: result.ignoredFiles,
        unsupportedArchives: result.unsupportedArchives,
        emptyModules: result.emptyModules,
        estimatedPixels: result.estimatedPixels,
        importedAt: formatTime(),
      }

      if (result.unsupportedArchives > 0) {
        errors.value.push('检测到嵌套压缩包，已按非图片文件忽略')
      }

      bumpRenderRevision()

      progress.stage = 'ready'
      progress.percent = 100
      progress.message = `已识别 ${result.modules.length} 个模块、${result.imageFiles} 张图片`
    } catch (error) {
      bumpRenderRevision()
      setError(error instanceof Error ? error.message : '素材解析失败')
    }
  }

  function setError(message: string) {
    errors.value = [message]
    progress.stage = 'error'
    progress.percent = 0
    progress.message = message
  }

  function setAssetImportSummary(slot: 'assetsFolder' | 'assetsArchive', summary: ImportedFileSummary) {
    imports.assetsFolder = slot === 'assetsFolder' ? summary : null
    imports.assetsArchive = slot === 'assetsArchive' ? summary : null
  }

  function releaseTemplateImage(image: TemplateImage | null) {
    if (image) {
      URL.revokeObjectURL(image.objectUrl)
      clearCanvasImageCache()
    }
  }

  function releaseImageIfUnused(image: TemplateImage | null, retainedImage: TemplateImage | null) {
    if (image && image.objectUrl !== retainedImage?.objectUrl) {
      URL.revokeObjectURL(image.objectUrl)
      clearCanvasImageCache()
    }
  }

  function releaseModules(options: { revokeObjectUrls?: boolean } = {}) {
    if (options.revokeObjectUrls !== false) {
      const releasedUrls = new Set<string>()
      for (const image of imageRegistry.values()) {
        if (!releasedUrls.has(image.objectUrl)) {
          URL.revokeObjectURL(image.objectUrl)
          releasedUrls.add(image.objectUrl)
        }
      }
      imageRegistry.clear()
    }
    modules.value = []
    appliedModules.value = []
    moduleCount.value = 0
    imageCount.value = 0
    clearCanvasImageCache()
  }

  function releaseUniqueImages(images: Array<TemplateImage | null>) {
    const releasedUrls = new Set<string>()
    for (const image of images) {
      if (image && !releasedUrls.has(image.objectUrl)) {
        URL.revokeObjectURL(image.objectUrl)
        releasedUrls.add(image.objectUrl)
      }
    }
    clearCanvasImageCache()
  }

  function createTemplateSummary(image: TemplateImage): ImportedFileSummary {
    return {
      name: image.name,
      count: 1,
      updatedAt: formatTime(),
    }
  }

  function normalizeImageOrders(images: ImageItem[]) {
    return images.map((image, index) => ({ ...image, order: index + 1 }))
  }

  function registerModuleImages(nextModules: ModuleItem[]) {
    for (const moduleItem of nextModules) {
      moduleRegistry.set(moduleItem.id, moduleItem)
      for (const image of moduleItem.images) imageRegistry.set(image.id, image)
    }
  }

  function restoreModuleImages(imageIds: string[]) {
    return normalizeImageOrders(imageIds.map((id) => imageRegistry.get(id)).filter((image): image is ImageItem => Boolean(image)))
  }

  function appendModuleImages(moduleId: string, images: ImageItem[]) {
    const moduleItem = modules.value.find((item) => item.id === moduleId)
    if (!moduleItem || images.length === 0) return false
    pushUndoSnapshot()
    for (const image of images) imageRegistry.set(image.id, image)
    moduleItem.images = normalizeImageOrders([...moduleItem.images, ...images])
    imageCount.value = modules.value.reduce((sum, item) => sum + item.images.length, 0)
    return true
  }

  async function importImagesToModule(moduleId: string, files: FileList | File[] | null) {
    if (!files?.length || !modules.value.some((item) => item.id === moduleId)) return { added: 0, errors: [] as string[] }
    const added: ImageItem[] = []
    const importErrors: string[] = []
    for (const file of Array.from(files)) {
      if (!isSupportedImageFile(file)) { importErrors.push(`${file.name} 不是支持的图片文件`); continue }
      const objectUrl = URL.createObjectURL(file)
      try {
        const dimensions = await readImageDimensions(file, objectUrl)
        added.push({ id: crypto.randomUUID(), order: 0, name: file.name, relativePath: file.name, file, objectUrl, width: dimensions.width, height: dimensions.height, size: file.size })
      } catch (error) {
        URL.revokeObjectURL(objectUrl)
        importErrors.push(error instanceof Error ? error.message : `${file.name} 读取失败`)
      }
    }
    if (!modules.value.some((item) => item.id === moduleId)) {
      for (const image of added) URL.revokeObjectURL(image.objectUrl)
      return { added: 0, errors: importErrors }
    }
    appendModuleImages(moduleId, added)
    if (importErrors.length) errors.value = importErrors
    return { added: added.length, errors: importErrors }
  }

  function removeModuleImage(moduleId: string, imageId: string) {
    const moduleItem = modules.value.find((item) => item.id === moduleId)
    const index = moduleItem?.images.findIndex((image) => image.id === imageId) ?? -1
    if (!moduleItem || index < 0) return false
    pushUndoSnapshot()
    moduleItem.images = normalizeImageOrders(moduleItem.images.filter((image) => image.id !== imageId))
    imageCount.value = modules.value.reduce((sum, item) => sum + item.images.length, 0)
    return true
  }

  function reorderModuleImages(moduleId: string, fromIndex: number, toIndex: number) {
    const moduleItem = modules.value.find((item) => item.id === moduleId)
    if (!moduleItem || fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= moduleItem.images.length || toIndex >= moduleItem.images.length) return false
    pushUndoSnapshot()
    const images = [...moduleItem.images]
    const [moved] = images.splice(fromIndex, 1)
    images.splice(toIndex, 0, moved)
    moduleItem.images = normalizeImageOrders(images)
    return true
  }

  function replaceModuleImages(moduleId: string, images: ImageItem[]) {
    const moduleItem = modules.value.find((item) => item.id === moduleId)
    if (!moduleItem) return false
    const normalizedImages = normalizeImageOrders(images)
    const sameImages = moduleItem.images.length === normalizedImages.length && moduleItem.images.every((image, index) => {
      const nextImage = normalizedImages[index]
      return Boolean(nextImage) && image.id === nextImage.id && image.order === nextImage.order
    })
    if (sameImages) return true
    pushUndoSnapshot()
    for (const image of normalizedImages) imageRegistry.set(image.id, image)
    moduleItem.images = normalizedImages
    moduleRegistry.set(moduleItem.id, moduleItem)
    imageCount.value = modules.value.reduce((sum, item) => sum + item.images.length, 0)
    return true
  }

  function addModule(title = '') {
    pushUndoSnapshot()
    const nextOrder = modules.value.length + 1
    const moduleTitle = String(title).trim() || `模块 ${nextOrder}`
    const moduleItem: ModuleItem = {
      id: crypto.randomUUID(),
      order: nextOrder,
      sourceName: moduleTitle,
      title: moduleTitle,
      images: [],
    }
    moduleRegistry.set(moduleItem.id, moduleItem)
    modules.value = normalizeModuleOrders([...modules.value, moduleItem])
    moduleCount.value = modules.value.length
    imageCount.value = modules.value.reduce((sum, item) => sum + item.images.length, 0)
    return moduleItem.id
  }

  function removeModule(moduleId: string) {
    const moduleIndex = modules.value.findIndex((item) => item.id === moduleId)
    if (moduleIndex < 0) return false
    pushUndoSnapshot()
    modules.value = normalizeModuleOrders(modules.value.filter((item) => item.id !== moduleId))
    moduleCount.value = modules.value.length
    imageCount.value = modules.value.reduce((sum, item) => sum + item.images.length, 0)
    return true
  }

  function normalizeModuleOrders(nextModules: ModuleItem[]) {
    return nextModules.map((moduleItem, index) => ({
      ...moduleItem,
      order: index + 1,
    }))
  }

  function addTextBox(x: number, y: number, width: number, height: number) {
    pushUndoSnapshot()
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
    bumpRenderRevision()
  }

  function addShape(kind: PlacedShapeKind, x: number, y: number) {
    pushUndoSnapshot()
    placedShapes.value = [
      ...placedShapes.value,
      createDefaultShape(kind, x, y),
    ]
    bumpRenderRevision()
  }

  function updateTextBox(id: string, patch: Partial<TextBox>, options: UpdateTextBoxOptions = {}) {
    const previousTextBoxes = textBoxes.value
    let hasChanged = false
    let changedPaths: string[] = []
    const nextTextBoxes = previousTextBoxes.map((tb) => {
      if (tb.id !== id) {
        return tb
      }

      const nextTextBox = {
        ...tb,
        ...patch,
        style: patch.style ? normalizeTextBoxStyle(patch.style) : tb.style,
      }
      if (shouldClearTextBoxAnchor(patch)) {
        delete nextTextBox.anchor
      } else if (tb.anchor && patch.height !== undefined) {
        nextTextBox.anchor = updateTextBoxAnchorHeight(tb.anchor, Number(patch.height))
      }
      changedPaths = getChangedTextBoxPaths(tb, nextTextBox)
      hasChanged = changedPaths.length > 0
      return nextTextBox
    })

    if (!hasChanged) {
      return
    }

    if (options.recordUndo !== false) {
      pushUndoSnapshot({ textBoxes: previousTextBoxes }, { coalesceKey: `textBox:${id}:${changedPaths.join('|')}` })
    }

    textBoxes.value = nextTextBoxes
    if (options.refreshPreview !== false) {
      bumpRenderRevision()
    }
  }

  function removeTextBox(id: string) {
    pushUndoSnapshot()
    textBoxes.value = textBoxes.value.filter(tb => tb.id !== id)
    bumpRenderRevision()
  }

  function updateShape(id: string, patch: Partial<PlacedShapeElement>, options: UpdateShapeOptions = {}) {
    const previousShapes = placedShapes.value
    let hasChanged = false
    let changedPaths: string[] = []
    const nextShapes = previousShapes.map((shape) => {
      if (shape.id !== id) {
        return shape
      }

      const nextShape = normalizePlacedShape({
        ...shape,
        ...patch,
      })
      if (shouldClearShapeAnchor(patch)) {
        delete nextShape.anchor
      } else if (shape.anchor && (patch.width !== undefined || patch.height !== undefined)) {
        nextShape.anchor = updateShapeAnchorSize(shape.anchor, nextShape.width, nextShape.height)
      }
      changedPaths = getChangedShapePaths(shape, nextShape)
      hasChanged = changedPaths.length > 0
      return nextShape
    })

    if (!hasChanged) {
      return
    }

    if (options.recordUndo !== false) {
      pushUndoSnapshot({ placedShapes: previousShapes }, { coalesceKey: `shape:${id}:${changedPaths.join('|')}` })
    }

    placedShapes.value = nextShapes
    if (options.refreshPreview !== false) {
      bumpRenderRevision()
    }
  }

  function removeShape(id: string) {
    pushUndoSnapshot()
    placedShapes.value = placedShapes.value.filter((shape) => shape.id !== id)
    bumpRenderRevision()
  }

  function bumpRenderRevision() {
    syncAnchoredTextBoxesToLayout()
    syncAnchoredShapesToLayout()
    renderRevision.value += 1
  }

  function syncAnchoredTextBoxesToLayout() {
    if (!textBoxes.value.some((textBox) => textBox.anchor)) {
      return
    }

    const layout = longImageLayout.value
    let hasChanged = false
    const nextTextBoxes = textBoxes.value.map((textBox) => {
      if (!textBox.anchor) {
        return textBox
      }

      const resolved = configPayloadToTextBox(
        {
          coordinateSpace: textBox.anchor.coordinateSpace,
          text: textBox.text,
          x: textBox.anchor.x,
          y: textBox.anchor.y,
          width: textBox.anchor.width,
          height: textBox.anchor.height,
          style: textBox.style,
        },
        layout,
      )
      const nextTextBox = {
        ...textBox,
        x: resolved.x,
        y: resolved.y,
        width: resolved.width,
        height: resolved.height,
      }

      hasChanged =
        hasChanged ||
        textBox.x !== nextTextBox.x ||
        textBox.y !== nextTextBox.y ||
        textBox.width !== nextTextBox.width ||
        textBox.height !== nextTextBox.height

      return nextTextBox
    })

    if (hasChanged) {
      textBoxes.value = nextTextBoxes
    }
  }

  function areTextBoxesEqual(first: TextBox, second: TextBox) {
    return (
      first.id === second.id &&
      first.text === second.text &&
      first.x === second.x &&
      first.y === second.y &&
      first.width === second.width &&
      first.height === second.height &&
      first.style.fontFamily === second.style.fontFamily &&
      first.style.fontSize === second.style.fontSize &&
      first.style.lineHeight === second.style.lineHeight &&
      first.style.color === second.style.color &&
      first.style.bold === second.style.bold &&
      first.style.italic === second.style.italic &&
      first.style.textAlign === second.style.textAlign
    )
  }

  function getChangedTextBoxPaths(first: TextBox, second: TextBox) {
    const paths: string[] = []

    if (first.text !== second.text) paths.push('text')
    if (first.x !== second.x) paths.push('x')
    if (first.y !== second.y) paths.push('y')
    if (first.width !== second.width) paths.push('width')
    if (first.height !== second.height) paths.push('height')
    if (first.style.fontFamily !== second.style.fontFamily) paths.push('style.fontFamily')
    if (first.style.fontSize !== second.style.fontSize) paths.push('style.fontSize')
    if (first.style.lineHeight !== second.style.lineHeight) paths.push('style.lineHeight')
    if (first.style.color !== second.style.color) paths.push('style.color')
    if (first.style.bold !== second.style.bold) paths.push('style.bold')
    if (first.style.italic !== second.style.italic) paths.push('style.italic')
    if (first.style.textAlign !== second.style.textAlign) paths.push('style.textAlign')
    if (JSON.stringify(first.anchor ?? null) !== JSON.stringify(second.anchor ?? null)) paths.push('anchor')

    return paths
  }

  function shouldClearTextBoxAnchor(patch: Partial<TextBox>) {
    return patch.x !== undefined || patch.y !== undefined || patch.width !== undefined
  }

  function updateTextBoxAnchorHeight(anchor: NonNullable<TextBox['anchor']>, height: number) {
    if (anchor.coordinateSpace === 'header') {
      const scale = longImageLayout.value.header?.scale ?? 1
      return {
        ...anchor,
        height: scale > 0 ? height / scale : height,
      }
    }

    return {
      ...anchor,
      height,
    }
  }

  function syncAnchoredShapesToLayout() {
    if (!placedShapes.value.some((shape) => shape.anchor)) {
      return
    }

    const layout = longImageLayout.value
    let hasChanged = false
    const nextShapes = placedShapes.value.map((shape) => {
      if (!shape.anchor) {
        return shape
      }

      const resolved = configPayloadToShape(
        {
          coordinateSpace: shape.anchor.coordinateSpace,
          kind: shape.kind,
          x: shape.anchor.x,
          y: shape.anchor.y,
          width: shape.anchor.width,
          height: shape.anchor.height,
          rotation: shape.rotation,
          opacity: shape.opacity,
          fillColor: shape.fillColor,
          strokeColor: shape.strokeColor,
          strokeWidth: shape.strokeWidth,
          cornerStyle: shape.cornerStyle,
          cornerSize: shape.cornerSize,
          parallelogramOffset: shape.parallelogramOffset,
        },
        layout,
      )
      const nextShape = normalizePlacedShape({
        ...shape,
        x: resolved.x,
        y: resolved.y,
        width: resolved.width,
        height: resolved.height,
      })

      hasChanged =
        hasChanged ||
        shape.x !== nextShape.x ||
        shape.y !== nextShape.y ||
        shape.width !== nextShape.width ||
        shape.height !== nextShape.height

      return nextShape
    })

    if (hasChanged) {
      placedShapes.value = nextShapes
    }
  }

  function shouldClearShapeAnchor(patch: Partial<PlacedShapeElement>) {
    return patch.x !== undefined || patch.y !== undefined || patch.width !== undefined || patch.height !== undefined
  }

  function updateShapeAnchorSize(anchor: NonNullable<PlacedShapeElement['anchor']>, width: number, height: number) {
    if (anchor.coordinateSpace === 'header') {
      const scale = longImageLayout.value.header?.scale ?? 1
      return {
        ...anchor,
        width: scale > 0 ? width / scale : width,
        height: scale > 0 ? height / scale : height,
      }
    }

    return {
      ...anchor,
      width,
      height,
    }
  }

  function getChangedShapePaths(first: PlacedShapeElement, second: PlacedShapeElement) {
    const paths: string[] = []

    if (first.kind !== second.kind) paths.push('kind')
    if (first.x !== second.x) paths.push('x')
    if (first.y !== second.y) paths.push('y')
    if (first.width !== second.width) paths.push('width')
    if (first.height !== second.height) paths.push('height')
    if (first.rotation !== second.rotation) paths.push('rotation')
    if (first.opacity !== second.opacity) paths.push('opacity')
    if (first.fillColor !== second.fillColor) paths.push('fillColor')
    if (first.strokeColor !== second.strokeColor) paths.push('strokeColor')
    if (first.strokeWidth !== second.strokeWidth) paths.push('strokeWidth')
    if (first.cornerStyle !== second.cornerStyle) paths.push('cornerStyle')
    if (first.cornerSize !== second.cornerSize) paths.push('cornerSize')
    if (first.parallelogramOffset !== second.parallelogramOffset) paths.push('parallelogramOffset')
    if (JSON.stringify(first.anchor ?? null) !== JSON.stringify(second.anchor ?? null)) paths.push('anchor')

    return paths
  }

  function getChangedSettingPaths(first: WorkspaceSettings, second: WorkspaceSettings) {
    return getChangedObjectPaths(first, second, 'settings')
  }

  function getChangedObjectPaths(first: unknown, second: unknown, prefix: string): string[] {
    if (Object.is(first, second)) {
      return []
    }

    if (Array.isArray(first) || Array.isArray(second)) {
      return JSON.stringify(first) === JSON.stringify(second) ? [] : [prefix]
    }

    if (!isPlainRecord(first) || !isPlainRecord(second)) {
      return [prefix]
    }

    const keys = new Set([...Object.keys(first), ...Object.keys(second)])
    const paths: string[] = []
    for (const key of keys) {
      paths.push(...getChangedObjectPaths(first[key], second[key], `${prefix}.${key}`))
    }
    return paths
  }

  function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  }

  const undoStack = createUndoStack({ maxSteps: 50, keepLastSnapshot: false })
  let settingsUndoBaseline = cloneSettings(settings)
  let lastUndoCoalesceEntry: UndoCoalesceEntry | null = null

  function serializeUndoState(overrides: SerializeUndoStateOverrides = {}): string {
    return JSON.stringify({
      settings: cloneSettings(overrides.settings ?? settings),
      imports: { ...imports },
      modules: modules.value.map((m) => ({
        id: m.id,
        order: m.order,
        title: m.title,
        images: m.images.map((img) => img.id),
      })),
      headerImage: headerImage.value ? { ...headerImage.value } : null,
      footerImage: footerImage.value ? { ...footerImage.value } : null,
      decorationImage: moduleDecorationImage.value ? { ...moduleDecorationImage.value } : null,
      assetStats: assetStats.value ? { ...assetStats.value } : null,
      textBoxes: overrides.textBoxes ?? textBoxes.value,
      placedShapes: overrides.placedShapes ?? placedShapes.value,
    })
  }

  function pushUndoSnapshot(overrides: SerializeUndoStateOverrides = {}, options: PushUndoSnapshotOptions = {}) {
    const now = Date.now()
    if (
      options.coalesceKey &&
      lastUndoCoalesceEntry?.key === options.coalesceKey &&
      now - lastUndoCoalesceEntry.updatedAt <= UNDO_COALESCE_WINDOW_MS
    ) {
      lastUndoCoalesceEntry.updatedAt = now
      return
    }

    undoStack.push(serializeUndoState(overrides))
    lastUndoCoalesceEntry = options.coalesceKey
      ? {
          key: options.coalesceKey,
          updatedAt: now,
        }
      : null
  }

  function resetSettingsUndoBaseline() {
    settingsUndoBaseline = cloneSettings(settings)
    lastUndoCoalesceEntry = null
  }

  watch(
    settings,
    () => {
      const previousSettings = settingsUndoBaseline
      const currentSettings = cloneSettings(settings)
      const changedPaths = getChangedSettingPaths(previousSettings, currentSettings)
      if (changedPaths.length > 0) {
        pushUndoSnapshot({ settings: previousSettings }, { coalesceKey: changedPaths.join('|') })
      }
      settingsUndoBaseline = currentSettings
    },
    { deep: true },
  )

  function undo() {
    const snapshot = undoStack.pop()
    if (!snapshot) return false

    try {
      const state = JSON.parse(snapshot.data)
      Object.assign(settings, cloneSettings(state.settings))
      Object.assign(appliedSettings, cloneSettings(state.settings))
      resetSettingsUndoBaseline()

      // Restore imports
      if (state.imports) {
        Object.assign(imports, state.imports)
      }

      modules.value = state.modules
        .map((m: any) => {
          const existing = modules.value.find((x) => x.id === m.id)
          const registered = moduleRegistry.get(m.id)
          const base = existing ?? registered
          const images = Array.isArray(m.images) ? restoreModuleImages(m.images) : base?.images ?? []
          return base ? { ...base, order: m.order, title: m.title, images } : null
        })
        .filter((moduleItem: ModuleItem | null): moduleItem is ModuleItem => Boolean(moduleItem))
      appliedModules.value = cloneModules(modules.value)

      // Restore header image
      if (state.headerImage && state.headerImage.objectUrl !== headerImage.value?.objectUrl) {
        releaseTemplateImage(headerImage.value)
        headerImage.value = state.headerImage
      } else if (!state.headerImage && headerImage.value) {
        releaseTemplateImage(headerImage.value)
        headerImage.value = null
      }

      // Restore footer image
      if (state.footerImage && state.footerImage.objectUrl !== footerImage.value?.objectUrl) {
        releaseTemplateImage(footerImage.value)
        footerImage.value = state.footerImage
      } else if (!state.footerImage && footerImage.value) {
        releaseTemplateImage(footerImage.value)
        footerImage.value = null
      }

      // Restore decoration image
      if (state.decorationImage && state.decorationImage.objectUrl !== moduleDecorationImage.value?.objectUrl) {
        releaseImageIfUnused(moduleDecorationImage.value, appliedModuleDecorationImage.value)
        moduleDecorationImage.value = state.decorationImage
      } else if (!state.decorationImage && moduleDecorationImage.value) {
        releaseImageIfUnused(moduleDecorationImage.value, appliedModuleDecorationImage.value)
        moduleDecorationImage.value = null
      }

      moduleCount.value = modules.value.length
      imageCount.value = modules.value.reduce((sum, m) => sum + m.images.length, 0)
      assetStats.value = state.assetStats ? { ...state.assetStats } : null

      // Restore text boxes
      if (Array.isArray(state.textBoxes)) {
        textBoxes.value = state.textBoxes.map((tb: TextBox) => ({
          ...tb,
          style: normalizeTextBoxStyle(tb.style),
        }))
      }
      if (Array.isArray(state.placedShapes)) {
        placedShapes.value = state.placedShapes.map((shape: PlacedShapeElement) => normalizePlacedShape(shape))
      } else {
        placedShapes.value = []
      }

      bumpRenderRevision()
      return true
    } catch {
      return false
    }
  }

  function canUndo() {
    return undoStack.canUndo()
  }

  return {
    settings,
    appliedSettings,
    imports,
    progress,
    headerImage,
    footerImage,
    moduleDecorationImage,
    appliedModuleDecorationImage,
    modules,
    appliedModules,
    longImageLayout,
    assetStats,
    errors,
    psbImport,
    moduleCount,
    imageCount,
    renderRevision,
    estimatedCanvasWidth,
    estimatedCanvasHeight,
    estimatedLayoutRows,
    hasRequiredImages,
    hasPendingSettings,
    textBoxes,
    placedShapes,
    addTextBox,
    addShape,
    updateTextBox,
    updateShape,
    requestPreviewRefresh: bumpRenderRevision,
    removeTextBox,
    removeShape,
    importTemplateImage,
    importAssetFolder,
    importAssetArchive,
    importModuleDecorationImage,
    clearModuleDecorationImage,
    importWorkspaceConfig,
    importPsbFile,
    parseSelectedPsb,
    exportWorkspaceConfig,
    recordImport,
    updateModuleTitle,
    updateModuleOrder,
    moveModule,
    addModule,
    removeModule,
    normalizeImageOrders,
    appendModuleImages,
    importImagesToModule,
    removeModuleImage,
    reorderModuleImages,
    replaceModuleImages,
    syncSettingsToApplied,
    applySettings,
    applyPsbTemplateConfigPatch,
    updateRenderProgress,
    completeRender,
    failRender,
    resetSettings,
    undo,
    canUndo,
    pushUndoSnapshot,
  }
})
