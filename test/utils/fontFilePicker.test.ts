// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isDesktop: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke,
}))

vi.mock('../../src/utils/psbImport', () => ({
  isTauriDesktopRuntime: mocks.isDesktop,
}))

import { selectDesktopFontFile } from '../../src/utils/fontFilePicker'

beforeEach(() => {
  mocks.invoke.mockReset()
  mocks.isDesktop.mockReset().mockReturnValue(true)
})

describe('desktop font file picker', () => {
  it('returns a File selected and read by the restricted Tauri command', async () => {
    mocks.invoke.mockResolvedValue({
      fileName: 'custom.woff2',
      base64: 'AQID',
    })

    const file = await selectDesktopFontFile()

    expect(mocks.invoke).toHaveBeenCalledWith('select_font_file')
    expect(file).toBeInstanceOf(File)
    expect(file?.name).toBe('custom.woff2')
    expect(Array.from(new Uint8Array(await file!.arrayBuffer()))).toEqual([1, 2, 3])
  })

  it('returns null when the native command reports cancellation', async () => {
    mocks.invoke.mockResolvedValue(null)

    await expect(selectDesktopFontFile()).resolves.toBeNull()
    expect(mocks.invoke).toHaveBeenCalledOnce()
  })

  it('surfaces read failures and rejects use outside desktop runtime', async () => {
    mocks.invoke.mockRejectedValue('字体文件读取失败：permission denied')

    await expect(selectDesktopFontFile()).rejects.toThrow('字体文件读取失败：permission denied')

    mocks.isDesktop.mockReturnValue(false)
    await expect(selectDesktopFontFile()).rejects.toThrow('原生字体文件选择仅支持桌面端')
  })
})
