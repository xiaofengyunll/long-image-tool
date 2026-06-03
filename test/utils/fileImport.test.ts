import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  filesToNormalizedAssets,
  getSupportedArchiveFormatLabel,
  getUnsupportedArchiveMessage,
  isArchiveLikeFile,
  isSupportedArchiveFile,
  isSupportedImageFile,
  parseAssets,
  zipToNormalizedAssets,
} from '../../src/utils/fileImport'

function file(name: string, type = 'application/octet-stream') {
  return new File(['x'], name, { type })
}

describe('file import pure behavior', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async (source: Blob) => ({
        width: source.type === 'image/jpeg' ? 200 : 100,
        height: 80,
        close: vi.fn(),
      })),
    )
    vi.spyOn(URL, 'createObjectURL').mockImplementation((source) => `blob:${(source as File).name}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('keeps the public archive entry ZIP-only by default', () => {
    expect(getSupportedArchiveFormatLabel()).toBe('ZIP')
    expect(isSupportedArchiveFile(file('assets.zip', 'application/zip'))).toBe(true)
    expect(isSupportedArchiveFile(file('assets.rar'))).toBe(false)
    expect(isArchiveLikeFile(file('assets.rar'))).toBe(true)
    expect(getUnsupportedArchiveMessage(file('assets.rar'))).toContain('当前仅开放 ZIP 格式')
    expect(getUnsupportedArchiveMessage(file('assets.gz'))).toContain('当前不支持单文件 GZIP')
  })

  it('normalizes direct file selections with browser relative paths', () => {
    const selectedFile = file('a.png', 'image/png')
    Object.defineProperty(selectedFile, 'webkitRelativePath', {
      value: 'root/module-a/a.png',
    })

    expect(filesToNormalizedAssets([selectedFile])).toEqual([
      {
        file: selectedFile,
        relativePath: 'root/module-a/a.png',
        rootDepth: 1,
      },
    ])
    expect(isSupportedImageFile(file('photo.JPG'))).toBe(true)
    expect(isSupportedImageFile(file('notes.txt'))).toBe(false)
  })

  it('infers common ZIP roots and preserves empty module directory names', async () => {
    const zip = new JSZip()
    zip.folder('root')
    zip.folder('root/module-a')
    zip.folder('root/empty-module')
    zip.file('root/module-a/2.jpg', 'image-2')
    zip.file('root/module-a/1.png', 'image-1')
    zip.file('root/readme.txt', 'not an image')
    zip.file('root/.hidden/ignored.png', 'hidden')
    zip.file('__MACOSX/junk.png', 'system')
    const blob = await zip.generateAsync({ type: 'blob' })

    const result = await zipToNormalizedAssets(new File([blob], 'assets.zip', { type: 'application/zip' }))

    expect(result.knownModuleNames).toEqual(expect.arrayContaining(['module-a', 'empty-module']))
    expect(result.assets.map((asset) => asset.relativePath).sort()).toEqual([
      'root/module-a/1.png',
      'root/module-a/2.jpg',
      'root/readme.txt',
    ])
    expect(result.assets.every((asset) => asset.rootDepth === 1)).toBe(true)
  })

  it('filters hidden files, non-images, and nested archives while sorting modules and files', async () => {
    const result = await parseAssets(
      [
        { file: file('b.jpg', 'image/jpeg'), relativePath: 'module-b/b.jpg', rootDepth: 0 },
        { file: file('a.png', 'image/png'), relativePath: 'module-a/a.png', rootDepth: 0 },
        { file: file('notes.txt'), relativePath: 'module-a/notes.txt', rootDepth: 0 },
        { file: file('nested.zip', 'application/zip'), relativePath: 'module-a/nested.zip', rootDepth: 0 },
        { file: file('hidden.png', 'image/png'), relativePath: 'module-a/.hidden/hidden.png', rootDepth: 0 },
      ],
      ['empty-module'],
    )

    expect(result.modules.map((moduleItem) => moduleItem.sourceName)).toEqual(['module-a', 'module-b'])
    expect(result.modules[0].images[0]).toMatchObject({
      name: 'a.png',
      width: 100,
      height: 80,
      objectUrl: 'blob:a.png',
    })
    expect(result.modules[1].images[0]).toMatchObject({
      name: 'b.jpg',
      width: 200,
      height: 80,
      objectUrl: 'blob:b.jpg',
    })
    expect(result.totalFiles).toBe(5)
    expect(result.imageFiles).toBe(2)
    expect(result.ignoredFiles).toBe(3)
    expect(result.unsupportedArchives).toBe(1)
    expect(result.emptyModules).toBe(1)
    expect(result.estimatedPixels).toBe(24_000)
  })
})
