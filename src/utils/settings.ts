import type {
  EdgeSpacing,
  ModuleBorderStyle,
  ModuleItem,
  RowCropRatioRule,
  WorkspaceSettings,
} from '../types/workspace'
import { BUILT_IN_TITLE_FONT_FAMILIES } from '../types/workspace'

type LegacyRowCropRatios = WorkspaceSettings['rowCropRatios'] | Record<string, unknown> | string | null | undefined
export type ImportedWorkspaceSettings = Partial<
  Omit<WorkspaceSettings, 'footerPadding' | 'moduleBorderStyle' | 'modulePadding' | 'padding' | 'rowCropRatios' | 'titleFontFamily'>
> & {
  footerPadding?: Partial<EdgeSpacing> | null
  moduleBorderStyle?: unknown
  modulePadding?: Partial<EdgeSpacing> | null
  padding?: Partial<EdgeSpacing> | null
  titleFontFamily?: unknown
  rowCropRatios?: LegacyRowCropRatios
}

export const DEFAULT_TITLE_FONT_FAMILY = BUILT_IN_TITLE_FONT_FAMILIES[0]
export const DEFAULT_JPEG_QUALITY = 1

const MODULE_BORDER_STYLES: ModuleBorderStyle[] = ['solid', 'dashed', 'dotted', 'none']

export const createDefaultSettings = (): WorkspaceSettings => ({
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

export const cloneSettings = (settings: WorkspaceSettings): WorkspaceSettings => ({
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
    first.moduleFooterGap === second.moduleFooterGap &&
    areSpacingsEqual(first.footerPadding, second.footerPadding) &&
    first.moduleGap === second.moduleGap &&
    areSpacingsEqual(first.modulePadding, second.modulePadding) &&
    first.moduleRadius === second.moduleRadius &&
    first.moduleBackgroundColor === second.moduleBackgroundColor &&
    first.moduleBorderEnabled === second.moduleBorderEnabled &&
    first.moduleBorderColor === second.moduleBorderColor &&
    first.moduleBorderWidth === second.moduleBorderWidth &&
    first.moduleBorderStyle === second.moduleBorderStyle &&
    first.moduleHeaderDecorationFit === second.moduleHeaderDecorationFit &&
    first.titleColor === second.titleColor &&
    first.titleFontFamily === second.titleFontFamily &&
    first.titleFontSize === second.titleFontSize &&
    first.titleHeight === second.titleHeight &&
    first.titleBackgroundColor === second.titleBackgroundColor &&
    first.titleRadius === second.titleRadius &&
    first.columns === second.columns &&
    first.imageWidth === second.imageWidth &&
    first.imageGap === second.imageGap &&
    first.imageRadius === second.imageRadius &&
    areRowCropRatiosEqual(first.rowCropRatios, second.rowCropRatios) &&
    first.exportFormat === second.exportFormat &&
    first.exportFileName === second.exportFileName &&
    first.configExportFileName === second.configExportFileName &&
    first.jpegQuality === second.jpegQuality
  )
}

export function areRenderSettingsEqual(first: WorkspaceSettings, second: WorkspaceSettings) {
  return (
    first.backgroundColor === second.backgroundColor &&
    areSpacingsEqual(first.padding, second.padding) &&
    first.headerModuleGap === second.headerModuleGap &&
    first.moduleFooterGap === second.moduleFooterGap &&
    areSpacingsEqual(first.footerPadding, second.footerPadding) &&
    first.moduleGap === second.moduleGap &&
    areSpacingsEqual(first.modulePadding, second.modulePadding) &&
    first.moduleRadius === second.moduleRadius &&
    first.moduleBackgroundColor === second.moduleBackgroundColor &&
    first.moduleBorderEnabled === second.moduleBorderEnabled &&
    first.moduleBorderColor === second.moduleBorderColor &&
    first.moduleBorderWidth === second.moduleBorderWidth &&
    first.moduleBorderStyle === second.moduleBorderStyle &&
    first.moduleHeaderDecorationFit === second.moduleHeaderDecorationFit &&
    first.titleColor === second.titleColor &&
    first.titleFontFamily === second.titleFontFamily &&
    first.titleFontSize === second.titleFontSize &&
    first.titleHeight === second.titleHeight &&
    first.titleBackgroundColor === second.titleBackgroundColor &&
    first.titleRadius === second.titleRadius &&
    first.columns === second.columns &&
    first.imageWidth === second.imageWidth &&
    first.imageGap === second.imageGap &&
    first.imageRadius === second.imageRadius &&
    areRowCropRatiosEqual(first.rowCropRatios, second.rowCropRatios)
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
      firstModule.title === secondModule.title
    )
  })
}

export function normalizeImportedSettings(importedSettings: ImportedWorkspaceSettings) {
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

function areRowCropRatiosEqual(firstRules: RowCropRatioRule[], secondRules: RowCropRatioRule[]) {
  if (firstRules.length !== secondRules.length) {
    return false
  }

  return firstRules.every((firstRule, index) => {
    const secondRule = secondRules[index]
    return Boolean(secondRule) && firstRule.row === secondRule.row && firstRule.ratio === secondRule.ratio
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
