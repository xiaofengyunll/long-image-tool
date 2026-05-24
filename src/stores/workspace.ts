import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  filesToNormalizedAssets,
  getArchiveFormatLabel,
  isSupportedImageFile,
  isZipFile,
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
import { clearCanvasImageCache } from '../utils/canvasRenderer'
import { computeLongImageLayout } from '../utils/layout'
import type {
  AssetImportStats,
  DecorationImage,
  EdgeSpacing,
  ImportedFileSummary,
  ImportSlot,
  ModuleBorderStyle,
  ModuleItem,
  RenderProgress,
  RowCropRatioRule,
  TemplateImage,
  WorkspaceConfigFile,
  WorkspaceSettings,
} from '../types/workspace'
import { BUILT_IN_TITLE_FONT_FAMILIES } from '../types/workspace'

type LegacyRowCropRatios = WorkspaceSettings['rowCropRatios'] | Record<string, unknown> | string | null | undefined
type ImportedWorkspaceSettings = Partial<Omit<WorkspaceSettings, 'rowCropRatios' | 'titleFontFamily'>> & {
  titleFontFamily?: unknown
  rowCropRatios?: LegacyRowCropRatios
}

const DEFAULT_TITLE_FONT_FAMILY = BUILT_IN_TITLE_FONT_FAMILIES[0]
const DEFAULT_JPEG_QUALITY = 1
const MODULE_BORDER_STYLES: ModuleBorderStyle[] = ['solid', 'dashed', 'dotted', 'none']

const createDefaultSettings = (): WorkspaceSettings => ({
  backgroundColor: '#f5f7fb',
  padding: {
    top: 0,
    right: 24,
    bottom: 0,
    left: 24,
  },
  headerModuleGap: 0,
  moduleFooterGap: 0,
  footerPadding: {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  moduleGap: 32,
  modulePadding: {
    top: 16,
    right: 16,
    bottom: 16,
    left: 16,
  },
  moduleRadius: 8,
  moduleBackgroundColor: '#ffffff',
  moduleBorderEnabled: false,
  moduleBorderColor: '#d9e3ee',
  moduleBorderWidth: 1,
  moduleBorderStyle: 'solid',
  moduleHeaderDecorationFit: 'contain',
  titleColor: '#20242a',
  titleFontFamily: DEFAULT_TITLE_FONT_FAMILY,
  titleFontSize: 28,
  titleHeight: 64,
  titleBackgroundColor: '#e7f1ff',
  titleRadius: 8,
  columns: 2,
  imageWidth: 320,
  imageGap: 8,
  imageRadius: 6,
  rowCropRatios: [],
  exportFormat: 'png',
  exportFileName: 'activity-long-image',
  configExportFileName: 'long-image-config',
  jpegQuality: DEFAULT_JPEG_QUALITY,
})

const cloneSettings = (settings: WorkspaceSettings): WorkspaceSettings => ({
  backgroundColor: settings.backgroundColor,
  padding: cloneSpacing(settings.padding),
  headerModuleGap: settings.headerModuleGap,
  moduleFooterGap: settings.moduleFooterGap,
  footerPadding: cloneSpacing(settings.footerPadding),
  moduleGap: settings.moduleGap,
  modulePadding: cloneSpacing(settings.modulePadding),
  moduleRadius: settings.moduleRadius,
  moduleBackgroundColor: settings.moduleBackgroundColor,
  moduleBorderEnabled: settings.moduleBorderEnabled,
  moduleBorderColor: settings.moduleBorderColor,
  moduleBorderWidth: settings.moduleBorderWidth,
  moduleBorderStyle: settings.moduleBorderStyle,
  moduleHeaderDecorationFit: settings.moduleHeaderDecorationFit,
  titleColor: settings.titleColor,
  titleFontFamily: settings.titleFontFamily,
  titleFontSize: settings.titleFontSize,
  titleHeight: settings.titleHeight,
  titleBackgroundColor: settings.titleBackgroundColor,
  titleRadius: settings.titleRadius,
  columns: settings.columns,
  imageWidth: settings.imageWidth,
  imageGap: settings.imageGap,
  imageRadius: settings.imageRadius,
  rowCropRatios: settings.rowCropRatios.map((rule) => ({ ...rule })),
  exportFormat: settings.exportFormat,
  exportFileName: settings.exportFileName,
  configExportFileName: settings.configExportFileName,
  jpegQuality: settings.jpegQuality,
})

const cloneSpacing = (spacing: EdgeSpacing): EdgeSpacing => ({
  top: spacing.top,
  right: spacing.right,
  bottom: spacing.bottom,
  left: spacing.left,
})

const cloneModules = (modules: ModuleItem[]): ModuleItem[] =>
  modules.map((moduleItem) => ({
    ...moduleItem,
    images: moduleItem.images.map((image) => ({ ...image })),
  }))

const getModuleDraftSignature = (modules: ModuleItem[]) =>
  JSON.stringify(
    modules.map((moduleItem) => ({
      id: moduleItem.id,
      order: moduleItem.order,
      title: moduleItem.title,
    })),
  )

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

  const longImageLayout = computed(() =>
    computeLongImageLayout({
      settings: appliedSettings,
      modules: appliedModules.value,
      headerImage: headerImage.value,
      footerImage: footerImage.value,
      decorationImage: appliedModuleDecorationImage.value,
    }),
  )
  const estimatedCanvasWidth = computed(() => Math.round(longImageLayout.value.width))
  const estimatedCanvasHeight = computed(() => Math.round(longImageLayout.value.height))
  const estimatedLayoutRows = computed(() => longImageLayout.value.stats.rowCount)

  const hasRequiredImages = computed(() => Boolean(headerImage.value && footerImage.value))
  const hasPendingSettings = computed(
    () =>
      JSON.stringify(settings) !== JSON.stringify(appliedSettings) ||
      moduleDecorationImage.value?.objectUrl !== appliedModuleDecorationImage.value?.objectUrl ||
      getModuleDraftSignature(modules.value) !== getModuleDraftSignature(appliedModules.value),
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
    if (!isZipFile(firstFile)) {
      setError(getArchiveFormatLabel(firstFile) === 'ZIP'
        ? `${firstFile.name} 不是有效的 ZIP 压缩包`
        : `${firstFile.name} 是 ${getArchiveFormatLabel(firstFile)} 格式，当前仅支持 ZIP 格式，请转换后重试`)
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
      const nextSettings = normalizeImportedSettings(config.settings)
      nextHeaderImage = await configPayloadToTemplateImage(config.headerImage)
      nextFooterImage = await configPayloadToTemplateImage(config.footerImage)
      nextDecorationImage = config.moduleHeaderDecorationImage
        ? await configPayloadToTemplateImage(config.moduleHeaderDecorationImage)
        : null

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
      clearCanvasImageCache()

      progress.stage = 'rendering'
      progress.percent = 35
      progress.message = '历史配置已导入，正在刷新预览'
    } catch (error) {
      releaseUniqueImages([nextHeaderImage, nextFooterImage, nextDecorationImage])
      setError(error instanceof Error ? error.message : '历史配置导入失败')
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
    exportedSettings.jpegQuality = DEFAULT_JPEG_QUALITY
    const config: WorkspaceConfigFile = {
      version: 1,
      exportedAt: new Date().toISOString(),
      headerImage: await templateImageToConfigPayload(headerImage.value),
      footerImage: await templateImageToConfigPayload(footerImage.value),
      moduleHeaderDecorationImage: appliedModuleDecorationImage.value
        ? await templateImageToConfigPayload(appliedModuleDecorationImage.value)
        : null,
      settings: exportedSettings,
    }

    downloadWorkspaceConfigFile(config, settings.configExportFileName)
    progress.stage = 'done'
    progress.percent = 100
    progress.message = `配置文件已导出：${settings.configExportFileName || 'long-image-config'}.json`
  }

  function applySettings() {
    const normalizedSettings = normalizeImportedSettings(settings)
    Object.assign(settings, cloneSettings(normalizedSettings))
    Object.assign(appliedSettings, cloneSettings(normalizedSettings))
    appliedModules.value = cloneModules(modules.value)
    if (appliedModuleDecorationImage.value !== moduleDecorationImage.value) {
      releaseImageIfUnused(appliedModuleDecorationImage.value, moduleDecorationImage.value)
      appliedModuleDecorationImage.value = moduleDecorationImage.value
    }

    progress.stage = 'rendering'
    progress.percent = 5
    progress.message = '配置已应用，正在渲染 Canvas 预览'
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

      releaseImageIfUnused(moduleDecorationImage.value, appliedModuleDecorationImage.value)
      moduleDecorationImage.value = image
      progress.stage = 'ready'
      progress.percent = 45
      progress.message = '模块装饰图已载入，点击应用后刷新预览'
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

    releaseImageIfUnused(moduleDecorationImage.value, appliedModuleDecorationImage.value)
    moduleDecorationImage.value = null
    progress.stage = 'ready'
    progress.percent = 45
    progress.message = '模块装饰图已清除，点击应用后刷新预览'
  }

  function updateModuleTitle(moduleId: string, title: string | number) {
    const moduleItem = modules.value.find((item) => item.id === moduleId)
    if (!moduleItem) {
      return
    }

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
        setError('未识别到有效模块图片，请确认图片位于第一层模块文件夹内')
        return
      }

      progress.stage = 'ready'
      progress.percent = 100
      progress.message = `已识别 ${result.modules.length} 个模块、${result.imageFiles} 张图片`
    } catch (error) {
      releaseModules()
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

  function normalizeImportedSettings(importedSettings: ImportedWorkspaceSettings) {
    const defaults = createDefaultSettings()

    return cloneSettings({
      backgroundColor: stringOrDefault(importedSettings.backgroundColor, defaults.backgroundColor),
      padding: normalizePagePadding(importedSettings.padding, defaults.padding),
      headerModuleGap: nonNegativeNumberOrDefault(importedSettings.headerModuleGap, defaults.headerModuleGap),
      moduleFooterGap: nonNegativeNumberOrDefault(importedSettings.moduleFooterGap, defaults.moduleFooterGap),
      footerPadding: normalizeSpacing(importedSettings.footerPadding, defaults.footerPadding),
      moduleGap: nonNegativeNumberOrDefault(importedSettings.moduleGap, defaults.moduleGap),
      modulePadding: normalizeSpacing(importedSettings.modulePadding, defaults.modulePadding),
      moduleRadius: nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadius),
      moduleBackgroundColor: stringOrDefault(importedSettings.moduleBackgroundColor, defaults.moduleBackgroundColor),
      moduleBorderEnabled: importedSettings.moduleBorderEnabled === true,
      moduleBorderColor: stringOrDefault(importedSettings.moduleBorderColor, defaults.moduleBorderColor),
      moduleBorderWidth: nonNegativeNumberOrDefault(importedSettings.moduleBorderWidth, defaults.moduleBorderWidth),
      moduleBorderStyle: normalizeModuleBorderStyle(importedSettings.moduleBorderStyle, defaults.moduleBorderStyle),
      moduleHeaderDecorationFit: 'contain',
      titleColor: stringOrDefault(importedSettings.titleColor, defaults.titleColor),
      titleFontFamily: normalizeTitleFontFamily(importedSettings.titleFontFamily, defaults.titleFontFamily),
      titleFontSize: nonNegativeNumberOrDefault(importedSettings.titleFontSize, defaults.titleFontSize),
      titleHeight: nonNegativeNumberOrDefault(importedSettings.titleHeight, defaults.titleHeight),
      titleBackgroundColor: stringOrDefault(importedSettings.titleBackgroundColor, defaults.titleBackgroundColor),
      titleRadius: nonNegativeNumberOrDefault(importedSettings.titleRadius, defaults.titleRadius),
      columns: Math.max(1, Math.floor(nonNegativeNumberOrDefault(importedSettings.columns, defaults.columns))),
      imageWidth: nonNegativeNumberOrDefault(importedSettings.imageWidth, defaults.imageWidth),
      imageGap: nonNegativeNumberOrDefault(importedSettings.imageGap, defaults.imageGap),
      imageRadius: nonNegativeNumberOrDefault(importedSettings.imageRadius, defaults.imageRadius),
      rowCropRatios: normalizeRowCropRatios(importedSettings.rowCropRatios),
      exportFormat: importedSettings.exportFormat === 'jpg' ? 'jpg' : 'png',
      exportFileName: stringOrDefault(importedSettings.exportFileName, defaults.exportFileName),
      configExportFileName: stringOrDefault(importedSettings.configExportFileName, defaults.configExportFileName),
      jpegQuality: DEFAULT_JPEG_QUALITY,
    })
  }

  function normalizeSpacing(spacing: Partial<EdgeSpacing> | null | undefined, defaults: EdgeSpacing) {
    return {
      top: nonNegativeNumberOrDefault(spacing?.top, defaults.top),
      right: nonNegativeNumberOrDefault(spacing?.right, defaults.right),
      bottom: nonNegativeNumberOrDefault(spacing?.bottom, defaults.bottom),
      left: nonNegativeNumberOrDefault(spacing?.left, defaults.left),
    }
  }

  function normalizePagePadding(spacing: Partial<EdgeSpacing> | null | undefined, defaults: EdgeSpacing) {
    return {
      top: 0,
      right: nonNegativeNumberOrDefault(spacing?.right, defaults.right),
      bottom: 0,
      left: nonNegativeNumberOrDefault(spacing?.left, defaults.left),
    }
  }

  function normalizeTitleFontFamily(value: unknown, defaultValue: WorkspaceSettings['titleFontFamily']) {
    return typeof value === 'string' && isBuiltInTitleFontFamily(value) ? value : defaultValue
  }

  function isBuiltInTitleFontFamily(value: string): value is WorkspaceSettings['titleFontFamily'] {
    return BUILT_IN_TITLE_FONT_FAMILIES.includes(value as WorkspaceSettings['titleFontFamily'])
  }

  function normalizeModuleBorderStyle(value: unknown, defaultValue: ModuleBorderStyle) {
    return typeof value === 'string' && MODULE_BORDER_STYLES.includes(value as ModuleBorderStyle)
      ? (value as ModuleBorderStyle)
      : defaultValue
  }

  function normalizeRowCropRatios(rowCropRatios: LegacyRowCropRatios) {
    const normalizedRules = new Map<number, number>()

    for (const rule of legacyRowCropRatiosToRules(rowCropRatios)) {
      if (isValidRowCropRule(rule.row, rule.ratio)) {
        normalizedRules.set(Math.floor(rule.row), rule.ratio)
      }
    }

    return Array.from(normalizedRules, ([row, ratio]) => ({ row, ratio })).sort((first, second) => first.row - second.row)
  }

  function legacyRowCropRatiosToRules(rowCropRatios: LegacyRowCropRatios): RowCropRatioRule[] {
    if (!rowCropRatios) {
      return []
    }

    if (typeof rowCropRatios === 'string') {
      return rowCropRatios
        .split(/[\n,，]+/)
        .map((token) => token.trim())
        .filter(Boolean)
        .map((token) => {
          const match = token.match(/^(\d+)\s*[:=：]\s*(\d+(?:\.\d+)?)$/)
          return match ? { row: Number(match[1]), ratio: Number(match[2]) } : null
        })
        .filter((rule): rule is RowCropRatioRule => Boolean(rule))
    }

    if (Array.isArray(rowCropRatios)) {
      const rules: RowCropRatioRule[] = []

      for (const rule of rowCropRatios as unknown[]) {
        if (rule && typeof rule === 'object') {
          const record = rule as Record<string, unknown>
          rules.push({
            row: Number(record.row),
            ratio: Number(record.ratio),
          })
        }
      }

      return rules
    }

    return Object.entries(rowCropRatios).map(([row, ratio]) => ({
      row: Number(row),
      ratio: Number(ratio),
    }))
  }

  function isValidRowCropRule(row: number, ratio: number) {
    return Number.isInteger(row) && row >= 1 && Number.isFinite(ratio) && ratio >= 0.1 && ratio <= 3
  }

  function stringOrDefault(value: unknown, defaultValue: string) {
    return typeof value === 'string' && value.trim() ? value : defaultValue
  }

  function nonNegativeNumberOrDefault(value: unknown, defaultValue: number) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : defaultValue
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
    moduleCount,
    imageCount,
    estimatedCanvasWidth,
    estimatedCanvasHeight,
    estimatedLayoutRows,
    hasRequiredImages,
    hasPendingSettings,
    importTemplateImage,
    importAssetFolder,
    importAssetArchive,
    importModuleDecorationImage,
    clearModuleDecorationImage,
    importWorkspaceConfig,
    exportWorkspaceConfig,
    recordImport,
    updateModuleTitle,
    updateModuleOrder,
    moveModule,
    applySettings,
    updateRenderProgress,
    completeRender,
    failRender,
    resetSettings,
  }
})
