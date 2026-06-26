import { computed, reactive, ref } from 'vue'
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
  downloadWorkspaceConfigFile,
  readWorkspaceConfigFile,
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
import { createDefaultTextBoxStyle, generateTextBoxId } from '../types/textBox'
import type {
  AssetImportStats,
  ConfigTextBoxPayload,
  DecorationImage,
  ImportedFileSummary,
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
  const appliedModules = ref<ModuleItem[]>([])
  const assetStats = ref<AssetImportStats | null>(null)
  const errors = ref<string[]>([])
  const moduleCount = ref(0)
  const imageCount = ref(0)
  const renderRevision = ref(0)
  const textBoxes = ref<TextBox[]>([])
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
    }),
  )
  const estimatedCanvasWidth = computed(() => Math.round(longImageLayout.value.width))
  const estimatedCanvasHeight = computed(() => Math.round(longImageLayout.value.height))
  const estimatedLayoutRows = computed(() => longImageLayout.value.stats.rowCount)

  const hasRequiredImages = computed(() => Boolean(headerImage.value && footerImage.value))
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
      progress.message = hasRequiredImages.value ? '头尾模板已就绪' : '继续导入头尾模板'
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

    imports.assetsFolder = createSummary(files)
    progress.stage = 'importing'
    progress.percent = 5
    progress.message = '正在解析素材文件夹'

    await importNormalizedAssets(filesToNormalizedAssets(files), imports.assetsFolder.name)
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

    imports.assetsArchive = createSummary([firstFile])
    progress.stage = 'importing'
    progress.percent = 5
    progress.message = `正在读取 ${getArchiveFormatLabel(firstFile)} 压缩包`

    try {
      const normalizedBundle = await parseArchiveToNormalizedAssets(firstFile, ({ done, total, message }) => {
        progress.percent = total === 0 ? 10 : Math.round((done / total) * 35)
        progress.message = message
      })
      await importNormalizedAssets(normalizedBundle.assets, firstFile.name, normalizedBundle.knownModuleNames)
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
    imports.config = createSummary([firstFile])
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
      nextFooterImage = await configPayloadToTemplateImage(config.footerImage)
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
      headerImage.value = nextHeaderImage
      footerImage.value = nextFooterImage
      moduleDecorationImage.value = nextDecorationImage
      appliedModuleDecorationImage.value = nextDecorationImage
      imports.header = createTemplateSummary(nextHeaderImage)
      imports.footer = createTemplateSummary(nextFooterImage)

      if (config.textBoxes && Array.isArray(config.textBoxes)) {
        textBoxes.value = config.textBoxes.map((tb: ConfigTextBoxPayload) => ({
          ...tb,
          id: generateTextBoxId(),
        }))
      }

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
    if (!headerImage.value || !footerImage.value) {
      throw new Error('请先导入头部模板和尾部模板后再导出配置')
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
      footerImage: await templateImageToConfigPayload(footerImage.value),
      moduleHeaderDecorationImage: appliedModuleDecorationImage.value
        ? await templateImageToConfigPayload(appliedModuleDecorationImage.value)
        : null,
      settings: exportedSettings,
      textBoxes: textBoxes.value.map(tb => ({
        text: tb.text,
        x: tb.x,
        y: tb.y,
        width: tb.width,
        height: tb.height,
        style: tb.style,
      })),
    }

    const result = await downloadWorkspaceConfigFile(config, settings.configExportFileName)
    if (result.cancelled) {
      progress.stage = 'ready'
      progress.percent = 100
      progress.message = '已取消配置文件导出'
      return result
    }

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
    pushUndoSnapshot()
    Object.assign(settings, cloneSettings(defaultSettings))
    Object.assign(appliedSettings, cloneSettings(defaultSettings))
    if (moduleDecorationImage.value?.objectUrl === appliedModuleDecorationImage.value?.objectUrl) {
      releaseTemplateImage(moduleDecorationImage.value)
    } else {
      releaseTemplateImage(moduleDecorationImage.value)
      releaseTemplateImage(appliedModuleDecorationImage.value)
    }
    moduleDecorationImage.value = null
    appliedModuleDecorationImage.value = null
    clearCanvasImageCache()
    bumpRenderRevision()
    progress.stage = 'idle'
    progress.percent = 0
    progress.message = '已恢复默认配置'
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
    sourceName: string,
    knownModuleNames: string[] = [],
  ) {
    try {
      releaseModules()
      errors.value = []
      pushUndoSnapshot()
      const result = await parseAssets(assets, knownModuleNames, ({ done, total, message }) => {
        progress.stage = 'importing'
        progress.percent = total === 0 ? 40 : 40 + Math.round((done / total) * 50)
        progress.message = message
      })

      modules.value = result.modules
      appliedModules.value = cloneModules(result.modules)
      moduleCount.value = result.modules.length
      imageCount.value = result.imageFiles
      assetStats.value = {
        sourceName,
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

      if (result.modules.length === 0) {
        bumpRenderRevision()
        setError('未识别到有效模块图片，请确认图片位于第一层模块文件夹内')
        return
      }
      bumpRenderRevision()

      progress.stage = 'ready'
      progress.percent = 100
      progress.message = `已识别 ${result.modules.length} 个模块、${result.imageFiles} 张图片`
    } catch (error) {
      releaseModules()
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

  function releaseModules() {
    for (const moduleItem of modules.value) {
      for (const image of moduleItem.images) {
        URL.revokeObjectURL(image.objectUrl)
      }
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

  function updateTextBox(id: string, patch: Partial<TextBox>) {
    textBoxes.value = textBoxes.value.map(tb => tb.id === id ? { ...tb, ...patch } : tb)
    bumpRenderRevision()
  }

  function removeTextBox(id: string) {
    pushUndoSnapshot()
    textBoxes.value = textBoxes.value.filter(tb => tb.id !== id)
    bumpRenderRevision()
  }

  function bumpRenderRevision() {
    renderRevision.value += 1
  }

  const undoStack = createUndoStack({ maxSteps: 30 })

  function serializeUndoState(): string {
    return JSON.stringify({
      settings: cloneSettings(settings),
      modules: modules.value.map((m) => ({
        id: m.id,
        order: m.order,
        title: m.title,
        images: m.images.map((img) => img.id),
      })),
      headerImage: headerImage.value ? { ...headerImage.value } : null,
      footerImage: footerImage.value ? { ...footerImage.value } : null,
      decorationImage: moduleDecorationImage.value ? { ...moduleDecorationImage.value } : null,
      textBoxes: textBoxes.value,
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
      Object.assign(settings, cloneSettings(state.settings))
      Object.assign(appliedSettings, cloneSettings(state.settings))
      modules.value = state.modules
        .map((m: any) => {
          const existing = modules.value.find((x) => x.id === m.id)
          return existing ? { ...existing, order: m.order, title: m.title } : null
        })
        .filter(Boolean)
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

      // Restore text boxes
      if (Array.isArray(state.textBoxes)) {
        textBoxes.value = state.textBoxes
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
    addTextBox,
    updateTextBox,
    removeTextBox,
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
