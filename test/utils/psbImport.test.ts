import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openMock = vi.fn()
const invokeMock = vi.fn()

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: openMock,
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}))

describe('psbImport utils', () => {
  beforeEach(() => {
    openMock.mockReset()
    invokeMock.mockReset()
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns null when the native file dialog is cancelled', async () => {
    const { selectPsbFile } = await import('../../src/utils/psbImport')
    openMock.mockResolvedValue(null)

    await expect(selectPsbFile()).resolves.toBeNull()
    expect(openMock).toHaveBeenCalledWith({
      multiple: false,
      filters: [{ name: 'Photoshop Document', extensions: ['psb', 'psd'] }],
    })
  })

  it('normalizes structured parser errors from Tauri invoke', async () => {
    const { parsePsb, PsbImportError } = await import('../../src/utils/psbImport')
    const dto = {
      code: 'INPUT_FILE_MISSING',
      section: 'Input',
      offset: 0,
      message: 'Input file does not exist',
    }
    invokeMock.mockRejectedValue(dto)

    await expect(parsePsb('G:/sample/missing.psb')).rejects.toMatchObject({
      name: 'PsbImportError',
      dto,
      message: 'INPUT_FILE_MISSING / Input / offset 0: Input file does not exist',
    })
    await expect(parsePsb('G:/sample/missing.psb')).rejects.toBeInstanceOf(PsbImportError)
  })

  it('exports a PSB layer image through the Tauri command payload', async () => {
    const { exportPsbLayerImage } = await import('../../src/utils/psbImport')
    const result = {
      name: '头图.png',
      mimeType: 'image/png',
      width: 120,
      height: 80,
      byteLength: 512,
      dataUrl: 'data:image/png;base64,aW1hZ2U=',
    }
    invokeMock.mockResolvedValue(result)

    await expect(exportPsbLayerImage(' G:/design/template.psb ', ' header-layer ')).resolves.toBe(result)
    expect(invokeMock).toHaveBeenCalledWith('export_psb_layer_image', {
      input: {
        path: 'G:/design/template.psb',
        layerId: 'header-layer',
        format: 'png',
      },
    })
  })

  it('rejects layer image export before invoke when path or layer id is missing', async () => {
    const { exportPsbLayerImage } = await import('../../src/utils/psbImport')

    await expect(exportPsbLayerImage(' ', 'header')).rejects.toMatchObject({
      name: 'PsbImportError',
      message: '请选择 PSB/PSD 文件后再导出图层图片',
    })
    await expect(exportPsbLayerImage('G:/design/template.psb', ' ')).rejects.toMatchObject({
      name: 'PsbImportError',
      message: '请选择要导出的 PSB 图层',
    })
    expect(invokeMock).not.toHaveBeenCalled()
  })
})
