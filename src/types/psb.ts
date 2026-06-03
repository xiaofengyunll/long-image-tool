import type { ConfigImagePayload, WorkspaceSettings } from './workspace'

export interface PsbSourceInfo {
  path: string
  fileSize: number
}

export interface PsbDocumentInfo {
  format: string
  width: number
  height: number
  depth: number
  colorMode: string
}

export interface PsbLayerBounds {
  top: number
  left: number
  bottom: number
  right: number
}

export interface PsbSectionDivider {
  dividerType: string
  blendMode: string | null
  subtype: number | null
}

export interface PsbColorValue {
  colorSpace: string
  components: number[]
  hex: string | null
}

export interface PsbLayerColors {
  label: string | null
  fill: PsbColorValue | null
  stroke: PsbColorValue | null
  text: PsbColorValue | null
}

export type PsbCornerRadius =
  | number
  | {
      topLeft: number
      topRight: number
      bottomRight: number
      bottomLeft: number
    }

export interface PsbShapeInfo {
  cornerRadius: PsbCornerRadius | null
}

export interface PsbLayerNode {
  id: string
  name: string
  visible: boolean
  opacity: number
  bbox: PsbLayerBounds
  sectionDivider?: PsbSectionDivider
  colors: PsbLayerColors
  shape: PsbShapeInfo
  children: PsbLayerNode[]
}

export interface PsbParseWarning {
  code: string
  section: string
  offset: number
  message: string
}

export type PsbParseError = PsbParseWarning

export type PsbParseErrorDto = PsbParseWarning

export interface PsbParseResult {
  version: number
  source: PsbSourceInfo
  document: PsbDocumentInfo
  layers: PsbLayerNode[]
  warnings: PsbParseWarning[]
  errors: PsbParseError[]
}

export interface PsbImportState {
  sourcePath: string
  result: PsbParseResult | null
  warnings: PsbParseWarning[]
  error: PsbParseErrorDto | null
  parsedAt: string | null
  isParsing: boolean
  status: 'idle' | 'parsing' | 'ready' | 'error'
}

export interface PsbTemplateLayerNameConfig {
  header: string
  footer: string
  contentContainer: string
  moduleBackground: string
  moduleTitleDecoration: string
}

export type PsbTemplateLayerRole = keyof PsbTemplateLayerNameConfig

export const DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG: PsbTemplateLayerNameConfig = {
  header: '头图',
  footer: '尾图',
  contentContainer: '内容区/模块容器',
  moduleBackground: '模块背景',
  moduleTitleDecoration: '模块标题饰图',
}

export interface PsbTemplateLayerMatch {
  role: PsbTemplateLayerRole
  configuredName: string
  layerId: string | null
  layerName: string | null
  matched: boolean
}

export interface PsbTemplateConfigPatch {
  settings: Partial<WorkspaceSettings>
  headerImage: ConfigImagePayload | null
  footerImage: ConfigImagePayload | null
  moduleHeaderDecorationImage: ConfigImagePayload | null
}

export interface ExportPsbLayerImageInput {
  path: string
  layerId: string
  format: 'png'
}

export interface ExportPsbLayerImageResult {
  name: string
  mimeType: 'image/png'
  width: number
  height: number
  byteLength: number
  dataUrl: string
}
