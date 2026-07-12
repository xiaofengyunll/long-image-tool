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

import { selectDesktopImportFiles } from '../../src/utils/desktopImportPicker'

beforeEach(() => {
  mocks.invoke.mockReset()
  mocks.isDesktop.mockReset().mockReturnValue(true)
})

describe('desktop import file picker', () => {
  it('returns Files selected and read by the restricted Tauri command', async () => {
    mocks.invoke.mockResolvedValue({
      files: [
        {
          fileName: 'a.png',
          mimeType: 'image/png',
          relativePath: 'root/module-a/a.png',
          base64: 'AQID',
        },
      ],
    })

    const files = await selectDesktopImportFiles('assetsFolder')

    expect(mocks.invoke).toHaveBeenCalledWith('select_import_files', {
      input: { slot: 'assetsFolder' },
    })
    expect(files).toHaveLength(1)
    expect(files?.[0]).toBeInstanceOf(File)
    expect(files?.[0].name).toBe('a.png')
    expect(files?.[0].type).toBe('image/png')
    expect(files?.[0].webkitRelativePath).toBe('root/module-a/a.png')
    expect(Array.from(new Uint8Array(await files![0].arrayBuffer()))).toEqual([1, 2, 3])
  })

  it('returns null when the native command reports cancellation', async () => {
    mocks.invoke.mockResolvedValue(null)

    await expect(selectDesktopImportFiles('header')).resolves.toBeNull()
    expect(mocks.invoke).toHaveBeenCalledOnce()
  })

  it('surfaces command failures and rejects use outside desktop runtime', async () => {
    mocks.invoke.mockRejectedValue('导入文件读取失败：permission denied')

    await expect(selectDesktopImportFiles('config')).rejects.toThrow('导入文件读取失败：permission denied')

    mocks.isDesktop.mockReturnValue(false)
    await expect(selectDesktopImportFiles('footer')).rejects.toThrow('原生导入文件选择仅支持桌面端')
  })
})
