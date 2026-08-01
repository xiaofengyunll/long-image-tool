import type { TextBox, TextBoxStyle } from './textBox'
import type { PlacedShapeElement, PlacedShapeKind, ShapeCornerStyle } from './shape'

export interface EdgeSpacing {
  top: number
  right: number
  bottom: number
  left: number
}

export const BUILT_IN_TITLE_FONTS = [
  { id: 'builtin:system-sans-serif', name: 'System Sans', fontFamily: 'sans-serif' },
  { id: 'builtin:microsoft-yahei', name: 'Microsoft YaHei', fontFamily: 'Microsoft YaHei' },
  { id: 'builtin:simsun', name: 'SimSun', fontFamily: 'SimSun' },
  { id: 'builtin:simhei', name: 'SimHei', fontFamily: 'SimHei' },
  { id: 'builtin:kaiti', name: 'KaiTi', fontFamily: 'KaiTi' },
  { id: 'builtin:fangsong', name: 'FangSong', fontFamily: 'FangSong' },
  { id: 'builtin:arial', name: 'Arial', fontFamily: 'Arial' },
  { id: 'builtin:helvetica', name: 'Helvetica', fontFamily: 'Helvetica' },
  { id: 'builtin:times-new-roman', name: 'Times New Roman', fontFamily: 'Times New Roman' },
  { id: 'builtin:georgia', name: 'Georgia', fontFamily: 'Georgia' },
  { id: 'builtin:verdana', name: 'Verdana', fontFamily: 'Verdana' },
] as const

export type BuiltInTitleFont = (typeof BUILT_IN_TITLE_FONTS)[number]
export type BuiltInTitleFontId = BuiltInTitleFont['id']
export type TitleFontFormat = 'ttf' | 'otf' | 'woff' | 'woff2'

export interface LocalTitleFontRecord {
  readonly id: string
  name: string
  normalizedName: string
  fileName: string
  format: TitleFontFormat
  data: ArrayBuffer
  readonly createdAt: string
}

export interface TitleFontReference {
  titleFontId: string
  titleFontName: string
}

export interface RowCropRatioRule {
  row: number
  ratio: number
}

export type ModuleBorderStyle = 'solid' | 'dashed' | 'dotted' | 'none'
export type ExportScaleMode = 'auto' | 'original' | 'compressed' | 'custom'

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

export interface WorkspaceSettings extends TitleFontReference {
  backgroundColor: string
  padding: EdgeSpacing
  headerModuleGap: number
  headerModuleSpacerHeight: number
  moduleFooterGap: number
  footerPadding: EdgeSpacing
  footerBackgroundColor: string | null
  moduleGap: number
  modulePadding: EdgeSpacing
  moduleRadius: number // keep as unified/default value
  moduleRadiusIndependent: boolean
  moduleRadiusTopLeft: number
  moduleRadiusTopRight: number
  moduleRadiusBottomRight: number
  moduleRadiusBottomLeft: number
  moduleChamferEnabled: boolean
  moduleChamferCorners: string[]
  moduleChamferDistance: number
  moduleBackgroundColor: string
  moduleBorderEnabled: boolean
  moduleBorderColor: string
  moduleBorderWidth: number
  moduleBorderStyle: ModuleBorderStyle
  moduleHeaderDecorationFit: 'contain'
  titleColor: string
  titleFontSize: number
  titleHeight: number
  titleBackgroundColor: string
  titleRadius: number
  columns: number
  imageWidth: number
  imageHeight: number
  imageGap: number
  imageRadius: number
  imageBorderEnabled: boolean
  imageBorderColor: string
  imageBorderWidth: number
  imageBorderStyle: ModuleBorderStyle
  /** @deprecated Import compatibility only. Runtime layout ignores this field. */
  rowCropRatios?: RowCropRatioRule[]
  exportFormat: 'png' | 'jpg'
  exportFileName: string
  configExportFileName: string
  exportScaleMode: ExportScaleMode
  exportPixelRatio: number
  exportWidthEnabled: boolean
  exportWidth: number
  jpegQuality: number
  targetFileSizeEnabled: boolean
  targetFileSizeMb: number
  headerTransitionEnabled: boolean
  headerTransitionHeight: number
  footerTransitionEnabled: boolean
  footerTransitionHeight: number
  footerImageScale: number
}

export type ImportSlot = 'header' | 'footer' | 'assetsFolder' | 'assetsArchive' | 'config'

export interface ImportedFileSummary {
  name: string
  count: number
  updatedAt: string
}

export interface RenderProgress {
  stage: 'idle' | 'importing' | 'ready' | 'rendering' | 'done' | 'error'
  percent: number
  message: string
}

export interface TemplateImage {
  name: string
  type: string
  size: number
  width: number
  height: number
  objectUrl: string
}

export type DecorationImage = TemplateImage

export interface ImageItem {
  id: string
  order: number
  name: string
  relativePath: string
  file: File
  objectUrl: string
  width: number
  height: number
  size: number
}

export interface ModuleItem {
  id: string
  order: number
  sourceName: string
  title: string
  images: ImageItem[]
}

export interface AssetImportStats {
  sourceName: string
  totalFiles: number
  imageFiles: number
  ignoredFiles: number
  unsupportedArchives: number
  emptyModules: number
  estimatedPixels: number
  importedAt: string
}

export interface LayoutRect {
  x: number
  y: number
  width: number
  height: number
}

export interface TemplateExportRegion {
  type: 'header' | 'headerModuleSpacer' | 'footer'
  rect: LayoutRect
  coordinateSpace: 'header' | 'footer'
}

export interface TemplateImageLayout {
  type: 'header' | 'footer'
  image: TemplateImage
  rect: LayoutRect
  scale: number
}

export interface DecorationImageLayout {
  image: DecorationImage
  rect: LayoutRect
}

export interface ImageCropRect {
  x: number
  y: number
  width: number
  height: number
}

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

export interface ImageRowLayout {
  rowNumber: number
  rect: LayoutRect
  cropHeight: number
  rowHeight: number
  imageWidth: number
  isLastIncompleteRow: boolean
  appliedCropRatio: number | null
  images: ImageLayout[]
}

export interface ModuleLayout {
  module: ModuleItem
  rect: LayoutRect
  contentRect: LayoutRect
  titleRect: LayoutRect
  decorationRect: DecorationImageLayout | null
  imageGridRect: LayoutRect
  rows: ImageRowLayout[]
}

export type HeaderTransitionTarget = 'headerModuleSpacer' | 'module' | 'headerOnly'

export interface LongImageLayout {
  width: number
  height: number
  backgroundRect: LayoutRect
  bodyRect: LayoutRect
  header: TemplateImageLayout | null
  headerTransitionRect: LayoutRect | null
  headerTransitionTarget: HeaderTransitionTarget | null
  headerModuleSpacer: LayoutRect | null
  footer: TemplateImageLayout | null
  footerAreaRect: LayoutRect | null
  footerTransitionRect: LayoutRect | null
  modules: ModuleLayout[]
  textBoxes: TextBox[]
  placedShapes: PlacedShapeElement[]
  templateExportRegions: TemplateExportRegion[]
  stats: {
    moduleCount: number
    imageCount: number
    rowCount: number
  }
}

export interface ConfigImagePayload {
  name: string
  type: string
  size: number
  width: number
  height: number
  dataUrl: string
}

export type ConfigTextBoxCoordinateSpace = 'canvas' | 'header' | 'footer'

export interface ConfigTextBoxPayload {
  coordinateSpace?: ConfigTextBoxCoordinateSpace
  text: string
  x: number
  y: number
  width: number
  height: number
  style: TextBoxStyle
}

export type ConfigShapeCoordinateSpace = 'canvas' | 'header' | 'footer'

export interface ConfigShapePayload {
  coordinateSpace?: ConfigShapeCoordinateSpace
  kind: PlacedShapeKind
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity: number
  fillColor: string
  strokeColor: string
  strokeWidth: number
  cornerStyle: ShapeCornerStyle
  cornerSize: number
  parallelogramOffset: number
}

export interface WorkspaceConfigFile {
  version: 1
  exportedAt: string
  headerImage: ConfigImagePayload
  footerImage: ConfigImagePayload | null
  moduleHeaderDecorationImage: ConfigImagePayload | null
  settings: WorkspaceSettings
  textBoxes?: ConfigTextBoxPayload[]
  shapes?: ConfigShapePayload[]
}
