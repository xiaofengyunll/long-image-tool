// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assessCanvasExportDimensions,
  assessCanvasExportRisk,
  encodeCanvasToBlob,
  exportCanvasToFile,
  resolveHighQualityExportPixelRatio,
  saveExportBlob,
} from '../../src/utils/canvasExport'
import type { LongImageLayout } from '../../src/types/workspace'

const invokeMock = vi.hoisted(() => vi.fn())

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}))

function canvas(width: number, height: number) {
  return { width, height } as HTMLCanvasElement
}

function exportCanvas(blob: Blob) {
  return {
    toBlob: vi.fn((callback: BlobCallback) => callback(blob)),
  } as unknown as HTMLCanvasElement
}

function exportCanvasWithSpy(blob: Blob | null) {
  const toBlob = vi.fn((callback: BlobCallback) => callback(blob))
  return {
    canvas: { toBlob } as unknown as HTMLCanvasElement,
    toBlob,
  }
}

function layout(width: number, height: number, sourceWidth = width, sourceHeight = height): LongImageLayout {
  return {
    width,
    height,
    backgroundRect: { x: 0, y: 0, width, height },
    bodyRect: { x: 0, y: 0, width, height },
    header: {
      type: 'header',
      image: {
        name: 'header.png',
        type: 'image/png',
        size: 1,
        width: sourceWidth,
        height: sourceHeight,
        objectUrl: 'blob:header',
      },
      rect: { x: 0, y: 0, width, height },
      scale: width / sourceWidth,
    },
    headerTransitionRect: null,
    headerTransitionTarget: null,
    footer: null,
    footerTransitionRect: null,
    modules: [],
    stats: { moduleCount: 0, imageCount: 0, rowCount: 0 },
  }
}

beforeEach(() => {
  invokeMock.mockReset()
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('canvas export safeguards', () => {
  it('blocks empty and browser-limit-sized canvases', () => {
    expect(assessCanvasExportRisk(canvas(0, 100))).toMatchObject({
      level: 'blocked',
      message: '当前 Canvas 还没有可导出的内容',
    })
    expect(assessCanvasExportRisk(canvas(40_000, 100))).toMatchObject({ level: 'blocked' })
    expect(assessCanvasExportRisk(canvas(20_000, 9_000))).toMatchObject({ level: 'blocked' })
  })

  it('warns for large canvases and passes ordinary canvases', () => {
    expect(assessCanvasExportRisk(canvas(10_000, 9_000))).toMatchObject({
      level: 'warning',
      message: '当前长图约 90.0 MP，导出可能需要较长时间',
    })
    expect(assessCanvasExportRisk(canvas(1000, 2000))).toEqual({ level: 'none', message: '' })
  })

  it('assesses risk directly from candidate pixel dimensions', () => {
    expect(assessCanvasExportDimensions({ width: 10_000.1, height: 8_000 })).toMatchObject({
      level: 'warning',
    })
    expect(assessCanvasExportDimensions({ width: Number.NaN, height: 100 })).toMatchObject({
      level: 'blocked',
    })
  })

  it('chooses a high-quality export ratio capped by source data and browser limits', () => {
    expect(resolveHighQualityExportPixelRatio(layout(100, 100, 400, 400))).toBe(4)
    expect(resolveHighQualityExportPixelRatio(layout(20_000, 20_000, 80_000, 80_000))).toBe(1)
    expect(resolveHighQualityExportPixelRatio(layout(0, 100))).toBe(1)
  })

  it('encodes PNG and JPG candidates without triggering save side effects', async () => {
    const pngBlob = new Blob(['png'], { type: 'image/png' })
    const jpgBlob = new Blob(['jpg'], { type: 'image/jpeg' })
    const png = exportCanvasWithSpy(pngBlob)
    const jpg = exportCanvasWithSpy(jpgBlob)
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL')

    await expect(encodeCanvasToBlob(png.canvas, { format: 'png', jpegQuality: 0.1 })).resolves.toBe(pngBlob)
    await expect(encodeCanvasToBlob(jpg.canvas, { format: 'jpg', jpegQuality: 0.73 })).resolves.toBe(jpgBlob)

    expect(png.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png', undefined)
    expect(jpg.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.73)
    expect(invokeMock).not.toHaveBeenCalled()
    expect(createObjectUrlSpy).not.toHaveBeenCalled()
  })

  it('rejects failed candidate encoding and normalizes invalid JPG quality', async () => {
    const failed = exportCanvasWithSpy(null)
    const jpg = exportCanvasWithSpy(new Blob(['jpg'], { type: 'image/jpeg' }))

    await expect(encodeCanvasToBlob(failed.canvas, { format: 'png' })).rejects.toThrow('浏览器无法生成导出图片')
    await encodeCanvasToBlob(jpg.canvas, { format: 'jpg', jpegQuality: 3 })

    expect(jpg.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 1)
  })

  it('uses the Tauri save dialog and write command in desktop runtime', async () => {
    const blob = new Blob(['image'], { type: 'image/png' })
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: {},
      configurable: true,
    })
    invokeMock
      .mockResolvedValueOnce('G:\\exports\\activity')
      .mockResolvedValueOnce({
        path: 'G:\\exports\\activity.png',
        byteLength: blob.size,
      })

    const result = await saveExportBlob(blob, {
      format: 'png',
      fileName: 'activity',
    })

    expect(invokeMock).toHaveBeenNthCalledWith(1, 'select_export_save_path', {
      input: {
        defaultFileName: 'activity.png',
        filterName: 'PNG Image',
        extensions: ['png'],
      },
    })
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'save_export_file', {
      input: {
        path: 'G:\\exports\\activity.png',
        base64: 'aW1hZ2U=',
      },
    })
    expect(result).toEqual({
      fileName: 'activity.png',
      size: blob.size,
      cancelled: false,
      path: 'G:\\exports\\activity.png',
    })
  })

  it('returns a cancelled result when the Tauri save dialog is cancelled', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: {},
      configurable: true,
    })
    invokeMock.mockResolvedValue(null)

    const result = await saveExportBlob(new Blob(['image'], { type: 'image/png' }), {
      format: 'png',
      fileName: 'activity',
    })

    expect(invokeMock).toHaveBeenCalledOnce()
    expect(invokeMock).toHaveBeenCalledWith('select_export_save_path', {
      input: {
        defaultFileName: 'activity.png',
        filterName: 'PNG Image',
        extensions: ['png'],
      },
    })
    expect(result).toMatchObject({
      fileName: 'activity.png',
      cancelled: true,
    })
  })

  it('uses the browser save picker when it is available outside Tauri', async () => {
    const writeMock = vi.fn().mockResolvedValue(undefined)
    const closeMock = vi.fn().mockResolvedValue(undefined)
    const blob = new Blob(['image'], { type: 'image/jpeg' })
    Object.defineProperty(window, 'showSaveFilePicker', {
      value: vi.fn().mockResolvedValue({
        name: 'picked.jpg',
        createWritable: vi.fn().mockResolvedValue({
          write: writeMock,
          close: closeMock,
        }),
      }),
      configurable: true,
    })

    const result = await saveExportBlob(blob, {
      format: 'jpg',
      fileName: 'picked',
    })

    expect((window as unknown as { showSaveFilePicker: ReturnType<typeof vi.fn> }).showSaveFilePicker).toHaveBeenCalledWith({
      suggestedName: 'picked.jpg',
      types: [{ description: 'JPEG Image', accept: { 'image/jpeg': ['.jpg'] } }],
    })
    expect(writeMock).toHaveBeenCalledWith(blob)
    expect(closeMock).toHaveBeenCalled()
    expect(result).toEqual({
      fileName: 'picked.jpg',
      size: blob.size,
      cancelled: false,
    })
  })

  it('keeps the compatibility export entry point and passes JPG quality to encoding', async () => {
    const blob = new Blob(['jpg'], { type: 'image/jpeg' })
    const candidate = exportCanvasWithSpy(blob)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)

    const result = await exportCanvasToFile(candidate.canvas, {
      format: 'jpg',
      fileName: 'activity',
      jpegQuality: 0.81,
    })

    expect(candidate.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.81)
    expect(clickSpy).toHaveBeenCalled()
    expect(result).toMatchObject({
      fileName: 'activity.jpg',
      size: blob.size,
      cancelled: false,
    })
  })
})
