// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  configPayloadToTemplateImage,
  downloadWorkspaceConfigFile,
  ensureFileExtension,
  readWorkspaceConfigFile,
  sanitizeFileName,
} from '../../src/utils/configFile'
import { createDefaultSettings } from '../../src/utils/settings'
import type { ConfigImagePayload, WorkspaceConfigFile } from '../../src/types/workspace'

const validPngDataUrl =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lX8B6wAAAABJRU5ErkJggg=='

const saveMock = vi.hoisted(() => vi.fn())
const invokeMock = vi.hoisted(() => vi.fn())

vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: saveMock,
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}))

const payload: ConfigImagePayload = {
  name: 'template.png',
  type: 'image/png',
  size: 70,
  width: 100,
  height: 50,
  dataUrl: validPngDataUrl,
}

function configFile(config: unknown) {
  return new File([JSON.stringify(config)], 'config.json', { type: 'application/json' })
}

function configFileWithSize(config: unknown, size: number) {
  const file = configFile(config)
  Object.defineProperty(file, 'size', { value: size })
  return file
}

function validConfig(): WorkspaceConfigFile {
  return {
    version: 1,
    exportedAt: '2026-05-28T00:00:00.000Z',
    headerImage: payload,
    footerImage: payload,
    moduleHeaderDecorationImage: null,
    settings: createDefaultSettings(),
  }
}

describe('configFile utilities', () => {
  beforeEach(() => {
    saveMock.mockReset()
    invokeMock.mockReset()
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async (source: Blob) => {
        const bytes = new Uint8Array(await source.arrayBuffer())
        const isPng =
          bytes[0] === 0x89 &&
          bytes[1] === 0x50 &&
          bytes[2] === 0x4e &&
          bytes[3] === 0x47 &&
          bytes[4] === 0x0d &&
          bytes[5] === 0x0a &&
          bytes[6] === 0x1a &&
          bytes[7] === 0x0a

        if (!isPng) {
          throw new Error('invalid image')
        }

        return {
          width: 1,
          height: 1,
          close: vi.fn(),
        }
      }),
    )
    vi.stubGlobal('Image', undefined)
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:template.png')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('reads a supported workspace config file', async () => {
    await expect(
      readWorkspaceConfigFile(
        configFile({
          ...validConfig(),
          unknownField: 'kept out of runtime state',
          moduleHeaderDecorationImage: {
            ...payload,
            name: 'decoration.png',
            type: '',
            dataUrl: validPngDataUrl,
          },
        }),
      ),
    ).resolves.toMatchObject({
      version: 1,
      headerImage: payload,
      footerImage: payload,
      moduleHeaderDecorationImage: {
        name: 'decoration.png',
        type: 'image/png',
      },
    })
  })

  it('returns normalized settings instead of raw parsed settings', async () => {
    const legacySettings = createDefaultSettings() as unknown as Record<string, unknown>
    delete legacySettings.titleFontId
    delete legacySettings.titleFontName

    const config = await readWorkspaceConfigFile(
      configFile({
        ...validConfig(),
        settings: {
          ...legacySettings,
          columns: 2.9,
          imageWidth: -1,
          titleFontFamily: 'Georgia',
          rowCropRatios: '1:0.75\n2:8',
          unknownNestedField: 'ignored',
        },
      }),
    )

    expect(config.settings.columns).toBe(2)
    expect(config.settings.imageWidth).toBe(320)
    expect(config.settings.titleFontId).toBe('builtin:georgia')
    expect(config.settings.titleFontName).toBe('Georgia')
    expect(config.settings.rowCropRatios).toEqual([{ row: 1, ratio: 0.75 }])
    expect(config.settings.footerBackgroundColor).toBeNull()
    expect('unknownNestedField' in config.settings).toBe(false)
  })

  it('imports and preserves a configured footer area background color', async () => {
    const config = await readWorkspaceConfigFile(
      configFile({
        ...validConfig(),
        settings: {
          ...createDefaultSettings(),
          footerBackgroundColor: '#123456',
        },
      }),
    )

    expect(config.settings.footerBackgroundColor).toBe('#123456')
  })

  it('rejects unsupported versions, incomplete configs, and invalid JSON', async () => {
    await expect(readWorkspaceConfigFile(configFile({ ...validConfig(), version: 2 }))).rejects.toThrow(
      '配置文件版本不受支持',
    )
    await expect(readWorkspaceConfigFile(configFile({ version: 1, settings: createDefaultSettings() }))).rejects.toThrow(
      '配置文件缺少头图、尾图或样式配置',
    )
    await expect(readWorkspaceConfigFile(configFile({ ...validConfig(), settings: null }))).rejects.toThrow(
      '配置文件缺少头图、尾图或样式配置',
    )
    await expect(readWorkspaceConfigFile(new File(['{bad json'], 'bad.json'))).rejects.toThrow(
      '配置文件不是有效 JSON',
    )
  })

  it('rejects config files that are too large before reading JSON', async () => {
    await expect(readWorkspaceConfigFile(configFileWithSize(validConfig(), 31 * 1024 * 1024))).rejects.toThrow(
      '配置文件过大',
    )
  })

  it('rejects malformed image payloads with clear messages', async () => {
    await expect(
      readWorkspaceConfigFile(configFile({ ...validConfig(), headerImage: { ...payload, dataUrl: 'not-a-data-url' } })),
    ).rejects.toThrow('配置文件中的图片 template.png 数据格式无效')
    await expect(
      readWorkspaceConfigFile(
        configFile({
          ...validConfig(),
          headerImage: { ...payload, type: 'text/plain', dataUrl: 'data:text/plain;base64,eA==' },
        }),
      ),
    ).rejects.toThrow('配置文件中的图片 template.png 类型 text/plain 不受支持')
    await expect(
      readWorkspaceConfigFile(
        configFile({
          ...validConfig(),
          headerImage: { ...payload, dataUrl: 'data:image/png;base64,!!!!' },
        }),
      ),
    ).rejects.toThrow('配置文件中的图片 template.png base64 数据无效')
    await expect(
      readWorkspaceConfigFile(
        configFile({
          ...validConfig(),
          headerImage: { ...payload, dataUrl: `data:image/png;base64,${'A'.repeat(14 * 1024 * 1024)}` },
        }),
      ),
    ).rejects.toThrow('配置文件中的图片 template.png 数据过大')
    await expect(
      readWorkspaceConfigFile(
        configFile({
          ...validConfig(),
          headerImage: { ...payload, width: 40_000 },
        }),
      ),
    ).rejects.toThrow('配置文件中的图片 template.png 尺寸过大')
    await expect(
      readWorkspaceConfigFile(
        configFile({
          ...validConfig(),
          headerImage: { ...payload, dataUrl: 'data:image/png;base64,eA==' },
        }),
      ),
    ).rejects.toThrow('配置文件中的图片 template.png 无法解码')
  })

  it('validates payloads again when converting config images to template images', async () => {
    await expect(
      configPayloadToTemplateImage({
        ...payload,
        dataUrl: 'data:image/svg+xml;base64,eA==',
      }),
    ).rejects.toThrow('配置文件中的图片 template.png 类型 image/svg+xml 不受支持')
    await expect(configPayloadToTemplateImage(payload)).resolves.toMatchObject({
      name: 'template.png',
      width: 1,
      height: 1,
      objectUrl: 'blob:template.png',
    })
  })

  it('sanitizes downloaded config file names and keeps existing extensions', () => {
    expect(sanitizeFileName('  活动 配置:/<>  ')).toBe('活动-配置')
    expect(ensureFileExtension('activity.JSON', 'json', 'fallback')).toBe('activity.JSON')
    expect(ensureFileExtension(' activity config ', 'json', 'fallback')).toBe('activity-config.json')
    expect(ensureFileExtension('   ', 'json', 'fallback')).toBe('fallback.json')
  })

  it('uses the Tauri save dialog and write command when exporting config in desktop runtime', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: {},
      configurable: true,
    })
    saveMock.mockResolvedValue('G:\\exports\\long-image-config')
    invokeMock.mockResolvedValue({
      path: 'G:\\exports\\long-image-config.json',
      byteLength: 128,
    })

    const config = validConfig()
    config.settings.footerBackgroundColor = '#123456'
    const result = await downloadWorkspaceConfigFile(config, 'long-image-config')
    const invokePayload = invokeMock.mock.calls[0][1].input
    const exportedConfig = JSON.parse(atob(invokePayload.base64))

    expect(saveMock).toHaveBeenCalledWith({
      defaultPath: 'long-image-config.json',
      filters: [{ name: 'JSON Config', extensions: ['json'] }],
    })
    expect(invokePayload.path).toBe('G:\\exports\\long-image-config.json')
    expect(exportedConfig.version).toBe(1)
    expect(exportedConfig.settings.footerBackgroundColor).toBe('#123456')
    expect(result).toEqual({
      fileName: 'long-image-config.json',
      size: 128,
      cancelled: false,
      path: 'G:\\exports\\long-image-config.json',
    })
  })

  it('returns a cancelled result when config save dialog is cancelled', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: {},
      configurable: true,
    })
    saveMock.mockResolvedValue(null)

    const result = await downloadWorkspaceConfigFile(validConfig(), 'long-image-config')

    expect(invokeMock).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      fileName: 'long-image-config.json',
      cancelled: true,
    })
  })

  it('uses browser save picker for config export when available outside Tauri', async () => {
    const writeMock = vi.fn().mockResolvedValue(undefined)
    const closeMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window, 'showSaveFilePicker', {
      value: vi.fn().mockResolvedValue({
        name: 'picked-config.json',
        createWritable: vi.fn().mockResolvedValue({
          write: writeMock,
          close: closeMock,
        }),
      }),
      configurable: true,
    })

    const result = await downloadWorkspaceConfigFile(validConfig(), 'picked-config')

    expect((window as unknown as { showSaveFilePicker: ReturnType<typeof vi.fn> }).showSaveFilePicker).toHaveBeenCalledWith({
      suggestedName: 'picked-config.json',
      types: [{ description: 'JSON Config', accept: { 'application/json': ['.json'] } }],
    })
    expect(writeMock.mock.calls[0][0]).toBeInstanceOf(Blob)
    expect(closeMock).toHaveBeenCalled()
    expect(result).toMatchObject({
      fileName: 'picked-config.json',
      cancelled: false,
    })
  })
})
