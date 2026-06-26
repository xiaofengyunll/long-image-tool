// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalTitleFontRecord } from '../../src/types/workspace'
import {
  clearRegisteredLocalTitleFonts,
  detectBuiltInTitleFonts,
  getTitleFontFormatFromFileName,
  quoteCanvasFontFamily,
  registerLocalTitleFont,
  registerStoredLocalTitleFonts,
  resolveAvailableTitleFontReference,
  resolveCanvasTitleFontFamily,
  resolveTitleFontById,
  supportsCustomTitleFonts,
  validateAndRegisterTitleFontFile,
  validateTitleFontFile,
  unregisterLocalTitleFont,
} from '../../src/utils/fontRuntime'

const FONT_ID = '6ba7b810-9dad-41d1-80b4-00c04fd430c8'
const validFontBytes = (signature = 'wOF2') => new TextEncoder().encode(`${signature}font-data`)

class MockFontFace {
  static shouldFail = false
  static availableLocalFamilies: string[] = []
  readonly family: string
  readonly source: string | BinaryData

  constructor(family: string, source: string | BinaryData) {
    this.family = family
    this.source = source
  }

  async load() {
    if (MockFontFace.shouldFail) {
      throw new Error('invalid font')
    }
    if (
      typeof this.source === 'string' &&
      this.source.startsWith('local(') &&
      !MockFontFace.availableLocalFamilies.some((family) => this.source.includes(`"${family}"`))
    ) {
      throw new Error('local font unavailable')
    }
    return this
  }
}

function record(id = FONT_ID, name = 'My Font'): LocalTitleFontRecord {
  return {
    id,
    name,
    normalizedName: name.toLocaleLowerCase('en-US'),
    fileName: 'my-font.woff2',
    format: 'woff2',
    data: validFontBytes().buffer,
    createdAt: '2026-06-11T00:00:00.000Z',
  }
}

function installFontApi(availableFamilies: string[] = []) {
  const add = vi.fn()
  const deleteFont = vi.fn(() => true)
  const check = vi.fn(() => true)
  MockFontFace.availableLocalFamilies = availableFamilies
  Object.defineProperty(globalThis, 'FontFace', { configurable: true, value: MockFontFace })
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { add, check, delete: deleteFont, ready: Promise.resolve() },
  })
  return { add, check, deleteFont }
}

beforeEach(() => {
  clearRegisteredLocalTitleFonts()
  MockFontFace.shouldFail = false
  MockFontFace.availableLocalFamilies = []
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(globalThis, 'FontFace')
})

describe('font runtime', () => {
  it('recognizes supported font file extensions case-insensitively', () => {
    expect(getTitleFontFormatFromFileName('font.TTF')).toBe('ttf')
    expect(getTitleFontFormatFromFileName('font.otf')).toBe('otf')
    expect(getTitleFontFormatFromFileName('font.woff')).toBe('woff')
    expect(getTitleFontFormatFromFileName('font.woff2')).toBe('woff2')
    expect(getTitleFontFormatFromFileName('font.png')).toBeNull()
  })

  it('reports unsupported environments and rejects custom font registration', async () => {
    Object.defineProperty(document, 'fonts', { configurable: true, value: undefined })
    expect(supportsCustomTitleFonts()).toBe(false)
    await expect(registerLocalTitleFont(record())).rejects.toThrow('当前环境不支持 FontFace API')
  })

  it('loads, registers, and resolves custom fonts strictly by ID', async () => {
    const { add, deleteFont } = installFontApi()
    const registered = await registerLocalTitleFont(record())

    expect(registered.fontFamily).toBe(`LongImageTitleFont-${FONT_ID}`)
    expect(add).toHaveBeenCalledOnce()
    expect(resolveTitleFontById(FONT_ID)).toMatchObject({
      status: 'available',
      id: FONT_ID,
      fontFamily: `LongImageTitleFont-${FONT_ID}`,
      source: 'local',
    })
    expect(resolveTitleFontById('different-id')).toEqual({ status: 'missing', id: 'different-id' })

    unregisterLocalTitleFont(FONT_ID)
    expect(deleteFont).toHaveBeenCalledWith(registered.fontFace)
    expect(resolveTitleFontById(FONT_ID)).toEqual({ status: 'missing', id: FONT_ID })
  })

  it('rejects damaged fonts and does not register them', async () => {
    const { add } = installFontApi()
    MockFontFace.shouldFail = true

    await expect(registerLocalTitleFont(record())).rejects.toThrow('字体「My Font」加载失败：invalid font')
    expect(add).not.toHaveBeenCalled()
    expect(resolveTitleFontById(FONT_ID)).toEqual({ status: 'missing', id: FONT_ID })
  })

  it('rejects unsupported formats found in stored records', async () => {
    installFontApi()
    const unsupported = { ...record(), format: 'eot' } as unknown as LocalTitleFontRecord
    await expect(registerLocalTitleFont(unsupported)).rejects.toThrow('字体「My Font」格式不受支持')
  })

  it('validates a font file before registering it', async () => {
    installFontApi()
    const file = new File([validFontBytes()], 'title.WOFF2')
    const validated = await validateTitleFontFile('Title Font', file)

    expect(validated.format).toBe('woff2')
    expect(resolveTitleFontById(FONT_ID)).toEqual({ status: 'missing', id: FONT_ID })
    const result = await validateAndRegisterTitleFontFile(FONT_ID, 'Title Font', file)
    expect(result.format).toBe('woff2')
    expect(result.data.byteLength).toBe(validFontBytes().byteLength)
    await expect(
      validateAndRegisterTitleFontFile('another-id', 'Bad Font', new File(['x'], 'font.txt')),
    ).rejects.toThrow('仅支持 ttf、otf、woff 和 woff2')
  })

  it('rejects damaged font files before registration or persistence', async () => {
    const { add } = installFontApi()
    MockFontFace.shouldFail = true

    await expect(validateTitleFontFile('Broken Font', new File([validFontBytes('OTTO')], 'broken.ttf'))).rejects.toThrow(
      '字体「Broken Font」加载失败：invalid font',
    )
    expect(add).not.toHaveBeenCalled()
  })

  it('rejects empty, oversized, and forged font files before FontFace loading', async () => {
    const { add } = installFontApi()
    const loadSpy = vi.spyOn(MockFontFace.prototype, 'load')
    const oversized = {
      name: 'large.ttf',
      size: 32 * 1024 * 1024 + 1,
      arrayBuffer: vi.fn(),
    } as unknown as File

    await expect(validateTitleFontFile('Empty Font', new File([], 'empty.ttf'))).rejects.toThrow('字体文件不能为空')
    await expect(validateTitleFontFile('Large Font', oversized)).rejects.toThrow('字体文件过大，最大支持 32 MB')
    await expect(validateTitleFontFile('Forged Font', new File(['not-a-font'], 'forged.ttf'))).rejects.toThrow(
      '字体文件内容无效或格式不受支持',
    )

    expect(oversized.arrayBuffer).not.toHaveBeenCalled()
    expect(loadSpy).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it.each([
    ['TrueType', new Uint8Array([0x00, 0x01, 0x00, 0x00])],
    ['OpenType', validFontBytes('OTTO')],
    ['Apple TrueType', validFontBytes('true')],
    ['Type 1', validFontBytes('typ1')],
    ['TrueType collection', validFontBytes('ttcf')],
    ['WOFF', validFontBytes('wOFF')],
    ['WOFF2', validFontBytes('wOF2')],
  ])('accepts the supported %s signature', async (_label, bytes) => {
    installFontApi()

    await expect(validateTitleFontFile('Valid Font', new File([bytes], 'valid.ttf'))).resolves.toMatchObject({
      format: 'ttf',
    })
  })

  it('removes a font face when registration fails after adding it to the document', async () => {
    const { add, deleteFont } = installFontApi()
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add, delete: deleteFont, ready: Promise.reject(new Error('font set failed')) },
    })

    await expect(registerLocalTitleFont(record())).rejects.toThrow('字体「My Font」加载失败：font set failed')
    expect(add).toHaveBeenCalledOnce()
    expect(deleteFont).toHaveBeenCalledOnce()
    expect(resolveTitleFontById(FONT_ID)).toEqual({ status: 'missing', id: FONT_ID })
  })

  it('registers stored fonts on startup while reporting individual failures', async () => {
    installFontApi()
    const badRecord = record('bad-id', 'Bad Font')
    const goodRecord = record('good-id', 'Good Font')
    const list = vi.fn().mockResolvedValue([goodRecord, badRecord])
    const loadSpy = vi.spyOn(MockFontFace.prototype, 'load').mockImplementation(async function () {
      if (this.family.endsWith('bad-id')) {
        throw new Error('broken')
      }
      return this
    })

    const result = await registerStoredLocalTitleFonts({ list })

    expect(loadSpy).toHaveBeenCalledTimes(2)
    expect(result.registered.map((font) => font.id)).toEqual(['good-id'])
    expect(result.failed).toMatchObject([{ id: 'bad-id', name: 'Bad Font' }])
  })

  it('detects built-in fonts through local loading instead of fallback-prone fonts.check', async () => {
    const { check } = installFontApi(['Arial'])
    const result = await detectBuiltInTitleFonts()

    expect(resolveTitleFontById('builtin:arial')).toMatchObject({ status: 'available', source: 'built-in' })
    expect(resolveTitleFontById('builtin:georgia')).toEqual({ status: 'missing', id: 'builtin:georgia' })
    expect(result.available.map((font) => font.id)).toContain('builtin:arial')
    expect(result.missing.map((font) => font.id)).toContain('builtin:georgia')
    expect(check).not.toHaveBeenCalled()
  })

  it('treats unverified built-in fonts as missing and safely quotes Canvas font families', () => {
    installFontApi(['Arial'])

    expect(resolveTitleFontById('builtin:arial')).toEqual({ status: 'missing', id: 'builtin:arial' })
    expect(resolveCanvasTitleFontFamily('missing-id')).toBe('sans-serif')
    expect(quoteCanvasFontFamily('sans-serif')).toBe('sans-serif')
    expect(quoteCanvasFontFamily('My "Font"\\Family')).toBe('"My \\"Font\\"\\\\Family"')
  })

  it('resolves available references and falls missing references back to the default font', async () => {
    installFontApi()
    await registerLocalTitleFont(record())

    expect(resolveAvailableTitleFontReference(FONT_ID, 'Wrong snapshot')).toEqual({
      titleFontId: FONT_ID,
      titleFontName: 'My Font',
      missingFontName: null,
    })
    expect(resolveAvailableTitleFontReference('missing-id', 'Missing Font')).toEqual({
      titleFontId: 'builtin:system-sans-serif',
      titleFontName: 'System Sans',
      missingFontName: 'Missing Font',
    })
  })
})
