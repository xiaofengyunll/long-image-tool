export interface EdgeSpacing {
  top: number
  right: number
  bottom: number
  left: number
}

export interface WorkspaceSettings {
  backgroundColor: string
  padding: EdgeSpacing
  moduleGap: number
  modulePadding: EdgeSpacing
  moduleRadius: number
  moduleBackgroundColor: string
  moduleHeaderDecorationFit: 'contain'
  titleColor: string
  titleFontFamily: string
  titleFontSize: number
  titleHeight: number
  titleBackgroundColor: string
  titleRadius: number
  columns: number
  imageWidth: number
  imageGap: number
  imageRadius: number
  rowCropRatios: Record<string, number>
  exportFormat: 'png' | 'jpg'
  exportFileName: string
  configExportFileName: string
  jpegQuality: number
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
}

export interface ImageRowLayout {
  rowNumber: number
  rect: LayoutRect
  cropHeight: number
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

export interface LongImageLayout {
  width: number
  height: number
  backgroundRect: LayoutRect
  bodyRect: LayoutRect
  header: TemplateImageLayout | null
  footer: TemplateImageLayout | null
  modules: ModuleLayout[]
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

export interface WorkspaceConfigFile {
  version: 1
  exportedAt: string
  headerImage: ConfigImagePayload
  footerImage: ConfigImagePayload
  moduleHeaderDecorationImage: ConfigImagePayload | null
  settings: WorkspaceSettings
}
