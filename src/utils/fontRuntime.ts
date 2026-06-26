import { BUILT_IN_TITLE_FONTS } from '../types/workspace'
import type { BuiltInTitleFont, LocalTitleFontRecord, TitleFontFormat } from '../types/workspace'
import { LocalTitleFontLibrary } from './localFontLibrary'
import { DEFAULT_TITLE_FONT, getBuiltInTitleFontById } from './settings'

const SUPPORTED_FONT_FORMATS: readonly TitleFontFormat[] = ['ttf', 'otf', 'woff', 'woff2']
const MAX_FONT_FILE_BYTES = 32 * 1024 * 1024
const SUPPORTED_FONT_SIGNATURES = [
  [0x00, 0x01, 0x00, 0x00],
  [0x4f, 0x54, 0x54, 0x4f],
  [0x74, 0x72, 0x75, 0x65],
  [0x74, 0x79, 0x70, 0x31],
  [0x74, 0x74, 0x63, 0x66],
  [0x77, 0x4f, 0x46, 0x46],
  [0x77, 0x4f, 0x46, 0x32],
] as const
const registeredLocalFonts = new Map<string, RegisteredLocalTitleFont>()
const availableBuiltInFontIds = new Set<string>([DEFAULT_TITLE_FONT.id])

export interface RegisteredLocalTitleFont {
  id: string
  name: string
  fontFamily: string
  fontFace: FontFace
}

export type TitleFontResolution =
  | {
      status: 'available'
      id: string
      name: string
      fontFamily: string
      source: 'built-in' | 'local'
    }
  | {
      status: 'missing'
      id: string
    }

export interface StoredFontRegistrationResult {
  registered: RegisteredLocalTitleFont[]
  failed: Array<{ id: string; name: string; error: Error }>
}

export interface BuiltInFontDetectionResult {
  available: BuiltInTitleFont[]
  missing: BuiltInTitleFont[]
}

export interface AvailableTitleFontReference {
  titleFontId: string
  titleFontName: string
  missingFontName: string | null
}

export interface ValidatedTitleFontFile {
  format: TitleFontFormat
  data: ArrayBuffer
}

export function supportsCustomTitleFonts() {
  return typeof globalThis.FontFace === 'function' && Boolean(globalThis.document?.fonts)
}

export function getTitleFontFormatFromFileName(fileName: string): TitleFontFormat | null {
  const extension = fileName.trim().match(/\.([^.]+)$/)?.[1]?.toLocaleLowerCase('en-US')
  return SUPPORTED_FONT_FORMATS.includes(extension as TitleFontFormat) ? (extension as TitleFontFormat) : null
}

export async function validateTitleFontFile(name: string, file: File): Promise<ValidatedTitleFontFile> {
  const format = getTitleFontFormatFromFileName(file.name)
  if (!format) {
    throw new Error('仅支持 ttf、otf、woff 和 woff2 字体文件')
  }
  validateTitleFontData(file.size)
  if (!supportsCustomTitleFonts()) {
    throw new Error('当前环境不支持 FontFace API，无法加载自定义字体')
  }

  const data = await file.arrayBuffer()
  validateTitleFontData(data.byteLength, data)
  try {
    await new FontFace('LongImageTitleFontValidation', data.slice(0)).load()
  } catch (error) {
    throw new Error(`字体「${name}」加载失败：${errorMessage(error)}`, { cause: error })
  }
  return { format, data }
}

export async function validateAndRegisterTitleFontFile(id: string, name: string, file: File) {
  const { format, data } = await validateTitleFontFile(name, file)
  const registered = await registerLocalTitleFont({
    id,
    name,
    normalizedName: name.trim().toLocaleLowerCase('en-US'),
    fileName: file.name,
    format,
    data,
    createdAt: new Date().toISOString(),
  })
  return { format, data, registered }
}

export async function registerLocalTitleFont(record: LocalTitleFontRecord): Promise<RegisteredLocalTitleFont> {
  const existing = registeredLocalFonts.get(record.id)
  if (existing) {
    return existing
  }
  if (!SUPPORTED_FONT_FORMATS.includes(record.format)) {
    throw new Error(`字体「${record.name}」格式不受支持`)
  }
  validateTitleFontData(record.data.byteLength, record.data)
  if (!supportsCustomTitleFonts()) {
    throw new Error('当前环境不支持 FontFace API，无法加载自定义字体')
  }

  const fontFamily = getLocalTitleFontFamily(record.id)
  let fontFace: FontFace | null = null
  let added = false
  try {
    fontFace = new FontFace(fontFamily, record.data.slice(0))
    await fontFace.load()
    document.fonts.add(fontFace)
    added = true
    await document.fonts.ready
  } catch (error) {
    if (added && fontFace) {
      document.fonts.delete?.(fontFace)
    }
    throw new Error(`字体「${record.name}」加载失败：${errorMessage(error)}`, { cause: error })
  }

  const registered = {
    id: record.id,
    name: record.name,
    fontFamily,
    fontFace: fontFace!,
  }
  registeredLocalFonts.set(record.id, registered)
  return registered
}

export async function registerStoredLocalTitleFonts(
  library: Pick<LocalTitleFontLibrary, 'list'> = new LocalTitleFontLibrary(),
): Promise<StoredFontRegistrationResult> {
  const records = await library.list()
  const result: StoredFontRegistrationResult = { registered: [], failed: [] }

  for (const record of records) {
    try {
      result.registered.push(await registerLocalTitleFont(record))
    } catch (error) {
      result.failed.push({
        id: record.id,
        name: record.name,
        error: toError(error),
      })
    }
  }

  return result
}

export async function detectBuiltInTitleFonts(): Promise<BuiltInFontDetectionResult> {
  const result: BuiltInFontDetectionResult = {
    available: [DEFAULT_TITLE_FONT],
    missing: [],
  }

  for (const font of BUILT_IN_TITLE_FONTS) {
    if (font.id === DEFAULT_TITLE_FONT.id) {
      continue
    }

    if (await canLoadLocalBuiltInFont(font)) {
      availableBuiltInFontIds.add(font.id)
      result.available.push(font)
    } else {
      availableBuiltInFontIds.delete(font.id)
      result.missing.push(font)
    }
  }

  return result
}

export function resolveTitleFontById(id: string): TitleFontResolution {
  const builtIn = getBuiltInTitleFontById(id)
  if (builtIn) {
    return availableBuiltInFontIds.has(builtIn.id)
      ? {
          status: 'available',
          id: builtIn.id,
          name: builtIn.name,
          fontFamily: builtIn.fontFamily,
          source: 'built-in',
        }
      : { status: 'missing', id }
  }

  const local = registeredLocalFonts.get(id)
  return local
    ? {
        status: 'available',
        id: local.id,
        name: local.name,
        fontFamily: local.fontFamily,
        source: 'local',
      }
    : { status: 'missing', id }
}

export function resolveCanvasTitleFontFamily(id: string) {
  const resolution = resolveTitleFontById(id)
  return resolution.status === 'available' ? resolution.fontFamily : DEFAULT_TITLE_FONT.fontFamily
}

export function resolveAvailableTitleFontReference(id: string, nameSnapshot: string): AvailableTitleFontReference {
  const resolution = resolveTitleFontById(id)
  if (resolution.status === 'available') {
    return {
      titleFontId: resolution.id,
      titleFontName: resolution.name,
      missingFontName: null,
    }
  }

  return {
    titleFontId: DEFAULT_TITLE_FONT.id,
    titleFontName: DEFAULT_TITLE_FONT.name,
    missingFontName: nameSnapshot.trim() || id,
  }
}

export function quoteCanvasFontFamily(fontFamily: string) {
  if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(fontFamily)) {
    return fontFamily
  }

  return `"${fontFamily.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

export function clearRegisteredLocalTitleFonts() {
  registeredLocalFonts.clear()
  availableBuiltInFontIds.clear()
  availableBuiltInFontIds.add(DEFAULT_TITLE_FONT.id)
}

export function unregisterLocalTitleFont(id: string) {
  const registered = registeredLocalFonts.get(id)
  if (!registered) {
    return
  }

  document.fonts?.delete?.(registered.fontFace)
  registeredLocalFonts.delete(id)
}

function getLocalTitleFontFamily(id: string) {
  return `LongImageTitleFont-${id}`
}

function validateTitleFontData(byteLength: number, data?: ArrayBuffer) {
  if (byteLength <= 0) {
    throw new Error('字体文件不能为空')
  }
  if (byteLength > MAX_FONT_FILE_BYTES) {
    throw new Error(`字体文件过大，最大支持 ${MAX_FONT_FILE_BYTES / 1024 / 1024} MB`)
  }
  if (data && !hasSupportedFontSignature(data)) {
    throw new Error('字体文件内容无效或格式不受支持')
  }
}

function hasSupportedFontSignature(data: ArrayBuffer) {
  if (data.byteLength < 4) {
    return false
  }

  const signature = new Uint8Array(data, 0, 4)
  return SUPPORTED_FONT_SIGNATURES.some((candidate) =>
    candidate.every((value, index) => signature[index] === value),
  )
}

async function canLoadLocalBuiltInFont(font: BuiltInTitleFont) {
  if (typeof globalThis.FontFace !== 'function') {
    return false
  }

  try {
    const probeFamily = `LongImageBuiltInFontProbe-${font.id.replaceAll(':', '-')}`
    await new FontFace(probeFamily, `local(${quoteCssString(font.fontFamily)})`).load()
    return true
  } catch {
    return false
  }
}

function quoteCssString(value: string) {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

function toError(error: unknown) {
  return error instanceof Error ? error : new Error(errorMessage(error))
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '未知错误'
}
