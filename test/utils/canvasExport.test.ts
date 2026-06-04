// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assessCanvasExportRisk, exportCanvasToFile, resolveHighQualityExportPixelRatio } from '../../src/utils/canvasExport'
import type { LongImageLayout } from '../../src/types/workspace'

const saveMock = vi.hoisted(() => vi.fn())
const invokeMock = vi.hoisted(() => vi.fn())

vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: saveMock,
}))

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
    footer: null,
    modules: [],
    stats: { moduleCount: 0, imageCount: 0, rowCount: 0 },
  }
}

beforeEach(() => {
  saveMock.mockReset()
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

  it('chooses a high-quality export ratio capped by source data and browser limits', () => {
    expect(resolveHighQualityExportPixelRatio(layout(100, 100, 400, 400))).toBe(4)
    expect(resolveHighQualityExportPixelRatio(layout(20_000, 20_000, 80_000, 80_000))).toBe(1)
    expect(resolveHighQualityExportPixelRatio(layout(0, 100))).toBe(1)
  })

  it('uses the Tauri save dialog and write command in desktop runtime', async () => {
    const blob = new Blob(['image'], { type: 'image/png' })
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: {},
      configurable: true,
    })
    saveMock.mockResolvedValue('G:\\exports\\activity')
    invokeMock.mockResolvedValue({
      path: 'G:\\exports\\activity.png',
      byteLength: blob.size,
    })

    const result = await exportCanvasToFile(exportCanvas(blob), {
      format: 'png',
      fileName: 'activity',
    })

    expect(saveMock).toHaveBeenCalledWith({
      defaultPath: 'activity.png',
      filters: [{ name: 'PNG Image', extensions: ['png'] }],
    })
    expect(invokeMock).toHaveBeenCalledWith('save_export_file', {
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
    saveMock.mockResolvedValue(null)

    const result = await exportCanvasToFile(exportCanvas(new Blob(['image'], { type: 'image/png' })), {
      format: 'png',
      fileName: 'activity',
    })

    expect(invokeMock).not.toHaveBeenCalled()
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

    const result = await exportCanvasToFile(exportCanvas(blob), {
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
})
