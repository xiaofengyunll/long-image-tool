import { invoke } from '@tauri-apps/api/core'
import { normalizeTextBoxStyle } from '../types/textBox'
import {
  isConfigShapeKind,
  isShapeCornerStyle,
  normalizePlacedShape,
  type ConfigShapeKind,
  type ShapeCornerStyle,
} from '../types/shape'
import type {
  ConfigImagePayload,
  ConfigShapeCoordinateSpace,
  ConfigShapePayload,
  ConfigTextBoxCoordinateSpace,
  ConfigTextBoxPayload,
  TemplateImage,
  WorkspaceConfigFile,
} from '../types/workspace'
import { normalizeImportedSettings } from './settings'

const BYTES_PER_MIB = 1024 * 1024
const MAX_CONFIG_FILE_BYTES = 30 * BYTES_PER_MIB
const MAX_CONFIG_IMAGE_PAYLOAD_BYTES = 10 * BYTES_PER_MIB
const MAX_CONFIG_IMAGE_SIDE = 32_767
const MAX_CONFIG_IMAGE_PIXELS = 160_000_000
const ALLOWED_CONFIG_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export interface WorkspaceConfigExportResult {
  fileName: string
  size: number
  cancelled: boolean
  path?: string
}

export interface WorkspaceConfigSaveTarget {
  fileName: string
  save: (config: WorkspaceConfigFile) => Promise<WorkspaceConfigExportResult>
}

export async function templateImageToConfigPayload(image: TemplateImage): Promise<ConfigImagePayload> {
  const response = await fetch(image.objectUrl)
  const blob = await response.blob()

  return {
    name: image.name,
    type: image.type || blob.type || 'application/octet-stream',
    size: blob.size || image.size,
    width: image.width,
    height: image.height,
    dataUrl: await blobToDataUrl(blob),
  }
}

export async function configPayloadToTemplateImage(payload: ConfigImagePayload): Promise<TemplateImage> {
  const validatedPayload = validateConfigImagePayloadStructure(payload, payload.name || 'template-image')
  const blob = dataUrlToBlob(validatedPayload.dataUrl, validatedPayload.type, validatedPayload.name)
  const dimensions = await readDataUrlImageDimensions(validatedPayload.dataUrl, validatedPayload.name, blob)

  return {
    name: validatedPayload.name || 'template-image',
    type: validatedPayload.type || blob.type,
    size: blob.size || validatedPayload.size || 0,
    width: dimensions.width,
    height: dimensions.height,
    objectUrl: URL.createObjectURL(blob),
  }
}

export async function readWorkspaceConfigFile(file: File): Promise<WorkspaceConfigFile> {
  if (file.size > MAX_CONFIG_FILE_BYTES) {
    throw new Error(`配置文件过大，最大支持 ${MAX_CONFIG_FILE_BYTES / BYTES_PER_MIB} MB`)
  }

  const text = await file.text()
  let parsedConfig: unknown

  try {
    parsedConfig = JSON.parse(text)
  } catch {
    throw new Error('配置文件不是有效 JSON')
  }

  return validateWorkspaceConfigFile(parsedConfig)
}

async function validateWorkspaceConfigFile(value: unknown): Promise<WorkspaceConfigFile> {
  if (!isRecord(value)) {
    throw new Error('配置文件结构无效')
  }

  if (value.version !== 1) {
    throw new Error('配置文件版本不受支持')
  }

  if (!value.headerImage || !value.settings) {
    throw new Error('配置文件缺少头图或样式配置')
  }

  if (!isRecord(value.settings)) {
    throw new Error('配置文件样式配置结构无效')
  }

  const headerImage = await validateConfigImagePayload(value.headerImage, '头图')
  const footerImage =
    value.footerImage === null || value.footerImage === undefined
      ? null
      : await validateConfigImagePayload(value.footerImage, '尾图')
  const moduleHeaderDecorationImage =
    value.moduleHeaderDecorationImage === null || value.moduleHeaderDecorationImage === undefined
      ? null
      : await validateConfigImagePayload(value.moduleHeaderDecorationImage, '模块装饰图')

  return {
    version: 1,
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : '',
    headerImage,
    footerImage,
    moduleHeaderDecorationImage,
    settings: normalizeImportedSettings(value.settings),
    textBoxes: validateConfigTextBoxes(value.textBoxes),
    // `shapes` was added after version 1 configs were already in use. Migrate
    // those historical configs before entering the validator for the new field.
    shapes: value.shapes === undefined ? [] : validateConfigShapes(value.shapes),
  }
}

export async function downloadWorkspaceConfigFile(
  config: WorkspaceConfigFile,
  fileName: string,
): Promise<WorkspaceConfigExportResult> {
  const target = await selectWorkspaceConfigSaveTarget(fileName)
  if (!target) {
    const finalFileName = ensureFileExtension(fileName, 'json', 'long-image-config')
    return {
      fileName: finalFileName,
      size: 0,
      cancelled: true,
    }
  }

  return target.save(config)
}

export async function selectWorkspaceConfigSaveTarget(fileName: string): Promise<WorkspaceConfigSaveTarget | null> {
  const finalFileName = ensureFileExtension(fileName, 'json', 'long-image-config')

  if (isTauriDesktopRuntime()) {
    return selectTauriConfigSaveTarget(finalFileName)
  }

  if (canUseBrowserSavePicker()) {
    return selectBrowserConfigSaveTarget(finalFileName)
  }

  return {
    fileName: finalFileName,
    save: (config) => {
      const blob = configToBlob(config)
      return Promise.resolve(saveConfigBlobWithDownloadLink(blob, finalFileName))
    },
  }
}

async function selectTauriConfigSaveTarget(fileName: string): Promise<WorkspaceConfigSaveTarget | null> {
  const selectedPath = await invoke<string | null>('select_export_save_path', {
    input: {
      defaultFileName: fileName,
      filterName: 'JSON Config',
      extensions: ['json'],
    },
  })

  if (!selectedPath) {
    return null
  }

  const finalPath = ensurePathExtension(selectedPath, 'json')
  return {
    fileName: getPathFileName(finalPath) || fileName,
    save: async (config) => {
      const blob = configToBlob(config)
      const result = await invoke<{ path: string; byteLength: number }>('save_export_file', {
        input: {
          path: finalPath,
          base64: await blobToBase64(blob),
        },
      })

      return {
        fileName: getPathFileName(result.path) || fileName,
        size: result.byteLength || blob.size,
        cancelled: false,
        path: result.path,
      }
    },
  }
}

async function selectBrowserConfigSaveTarget(fileName: string): Promise<WorkspaceConfigSaveTarget | null> {
  try {
    const handle = await (window as unknown as Window & BrowserSavePickerWindow).showSaveFilePicker({
      suggestedName: fileName,
      types: [
        {
          description: 'JSON Config',
          accept: {
            'application/json': ['.json'],
          },
        },
      ],
    })

    return {
      fileName: handle.name || fileName,
      save: async (config) => {
        const blob = configToBlob(config)
        const writable = await handle.createWritable()
        await writable.write(blob)
        await writable.close()

        return {
          fileName: handle.name || fileName,
          size: blob.size,
          cancelled: false,
        }
      },
    }
  } catch (error) {
    if (isAbortError(error)) {
      return null
    }

    throw error
  }
}

function configToBlob(config: WorkspaceConfigFile) {
  return new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
}

function saveConfigBlobWithDownloadLink(blob: Blob, fileName: string): WorkspaceConfigExportResult {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')

  try {
    link.href = objectUrl
    link.download = fileName
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
  }

  return {
    fileName,
    size: blob.size,
    cancelled: false,
  }
}

export function ensureFileExtension(fileName: string, extension: string, fallbackName: string) {
  const sanitizedName = sanitizeFileName(fileName) || fallbackName
  const normalizedExtension = extension.toLowerCase()
  const lowerName = sanitizedName.toLowerCase()

  return lowerName.endsWith(`.${normalizedExtension}`) ? sanitizedName : `${sanitizedName}.${normalizedExtension}`
}

export function sanitizeFileName(fileName: string) {
  return fileName
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('图片转配置数据失败'))
    reader.readAsDataURL(blob)
  })
}

async function validateConfigImagePayload(value: unknown, label: string): Promise<ConfigImagePayload> {
  const payload = validateConfigImagePayloadStructure(value, label)
  await readDataUrlImageDimensions(payload.dataUrl, payload.name)
  return payload
}

function validateConfigImagePayloadStructure(value: unknown, label: string): ConfigImagePayload {
  if (!isRecord(value)) {
    throw new Error(`配置文件中的${label}结构无效`)
  }

  const name = typeof value.name === 'string' && value.name.trim() ? value.name : label
  const dataUrl = typeof value.dataUrl === 'string' ? value.dataUrl : ''
  const parsedDataUrl = parseImageDataUrl(dataUrl, name)
  const payloadType = typeof value.type === 'string' ? value.type : ''
  const normalizedType = payloadType && ALLOWED_CONFIG_IMAGE_TYPES.has(payloadType) ? payloadType : parsedDataUrl.mimeType
  const size = normalizeNonNegativeNumber(value.size)
  const width = normalizeNonNegativeNumber(value.width)
  const height = normalizeNonNegativeNumber(value.height)

  if (!ALLOWED_CONFIG_IMAGE_TYPES.has(normalizedType)) {
    throw new Error(`配置文件中的图片 ${name} 类型 ${normalizedType || '未知'} 不受支持`)
  }

  if (parsedDataUrl.byteLength > MAX_CONFIG_IMAGE_PAYLOAD_BYTES) {
    throw new Error(`配置文件中的图片 ${name} 数据过大，单张最大支持 ${MAX_CONFIG_IMAGE_PAYLOAD_BYTES / BYTES_PER_MIB} MB`)
  }

  if (width > MAX_CONFIG_IMAGE_SIDE || height > MAX_CONFIG_IMAGE_SIDE || width * height > MAX_CONFIG_IMAGE_PIXELS) {
    throw new Error(`配置文件中的图片 ${name} 尺寸过大`)
  }

  return {
    name,
    type: normalizedType,
    size: size || parsedDataUrl.byteLength,
    width,
    height,
    dataUrl,
  }
}

function dataUrlToBlob(dataUrl: string, fallbackType: string, label: string) {
  const { base64Data, mimeType } = parseImageDataUrl(dataUrl, label)
  const binary = decodeBase64(base64Data, label)
  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }

  return new Blob([bytes], { type: fallbackType || mimeType })
}

async function readDataUrlImageDimensions(dataUrl: string, fileName: string, imageBlob?: Blob) {
  const blob = imageBlob ?? dataUrlToBlob(dataUrl, '', fileName)
  if (typeof globalThis.createImageBitmap === 'function') {
    try {
      const bitmap = await globalThis.createImageBitmap(blob)
      const dimensions = {
        width: bitmap.width,
        height: bitmap.height,
      }
      bitmap.close()
      validateDecodedImageDimensions(dimensions, fileName)
      return dimensions
    } catch {
      if (typeof Image !== 'function') {
        throw new Error(`配置文件中的图片 ${fileName || '未命名图片'} 无法解码`)
      }
    }
  }

  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const dimensions = {
        width: image.naturalWidth,
        height: image.naturalHeight,
      }
      try {
        validateDecodedImageDimensions(dimensions, fileName)
        resolve(dimensions)
      } catch (error) {
        reject(error)
      }
    }
    image.onerror = () => reject(new Error(`配置文件中的图片 ${fileName || '未命名图片'} 无法解码`))
    image.src = dataUrl
  })
}

function validateDecodedImageDimensions(dimensions: { width: number; height: number }, fileName: string) {
  if (dimensions.width <= 0 || dimensions.height <= 0) {
    throw new Error(`配置文件中的图片 ${fileName || '未命名图片'} 无法解码`)
  }

  if (
    dimensions.width > MAX_CONFIG_IMAGE_SIDE ||
    dimensions.height > MAX_CONFIG_IMAGE_SIDE ||
    dimensions.width * dimensions.height > MAX_CONFIG_IMAGE_PIXELS
  ) {
    throw new Error(`配置文件中的图片 ${fileName || '未命名图片'} 尺寸过大`)
  }
}

function parseImageDataUrl(dataUrl: string, label: string) {
  const match = /^data:([^;,]+);base64,([^,]*)$/.exec(dataUrl)
  if (!match) {
    throw new Error(`配置文件中的图片 ${label} 数据格式无效`)
  }

  const mimeType = match[1].toLowerCase()
  if (!ALLOWED_CONFIG_IMAGE_TYPES.has(mimeType)) {
    throw new Error(`配置文件中的图片 ${label} 类型 ${mimeType} 不受支持`)
  }

  const base64Data = match[2]
  if (!base64Data) {
    throw new Error(`配置文件中的图片 ${label} base64 数据无效`)
  }

  const binary = decodeBase64(base64Data, label)

  return {
    mimeType,
    base64Data,
    byteLength: binary.length,
  }
}

function decodeBase64(base64Data: string, label: string) {
  try {
    const binary = globalThis.atob(base64Data)
    if (globalThis.btoa(binary).replace(/=+$/, '') !== base64Data.replace(/=+$/, '')) {
      throw new Error('base64 round trip failed')
    }
    return binary
  } catch {
    throw new Error(`配置文件中的图片 ${label} base64 数据无效`)
  }
}

function normalizeNonNegativeNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function validateConfigTextBoxes(value: unknown): ConfigTextBoxPayload[] | undefined {
  if (value === undefined) {
    return undefined
  }

  if (!Array.isArray(value)) {
    throw new Error('配置文件中的文本框结构无效')
  }

  return value.map((item, index) => validateConfigTextBox(item, index))
}

function validateConfigTextBox(value: unknown, index: number): ConfigTextBoxPayload {
  if (!isRecord(value)) {
    throw new Error(`配置文件中的第 ${index + 1} 个文本框结构无效`)
  }

  const coordinateSpace = normalizeConfigTextBoxCoordinateSpace(value.coordinateSpace)

  return {
    ...(coordinateSpace ? { coordinateSpace } : {}),
    text: typeof value.text === 'string' ? value.text : '',
    x: normalizeNonNegativeNumber(value.x),
    y: normalizeNonNegativeNumber(value.y),
    width: normalizePositiveNumber(value.width, 1),
    height: normalizePositiveNumber(value.height, 1),
    style: normalizeTextBoxStyle(isRecord(value.style) ? value.style : undefined),
  }
}

function validateConfigShapes(value: unknown): ConfigShapePayload[] {
  if (!Array.isArray(value)) {
    throw new Error('配置文件中的图形结构无效')
  }

  return value.map((item, index) => validateConfigShape(item, index))
}

function validateConfigShape(value: unknown, index: number): ConfigShapePayload {
  if (!isRecord(value)) {
    throw new Error(`配置文件中的第 ${index + 1} 个图形结构无效`)
  }

  if (!isConfigShapeKind(value.kind)) {
    throw new Error(`配置文件中的第 ${index + 1} 个图形类型无效`)
  }

  const coordinateSpace = validateOptionalConfigShapeCoordinateSpace(value.coordinateSpace, index)
  const rawKind = value.kind
  const kind = rawKind === 'roundedRect' || rawKind === 'beveledRect' ? 'rect' : rawKind
  const legacyCornerStyle = getLegacyCornerStyle(rawKind)
  const cornerStyle = validateOptionalShapeCornerStyle(value.cornerStyle, index) ?? legacyCornerStyle
  const legacyCornerSize = rawKind === 'roundedRect'
    ? validateOptionalShapeNumber(value.radius, index, 'radius', { min: 0 })
    : rawKind === 'beveledRect'
      ? validateOptionalShapeNumber(value.bevel, index, 'bevel', { min: 0 })
      : 0
  const cornerSize = validateOptionalShapeNumber(value.cornerSize, index, 'cornerSize', { min: 0 }) ?? legacyCornerSize ?? 0
  const parallelogramOffset = validateOptionalShapeNumber(
    value.parallelogramOffset,
    index,
    'parallelogramOffset',
  ) ?? 0
  const normalized = normalizePlacedShape({
    id: `shape-config-${index}`,
    kind,
    x: requireShapeNumber(value.x, index, 'x', { min: 0 }),
    y: requireShapeNumber(value.y, index, 'y', { min: 0 }),
    width: requireShapeNumber(value.width, index, 'width', { min: 0, exclusiveMin: true }),
    height: requireShapeNumber(value.height, index, 'height', { min: 0, exclusiveMin: true }),
    rotation: requireShapeNumber(value.rotation, index, 'rotation'),
    opacity: requireShapeNumber(value.opacity, index, 'opacity', { min: 0, max: 1 }),
    fillColor: requireShapeString(value.fillColor, index, 'fillColor'),
    strokeColor: requireShapeString(value.strokeColor, index, 'strokeColor'),
    strokeWidth: requireShapeNumber(value.strokeWidth, index, 'strokeWidth', { min: 0 }),
    cornerStyle,
    cornerSize,
    parallelogramOffset,
  })

  return {
    ...(coordinateSpace ? { coordinateSpace } : {}),
    kind: normalized.kind,
    x: normalized.x,
    y: normalized.y,
    width: normalized.width,
    height: normalized.height,
    rotation: normalized.rotation,
    opacity: normalized.opacity,
    fillColor: normalized.fillColor,
    strokeColor: normalized.strokeColor,
    strokeWidth: normalized.strokeWidth,
    cornerStyle: normalized.cornerStyle,
    cornerSize: normalized.cornerSize,
    parallelogramOffset: normalized.parallelogramOffset,
  }
}

function getLegacyCornerStyle(kind: ConfigShapeKind): ShapeCornerStyle {
  if (kind === 'roundedRect') return 'rounded'
  if (kind === 'beveledRect') return 'beveled'
  return 'square'
}

function validateOptionalShapeCornerStyle(value: unknown, index: number): ShapeCornerStyle | undefined {
  if (value === undefined) return undefined
  if (isShapeCornerStyle(value)) return value
  throw new Error(`配置文件中的第 ${index + 1} 个图形字段 cornerStyle 无效`)
}

function validateOptionalShapeNumber(
  value: unknown,
  index: number,
  field: string,
  options: { min?: number; max?: number; exclusiveMin?: boolean } = {},
) {
  return value === undefined ? undefined : requireShapeNumber(value, index, field, options)
}

function validateOptionalConfigShapeCoordinateSpace(value: unknown, index: number): ConfigShapeCoordinateSpace | undefined {
  if (value === undefined) {
    return undefined
  }

  if (value === 'canvas' || value === 'header' || value === 'footer') {
    return value
  }

  throw new Error(`配置文件中的第 ${index + 1} 个图形坐标空间无效`)
}

function requireShapeNumber(
  value: unknown,
  index: number,
  field: string,
  options: { min?: number; max?: number; exclusiveMin?: boolean } = {},
) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`配置文件中的第 ${index + 1} 个图形字段 ${field} 无效`)
  }

  if (options.min !== undefined) {
    const violatesMin = options.exclusiveMin ? value <= options.min : value < options.min
    if (violatesMin) {
      throw new Error(`配置文件中的第 ${index + 1} 个图形字段 ${field} 无效`)
    }
  }

  if (options.max !== undefined && value > options.max) {
    throw new Error(`配置文件中的第 ${index + 1} 个图形字段 ${field} 无效`)
  }

  return value
}

function requireShapeString(value: unknown, index: number, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`配置文件中的第 ${index + 1} 个图形字段 ${field} 无效`)
  }

  return value
}
function normalizeConfigTextBoxCoordinateSpace(value: unknown): ConfigTextBoxCoordinateSpace | undefined {
  return value === 'canvas' || value === 'header' || value === 'footer' ? value : undefined
}

function normalizeConfigShapeCoordinateSpace(value: unknown): ConfigShapeCoordinateSpace | undefined {
  return value === 'canvas' || value === 'header' || value === 'footer' ? value : undefined
}

function normalizeFiniteNumber(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function normalizeNumberInRange(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
}

function normalizeString(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value : fallback
}

function normalizePositiveNumber(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isTauriDesktopRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function canUseBrowserSavePicker() {
  if (typeof window === 'undefined') {
    return false
  }
  const candidate = window as Window & Partial<BrowserSavePickerWindow>
  return typeof candidate.showSaveFilePicker === 'function'
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}

function ensurePathExtension(path: string, extension: string) {
  const normalizedExtension = extension.toLowerCase()
  return path.toLowerCase().endsWith(`.${normalizedExtension}`) ? path : `${path}.${normalizedExtension}`
}

function getPathFileName(path: string) {
  const segments = path.split(/[\\/]/).filter(Boolean)
  return segments.at(-1) ?? ''
}

async function blobToBase64(blob: Blob) {
  const dataUrl = await blobToDataUrl(blob)
  const base64 = dataUrl.split(',')[1]
  if (!base64) {
    throw new Error('配置文件数据编码失败')
  }

  return base64
}

interface BrowserSaveFilePickerOptions {
  suggestedName?: string
  types?: Array<{
    description?: string
    accept: Record<string, string[]>
  }>
}

interface BrowserSavePickerWindow {
  showSaveFilePicker: (options: BrowserSaveFilePickerOptions) => Promise<BrowserFileSystemFileHandle>
}

interface BrowserFileSystemFileHandle {
  name: string
  createWritable: () => Promise<BrowserFileSystemWritableFileStream>
}

interface BrowserFileSystemWritableFileStream {
  write: (data: Blob) => Promise<void>
  close: () => Promise<void>
}
