import type {
  EdgeSpacing,
  ExportScaleMode,
  ModuleBorderStyle,
  ModuleItem,
  RowCropRatioRule,
  WorkspaceSettings,
} from '../types/workspace'
import { BUILT_IN_TITLE_FONTS } from '../types/workspace'

type LegacyRowCropRatios = WorkspaceSettings['rowCropRatios'] | Record<string, unknown> | string | null | undefined
export type ImportedWorkspaceSettings = Partial<
  Omit<
    WorkspaceSettings,
    'footerPadding' | 'moduleBorderStyle' | 'modulePadding' | 'padding' | 'rowCropRatios' | 'titleFontId' | 'titleFontName'
  >
> & {
  footerPadding?: Partial<EdgeSpacing> | null
  moduleBorderStyle?: unknown
  modulePadding?: Partial<EdgeSpacing> | null
  padding?: Partial<EdgeSpacing> | null
  titleFontFamily?: unknown
  titleFontId?: unknown
  titleFontName?: unknown
  rowCropRatios?: LegacyRowCropRatios
}

export const DEFAULT_TITLE_FONT = BUILT_IN_TITLE_FONTS[0]
export const DEFAULT_TITLE_FONT_ID = DEFAULT_TITLE_FONT.id
export const DEFAULT_TITLE_FONT_NAME = DEFAULT_TITLE_FONT.name
export const DEFAULT_JPEG_QUALITY = 1
export const DEFAULT_IMAGE_HEIGHT = 320

const MODULE_BORDER_STYLES: ModuleBorderStyle[] = ['solid', 'dashed', 'dotted', 'none']
const EXPORT_SCALE_MODES: ExportScaleMode[] = ['auto', 'original', 'compressed', 'custom']
const CUSTOM_TITLE_FONT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const VALID_CHAMFER_CORNERS = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft']

export const createDefaultSettings = (): WorkspaceSettings => ({
  backgroundColor: '#f5f7fb',
  padding: {
    top: 0,
    right: 24,
    bottom: 0,
    left: 24,
  },
  headerModuleGap: 0,
  headerModuleSpacerHeight: 0,
  moduleFooterGap: 0,
  footerPadding: {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  footerBackgroundColor: null,
  moduleGap: 32,
  modulePadding: {
    top: 16,
    right: 16,
    bottom: 16,
    left: 16,
  },
  moduleRadius: 8,
  moduleRadiusIndependent: false,
  moduleRadiusTopLeft: 8,
  moduleRadiusTopRight: 8,
  moduleRadiusBottomRight: 8,
  moduleRadiusBottomLeft: 8,
  moduleChamferEnabled: false,
  moduleChamferCorners: [],
  moduleChamferDistance: 16,
  moduleBackgroundColor: '#ffffff',
  moduleBorderEnabled: false,
  moduleBorderColor: '#d9e3ee',
  moduleBorderWidth: 1,
  moduleBorderStyle: 'solid',
  moduleHeaderDecorationFit: 'contain',
  titleColor: '#20242a',
  titleFontId: DEFAULT_TITLE_FONT_ID,
  titleFontName: DEFAULT_TITLE_FONT_NAME,
  titleFontSize: 28,
  titleHeight: 64,
  titleBackgroundColor: '#e7f1ff',
  titleRadius: 8,
  columns: 2,
  imageWidth: 320,
  imageHeight: DEFAULT_IMAGE_HEIGHT,
  imageGap: 8,
  imageRadius: 6,
  imageBorderEnabled: false,
  imageBorderColor: '#d9e3ee',
  imageBorderWidth: 1,
  imageBorderStyle: 'solid',
  exportFormat: 'jpg',
  exportFileName: 'activity-long-image',
  configExportFileName: 'long-image-config',
  exportScaleMode: 'auto',
  exportPixelRatio: 1,
  exportWidthEnabled: false,
  exportWidth: 750,
  jpegQuality: DEFAULT_JPEG_QUALITY,
  targetFileSizeEnabled: true,
  targetFileSizeMb: 20,
  headerTransitionEnabled: true,
  headerTransitionHeight: 20,
  footerTransitionEnabled: false,
  footerTransitionHeight: 20,
  footerImageScale: 1,
})

export const cloneSettings = (settings: WorkspaceSettings): WorkspaceSettings => ({
  backgroundColor: settings.backgroundColor,
  padding: cloneSpacing(settings.padding),
  headerModuleGap: settings.headerModuleGap,
  headerModuleSpacerHeight: settings.headerModuleSpacerHeight,
  moduleFooterGap: settings.moduleFooterGap,
  footerPadding: cloneSpacing(settings.footerPadding),
  footerBackgroundColor: settings.footerBackgroundColor,
  moduleGap: settings.moduleGap,
  modulePadding: cloneSpacing(settings.modulePadding),
  moduleRadius: settings.moduleRadius,
  moduleRadiusIndependent: settings.moduleRadiusIndependent,
  moduleRadiusTopLeft: settings.moduleRadiusTopLeft,
  moduleRadiusTopRight: settings.moduleRadiusTopRight,
  moduleRadiusBottomRight: settings.moduleRadiusBottomRight,
  moduleRadiusBottomLeft: settings.moduleRadiusBottomLeft,
  moduleChamferEnabled: settings.moduleChamferEnabled,
  moduleChamferCorners: [...settings.moduleChamferCorners],
  moduleChamferDistance: settings.moduleChamferDistance,
  moduleBackgroundColor: settings.moduleBackgroundColor,
  moduleBorderEnabled: settings.moduleBorderEnabled,
  moduleBorderColor: settings.moduleBorderColor,
  moduleBorderWidth: settings.moduleBorderWidth,
  moduleBorderStyle: settings.moduleBorderStyle,
  moduleHeaderDecorationFit: settings.moduleHeaderDecorationFit,
  titleColor: settings.titleColor,
  titleFontId: settings.titleFontId,
  titleFontName: settings.titleFontName,
  titleFontSize: settings.titleFontSize,
  titleHeight: settings.titleHeight,
  titleBackgroundColor: settings.titleBackgroundColor,
  titleRadius: settings.titleRadius,
  columns: settings.columns,
  imageWidth: settings.imageWidth,
  imageHeight: settings.imageHeight,
  imageGap: settings.imageGap,
  imageRadius: settings.imageRadius,
  imageBorderEnabled: settings.imageBorderEnabled,
  imageBorderColor: settings.imageBorderColor,
  imageBorderWidth: settings.imageBorderWidth,
  imageBorderStyle: settings.imageBorderStyle,
  exportFormat: settings.exportFormat,
  exportFileName: settings.exportFileName,
  configExportFileName: settings.configExportFileName,
  exportScaleMode: settings.exportScaleMode,
  exportPixelRatio: settings.exportPixelRatio,
  exportWidthEnabled: settings.exportWidthEnabled,
  exportWidth: settings.exportWidth,
  jpegQuality: settings.jpegQuality,
  targetFileSizeEnabled: settings.targetFileSizeEnabled,
  targetFileSizeMb: settings.targetFileSizeMb,
  headerTransitionEnabled: settings.headerTransitionEnabled,
  headerTransitionHeight: settings.headerTransitionHeight,
  footerTransitionEnabled: settings.footerTransitionEnabled,
  footerTransitionHeight: settings.footerTransitionHeight,
  footerImageScale: settings.footerImageScale,
})

export const cloneModules = (modules: ModuleItem[]): ModuleItem[] =>
  modules.map((moduleItem) => ({
    ...moduleItem,
    images: moduleItem.images.map((image) => ({ ...image })),
  }))

export function areSettingsEqual(first: WorkspaceSettings, second: WorkspaceSettings) {
  return (
    first.backgroundColor === second.backgroundColor &&
    areSpacingsEqual(first.padding, second.padding) &&
    first.headerModuleGap === second.headerModuleGap &&
    first.headerModuleSpacerHeight === second.headerModuleSpacerHeight &&
    first.moduleFooterGap === second.moduleFooterGap &&
    areSpacingsEqual(first.footerPadding, second.footerPadding) &&
    first.footerBackgroundColor === second.footerBackgroundColor &&
    first.moduleGap === second.moduleGap &&
    areSpacingsEqual(first.modulePadding, second.modulePadding) &&
    first.moduleRadius === second.moduleRadius &&
    first.moduleRadiusIndependent === second.moduleRadiusIndependent &&
    first.moduleRadiusTopLeft === second.moduleRadiusTopLeft &&
    first.moduleRadiusTopRight === second.moduleRadiusTopRight &&
    first.moduleRadiusBottomRight === second.moduleRadiusBottomRight &&
    first.moduleRadiusBottomLeft === second.moduleRadiusBottomLeft &&
    first.moduleChamferEnabled === second.moduleChamferEnabled &&
    areStringArraysEqual(first.moduleChamferCorners, second.moduleChamferCorners) &&
    first.moduleChamferDistance === second.moduleChamferDistance &&
    first.moduleBackgroundColor === second.moduleBackgroundColor &&
    first.moduleBorderEnabled === second.moduleBorderEnabled &&
    first.moduleBorderColor === second.moduleBorderColor &&
    first.moduleBorderWidth === second.moduleBorderWidth &&
    first.moduleBorderStyle === second.moduleBorderStyle &&
    first.moduleHeaderDecorationFit === second.moduleHeaderDecorationFit &&
    first.titleColor === second.titleColor &&
    first.titleFontId === second.titleFontId &&
    first.titleFontName === second.titleFontName &&
    first.titleFontSize === second.titleFontSize &&
    first.titleHeight === second.titleHeight &&
    first.titleBackgroundColor === second.titleBackgroundColor &&
    first.titleRadius === second.titleRadius &&
    first.columns === second.columns &&
    first.imageWidth === second.imageWidth &&
    first.imageHeight === second.imageHeight &&
    first.imageGap === second.imageGap &&
    first.imageRadius === second.imageRadius &&
    first.imageBorderEnabled === second.imageBorderEnabled &&
    first.imageBorderColor === second.imageBorderColor &&
    first.imageBorderWidth === second.imageBorderWidth &&
    first.imageBorderStyle === second.imageBorderStyle &&
    first.exportFormat === second.exportFormat &&
    first.exportFileName === second.exportFileName &&
    first.configExportFileName === second.configExportFileName &&
    first.exportScaleMode === second.exportScaleMode &&
    first.exportPixelRatio === second.exportPixelRatio &&
    first.exportWidthEnabled === second.exportWidthEnabled &&
    first.exportWidth === second.exportWidth &&
    first.jpegQuality === second.jpegQuality &&
    first.targetFileSizeEnabled === second.targetFileSizeEnabled &&
    first.targetFileSizeMb === second.targetFileSizeMb &&
    first.headerTransitionEnabled === second.headerTransitionEnabled &&
    first.headerTransitionHeight === second.headerTransitionHeight &&
    first.footerTransitionEnabled === second.footerTransitionEnabled &&
    first.footerTransitionHeight === second.footerTransitionHeight &&
    first.footerImageScale === second.footerImageScale
  )
}

export function areRenderSettingsEqual(first: WorkspaceSettings, second: WorkspaceSettings) {
  return (
    first.backgroundColor === second.backgroundColor &&
    areSpacingsEqual(first.padding, second.padding) &&
    first.headerModuleGap === second.headerModuleGap &&
    first.headerModuleSpacerHeight === second.headerModuleSpacerHeight &&
    first.moduleFooterGap === second.moduleFooterGap &&
    areSpacingsEqual(first.footerPadding, second.footerPadding) &&
    first.footerBackgroundColor === second.footerBackgroundColor &&
    first.moduleGap === second.moduleGap &&
    areSpacingsEqual(first.modulePadding, second.modulePadding) &&
    first.moduleRadius === second.moduleRadius &&
    first.moduleRadiusIndependent === second.moduleRadiusIndependent &&
    first.moduleRadiusTopLeft === second.moduleRadiusTopLeft &&
    first.moduleRadiusTopRight === second.moduleRadiusTopRight &&
    first.moduleRadiusBottomRight === second.moduleRadiusBottomRight &&
    first.moduleRadiusBottomLeft === second.moduleRadiusBottomLeft &&
    first.moduleChamferEnabled === second.moduleChamferEnabled &&
    areStringArraysEqual(first.moduleChamferCorners, second.moduleChamferCorners) &&
    first.moduleChamferDistance === second.moduleChamferDistance &&
    first.moduleBackgroundColor === second.moduleBackgroundColor &&
    first.moduleBorderEnabled === second.moduleBorderEnabled &&
    first.moduleBorderColor === second.moduleBorderColor &&
    first.moduleBorderWidth === second.moduleBorderWidth &&
    first.moduleBorderStyle === second.moduleBorderStyle &&
    first.moduleHeaderDecorationFit === second.moduleHeaderDecorationFit &&
    first.titleColor === second.titleColor &&
    first.titleFontId === second.titleFontId &&
    first.titleFontSize === second.titleFontSize &&
    first.titleHeight === second.titleHeight &&
    first.titleBackgroundColor === second.titleBackgroundColor &&
    first.titleRadius === second.titleRadius &&
    first.columns === second.columns &&
    first.imageWidth === second.imageWidth &&
    first.imageHeight === second.imageHeight &&
    first.imageGap === second.imageGap &&
    first.imageRadius === second.imageRadius &&
    first.imageBorderEnabled === second.imageBorderEnabled &&
    first.imageBorderColor === second.imageBorderColor &&
    first.imageBorderWidth === second.imageBorderWidth &&
    first.imageBorderStyle === second.imageBorderStyle &&
    first.headerTransitionEnabled === second.headerTransitionEnabled &&
    first.headerTransitionHeight === second.headerTransitionHeight &&
    first.footerTransitionEnabled === second.footerTransitionEnabled &&
    first.footerTransitionHeight === second.footerTransitionHeight &&
    first.footerImageScale === second.footerImageScale
  )
}

export function areModuleDraftsEqual(firstModules: ModuleItem[], secondModules: ModuleItem[]) {
  if (firstModules.length !== secondModules.length) {
    return false
  }

  return firstModules.every((firstModule, index) => {
    const secondModule = secondModules[index]
    return (
      Boolean(secondModule) &&
      firstModule.id === secondModule.id &&
      firstModule.order === secondModule.order &&
      firstModule.title === secondModule.title &&
      firstModule.images.length === secondModule.images.length &&
      firstModule.images.every((image, imageIndex) => {
        const secondImage = secondModule.images[imageIndex]
        return Boolean(secondImage) && image.id === secondImage.id && image.order === secondImage.order
      })
    )
  })
}

export function normalizeImportedSettings(importedSettings: ImportedWorkspaceSettings) {
  const defaults = createDefaultSettings()
  const titleFontReference = normalizeTitleFontReference(importedSettings)

  return cloneSettings({
    backgroundColor: stringOrDefault(importedSettings.backgroundColor, defaults.backgroundColor),
    padding: normalizePagePadding(importedSettings.padding, defaults.padding),
    headerModuleGap: nonNegativeNumberOrDefault(importedSettings.headerModuleGap, defaults.headerModuleGap),
    headerModuleSpacerHeight: nonNegativeNumberOrDefault(
      importedSettings.headerModuleSpacerHeight,
      defaults.headerModuleSpacerHeight,
    ),
    moduleFooterGap: nonNegativeNumberOrDefault(importedSettings.moduleFooterGap, defaults.moduleFooterGap),
    footerPadding: normalizeSpacing(importedSettings.footerPadding, defaults.footerPadding),
    footerBackgroundColor: optionalString(importedSettings.footerBackgroundColor),
    moduleGap: nonNegativeNumberOrDefault(importedSettings.moduleGap, defaults.moduleGap),
    modulePadding: normalizeSpacing(importedSettings.modulePadding, defaults.modulePadding),
    moduleRadius: nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadius),
    moduleRadiusIndependent: importedSettings.moduleRadiusIndependent === true,
    moduleRadiusTopLeft: nonNegativeNumberOrDefault(importedSettings.moduleRadiusTopLeft, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadiusTopLeft)),
    moduleRadiusTopRight: nonNegativeNumberOrDefault(importedSettings.moduleRadiusTopRight, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadiusTopRight)),
    moduleRadiusBottomRight: nonNegativeNumberOrDefault(importedSettings.moduleRadiusBottomRight, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadiusBottomRight)),
    moduleRadiusBottomLeft: nonNegativeNumberOrDefault(importedSettings.moduleRadiusBottomLeft, nonNegativeNumberOrDefault(importedSettings.moduleRadius, defaults.moduleRadiusBottomLeft)),
    moduleChamferEnabled: importedSettings.moduleChamferEnabled === true,
    moduleChamferCorners: normalizeChamferCorners(importedSettings.moduleChamferCorners),
    moduleChamferDistance: nonNegativeNumberOrDefault(importedSettings.moduleChamferDistance, defaults.moduleChamferDistance),
    moduleBackgroundColor: stringOrDefault(importedSettings.moduleBackgroundColor, defaults.moduleBackgroundColor),
    moduleBorderEnabled: importedSettings.moduleBorderEnabled === true,
    moduleBorderColor: stringOrDefault(importedSettings.moduleBorderColor, defaults.moduleBorderColor),
    moduleBorderWidth: nonNegativeNumberOrDefault(importedSettings.moduleBorderWidth, defaults.moduleBorderWidth),
    moduleBorderStyle: normalizeModuleBorderStyle(importedSettings.moduleBorderStyle, defaults.moduleBorderStyle),
    moduleHeaderDecorationFit: 'contain',
    titleColor: stringOrDefault(importedSettings.titleColor, defaults.titleColor),
    ...titleFontReference,
    titleFontSize: nonNegativeNumberOrDefault(importedSettings.titleFontSize, defaults.titleFontSize),
    titleHeight: nonNegativeNumberOrDefault(importedSettings.titleHeight, defaults.titleHeight),
    titleBackgroundColor: stringOrDefault(importedSettings.titleBackgroundColor, defaults.titleBackgroundColor),
    titleRadius: nonNegativeNumberOrDefault(importedSettings.titleRadius, defaults.titleRadius),
    columns: Math.max(1, Math.floor(nonNegativeNumberOrDefault(importedSettings.columns, defaults.columns))),
    imageWidth: nonNegativeNumberOrDefault(importedSettings.imageWidth, defaults.imageWidth),
    imageHeight: positiveIntegerOrDefault(importedSettings.imageHeight, defaults.imageHeight),
    imageGap: nonNegativeNumberOrDefault(importedSettings.imageGap, defaults.imageGap),
    imageRadius: nonNegativeNumberOrDefault(importedSettings.imageRadius, defaults.imageRadius),
    imageBorderEnabled: importedSettings.imageBorderEnabled === true,
    imageBorderColor: stringOrDefault(importedSettings.imageBorderColor, defaults.imageBorderColor),
    imageBorderWidth: nonNegativeNumberOrDefault(importedSettings.imageBorderWidth, defaults.imageBorderWidth),
    imageBorderStyle: normalizeModuleBorderStyle(importedSettings.imageBorderStyle, defaults.imageBorderStyle),
    exportFormat: importedSettings.exportFormat === 'png' ? 'png' : 'jpg',
    exportFileName: stringOrDefault(importedSettings.exportFileName, defaults.exportFileName),
    configExportFileName: stringOrDefault(importedSettings.configExportFileName, defaults.configExportFileName),
    exportScaleMode: normalizeExportScaleMode(importedSettings.exportScaleMode, defaults.exportScaleMode),
    exportPixelRatio: numberInRangeOrDefault(importedSettings.exportPixelRatio, 0.5, 4, defaults.exportPixelRatio),
    exportWidthEnabled: importedSettings.exportWidthEnabled === true,
    exportWidth: integerInRangeOrDefault(importedSettings.exportWidth, 100, 10_000, defaults.exportWidth),
    jpegQuality: numberInRangeOrDefault(importedSettings.jpegQuality, 0.6, 1, defaults.jpegQuality),
    targetFileSizeEnabled: importedSettings.targetFileSizeEnabled === true,
    targetFileSizeMb: numberInRangeOrDefault(importedSettings.targetFileSizeMb, 1, 200, defaults.targetFileSizeMb),
    headerTransitionEnabled: importedSettings.headerTransitionEnabled === true,
    headerTransitionHeight: numberInRangeOrDefault(importedSettings.headerTransitionHeight, 8, 20, defaults.headerTransitionHeight),
    footerTransitionEnabled: importedSettings.footerTransitionEnabled === true,
    footerTransitionHeight: numberInRangeOrDefault(importedSettings.footerTransitionHeight, 10, 100, defaults.footerTransitionHeight),
    footerImageScale: numberInRangeOrDefault(importedSettings.footerImageScale, 0.1, 3, defaults.footerImageScale),
  })
}

export function getBuiltInTitleFontById(id: string) {
  return BUILT_IN_TITLE_FONTS.find((font) => font.id === id)
}

export function getBuiltInTitleFontByName(name: string) {
  const normalizedName = normalizeFontName(name)
  return BUILT_IN_TITLE_FONTS.find((font) => normalizeFontName(font.name) === normalizedName)
}

function normalizeChamferCorners(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((c): c is string => typeof c === 'string' && VALID_CHAMFER_CORNERS.includes(c))
}

function cloneSpacing(spacing: EdgeSpacing): EdgeSpacing {
  return {
    top: spacing.top,
    right: spacing.right,
    bottom: spacing.bottom,
    left: spacing.left,
  }
}

function areSpacingsEqual(first: EdgeSpacing, second: EdgeSpacing) {
  return first.top === second.top && first.right === second.right && first.bottom === second.bottom && first.left === second.left
}

function areStringArraysEqual(first: string[], second: string[]) {
  if (first.length !== second.length) return false
  return first.every((value, index) => value === second[index])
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

function normalizeTitleFontReference(importedSettings: ImportedWorkspaceSettings) {
  const titleFontId = trimmedString(importedSettings.titleFontId)
  const builtInFont = titleFontId ? getBuiltInTitleFontById(titleFontId) : undefined
  if (builtInFont) {
    return {
      titleFontId: builtInFont.id,
      titleFontName: builtInFont.name,
    }
  }

  const titleFontName = trimmedString(importedSettings.titleFontName)
  if (titleFontId && titleFontName && CUSTOM_TITLE_FONT_ID_PATTERN.test(titleFontId)) {
    return {
      titleFontId,
      titleFontName,
    }
  }

  const legacyBuiltInFont =
    typeof importedSettings.titleFontFamily === 'string'
      ? getBuiltInTitleFontByName(importedSettings.titleFontFamily)
      : undefined
  const fallbackFont = legacyBuiltInFont ?? DEFAULT_TITLE_FONT
  return {
    titleFontId: fallbackFont.id,
    titleFontName: fallbackFont.name,
  }
}

function normalizeModuleBorderStyle(value: unknown, defaultValue: ModuleBorderStyle) {
  return typeof value === 'string' && MODULE_BORDER_STYLES.includes(value as ModuleBorderStyle)
    ? (value as ModuleBorderStyle)
    : defaultValue
}

function normalizeExportScaleMode(value: unknown, defaultValue: ExportScaleMode) {
  return typeof value === 'string' && EXPORT_SCALE_MODES.includes(value as ExportScaleMode)
    ? (value as ExportScaleMode)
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

function optionalString(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim() : ''
  return normalized || null
}

function nonNegativeNumberOrDefault(value: unknown, defaultValue: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : defaultValue
}

function numberInRangeOrDefault(value: unknown, minimum: number, maximum: number, defaultValue: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum ? value : defaultValue
}

function integerInRangeOrDefault(value: unknown, minimum: number, maximum: number, defaultValue: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum ? Math.round(value) : defaultValue
}

function positiveIntegerOrDefault(value: unknown, defaultValue: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.round(value) : defaultValue
}

function trimmedString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function normalizeFontName(value: string) {
  return value.trim().toLocaleLowerCase('en-US')
}
