// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import type { LongImageLayout } from '../../src/types/workspace'
import { createDefaultSettings } from '../../src/utils/settings'
import {
  estimateIncreasedPixelRatio,
  estimateReducedPixelRatio,
  isWithinTargetTolerance,
  optimizeCanvasExport,
  resolveExportPixelRatio,
} from '../../src/utils/exportOptimizer'

function blobWithSize(size: number) {
  return new Blob([new Uint8Array(size)])
}

function candidateCanvas(width = 1000, height = 2000) {
  return { width, height } as HTMLCanvasElement
}

function layout(width = 1000, height = 2000): LongImageLayout {
  return {
    width,
    height,
    backgroundRect: { x: 0, y: 0, width, height },
    bodyRect: { x: 0, y: 0, width, height },
    header: null,
    headerTransitionRect: null,
    headerTransitionTarget: null,
    footer: null,
    footerTransitionRect: null,
    modules: [],
    stats: { moduleCount: 0, imageCount: 0, rowCount: 0 },
  }
}

describe('export target size optimizer', () => {
  it('recognizes target tolerance and estimates a safe reduced ratio', () => {
    expect(isWithinTargetTolerance(800, 1000)).toBe(true)
    expect(isWithinTargetTolerance(1100, 1000)).toBe(true)
    expect(isWithinTargetTolerance(799, 1000)).toBe(false)
    expect(estimateReducedPixelRatio(2, 1000, 4000)).toBe(0.95)
    expect(estimateReducedPixelRatio(1, 1000, 10_000, 0.5)).toBe(0.5)
    expect(estimateIncreasedPixelRatio(1, 20_000, 5_000, 4)).toBe(2.12)
  })

  it('resolves export width as pixel ratio when enabled', () => {
    const settings = createDefaultSettings()
    const simpleLayout = layout(734, 5262)

    // Default: not enabled, uses auto mode (resolves to 1 for simple layout)
    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(1)

    // Enable fixed width
    settings.exportWidthEnabled = true
    settings.exportWidth = 1200
    // 1200 / 734 ≈ 1.63
    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(1.63)

    // Fixed width smaller than layout
    settings.exportWidth = 367
    // 367 / 734 = 0.5
    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(0.5)

    // Fixed width overrides scale mode
    settings.exportScaleMode = 'original'
    settings.exportWidth = 1200
    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(1.63)
  })

  it('resolves automatic, original, compressed, and custom export ratios', () => {
    const settings = createDefaultSettings()
    const simpleLayout = layout(100, 100)

    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(1)
    settings.exportScaleMode = 'original'
    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(1)
    settings.exportScaleMode = 'compressed'
    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(0.75)
    settings.exportScaleMode = 'custom'
    settings.exportPixelRatio = 2
    expect(resolveExportPixelRatio(simpleLayout, settings)).toBe(1)
  })

  it('exports once when target mode is disabled and releases the candidate canvas', async () => {
    const canvas = candidateCanvas()
    const renderCandidate = vi.fn().mockResolvedValue(canvas)
    const encodeCandidate = vi.fn().mockResolvedValue(blobWithSize(1500))
    const releaseCandidate = vi.fn()

    const result = await optimizeCanvasExport({
      format: 'jpg',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 1,
      jpegQuality: 0.9,
      targetFileSizeEnabled: false,
      targetFileSizeBytes: 1000,
      renderCandidate,
      encodeCandidate,
      releaseCandidate,
    })

    expect(result).toMatchObject({
      actualBytes: 1500,
      jpegQuality: 0.9,
      attempts: 1,
      stopReason: 'target-disabled',
    })
    expect(renderCandidate).toHaveBeenCalledTimes(1)
    expect(releaseCandidate).toHaveBeenCalledWith(canvas)
  })

  it('keeps target-size optimization on the fixed export width canvas', async () => {
    const renderCandidate = vi.fn(async (pixelRatio: number) => candidateCanvas(1000 * pixelRatio, 2000 * pixelRatio))
    const encodeCandidate = vi.fn().mockResolvedValue(blobWithSize(4000))

    const result = await optimizeCanvasExport({
      format: 'jpg',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 2,
      minPixelRatio: 2,
      maxPixelRatio: 2,
      jpegQuality: 0.9,
      targetFileSizeEnabled: true,
      targetFileSizeBytes: 1000,
      renderCandidate,
      encodeCandidate,
      releaseCandidate: vi.fn(),
    })

    expect(renderCandidate).toHaveBeenCalledWith(2, undefined)
    expect(encodeCandidate.mock.calls[0][0]).toMatchObject({ width: 2000, height: 4000 })
    expect(result).toMatchObject({ width: 2000, height: 4000 })
  })

  it('stops immediately when the initial candidate is within tolerance', async () => {
    const renderCandidate = vi.fn().mockResolvedValue(candidateCanvas())
    const within = await optimizeCanvasExport({
      format: 'png',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 1,
      jpegQuality: 0.9,
      targetFileSizeEnabled: true,
      targetFileSizeBytes: 1000,
      renderCandidate,
      encodeCandidate: vi.fn().mockResolvedValue(blobWithSize(1050)),
    })

    expect(within).toMatchObject({ withinTolerance: true, stopReason: 'within-tolerance', attempts: 1 })
  })

  it('increases pixel ratio when the candidate is far below the target size', async () => {
    const ratios: number[] = []
    const result = await optimizeCanvasExport({
      format: 'png',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 1,
      jpegQuality: 0.9,
      targetFileSizeEnabled: true,
      targetFileSizeBytes: 20_000,
      maxPixelRatio: 4,
      renderCandidate: async (ratio) => {
        ratios.push(ratio)
        return candidateCanvas(Math.ceil(1000 * ratio), Math.ceil(2000 * ratio))
      },
      encodeCandidate: async () => blobWithSize(ratios.length === 1 ? 5_000 : 18_000),
    })

    expect(ratios).toEqual([1, 1.89])
    expect(result).toMatchObject({ withinTolerance: true, actualBytes: 18_000, pixelRatio: 1.89, attempts: 2 })
  })

  it('reduces JPG quality before lowering pixel ratio', async () => {
    const calls: Array<{ ratio: number; quality?: number }> = []
    const result = await optimizeCanvasExport({
      format: 'jpg',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 2,
      jpegQuality: 0.9,
      targetFileSizeEnabled: true,
      targetFileSizeBytes: 1000,
      renderCandidate: async (ratio) => {
        calls.push({ ratio })
        return candidateCanvas(Math.ceil(1000 * ratio), Math.ceil(2000 * ratio))
      },
      encodeCandidate: async (_canvas, options) => {
        calls[calls.length - 1].quality = options.jpegQuality
        if (calls.length === 1) return blobWithSize(3000)
        if (calls.length === 2) return blobWithSize(1600)
        return blobWithSize(1000)
      },
    })

    expect(calls[0]).toEqual({ ratio: 2, quality: 1 })
    expect(calls[1]).toEqual({ ratio: 2, quality: 0.6 })
    expect(calls[2].ratio).toBeLessThan(2)
    expect(calls[2].quality).toBe(0.6)
    expect(result).toMatchObject({ withinTolerance: true, attempts: 3, jpegQuality: 0.6 })
  })

  it('reduces PNG pixel ratio without passing quality', async () => {
    const ratios: number[] = []
    const qualities: Array<number | undefined> = []
    const result = await optimizeCanvasExport({
      format: 'png',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 2,
      jpegQuality: 0.9,
      targetFileSizeEnabled: true,
      targetFileSizeBytes: 1000,
      renderCandidate: async (ratio) => {
        ratios.push(ratio)
        return candidateCanvas()
      },
      encodeCandidate: async (_canvas, options) => {
        qualities.push(options.jpegQuality)
        return blobWithSize(ratios.length === 1 ? 4000 : 1000)
      },
    })

    expect(ratios).toEqual([2, 0.95])
    expect(qualities).toEqual([undefined, undefined])
    expect(result).toMatchObject({ withinTolerance: true, pixelRatio: 0.95, jpegQuality: null })
  })

  it('stops at minimum ratio or maximum attempts and returns the best candidate', async () => {
    const minimum = await optimizeCanvasExport({
      format: 'png',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 0.5,
      jpegQuality: 0.9,
      targetFileSizeEnabled: true,
      targetFileSizeBytes: 1000,
      renderCandidate: async () => candidateCanvas(),
      encodeCandidate: async () => blobWithSize(5000),
    })
    const maximum = await optimizeCanvasExport({
      format: 'jpg',
      layoutWidth: 1000,
      layoutHeight: 2000,
      initialPixelRatio: 2,
      jpegQuality: 1,
      targetFileSizeEnabled: true,
      targetFileSizeBytes: 1000,
      maxAttempts: 2,
      renderCandidate: async () => candidateCanvas(),
      encodeCandidate: async (_canvas, options) => blobWithSize(options.jpegQuality === 1 ? 5000 : 2000),
    })

    expect(minimum).toMatchObject({ stopReason: 'minimum-pixel-ratio', attempts: 1 })
    expect(maximum).toMatchObject({ stopReason: 'max-attempts', attempts: 2, actualBytes: 2000 })
  })

  it('supports cancellation, dimension blocking, progress, and resource release on encoding failure', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      optimizeCanvasExport({
        format: 'png',
        layoutWidth: 100,
        layoutHeight: 100,
        initialPixelRatio: 1,
        jpegQuality: 0.9,
        targetFileSizeEnabled: true,
        targetFileSizeBytes: 1000,
        signal: controller.signal,
        renderCandidate: async () => candidateCanvas(),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    await expect(
      optimizeCanvasExport({
        format: 'png',
        layoutWidth: 40_000,
        layoutHeight: 100,
        initialPixelRatio: 1,
        jpegQuality: 0.9,
        targetFileSizeEnabled: false,
        targetFileSizeBytes: 0,
        renderCandidate: async () => candidateCanvas(),
      }),
    ).rejects.toThrow('可能超过浏览器导出能力')

    const releaseCandidate = vi.fn()
    const onProgress = vi.fn()
    await expect(
      optimizeCanvasExport({
        format: 'png',
        layoutWidth: 100,
        layoutHeight: 100,
        initialPixelRatio: 1,
        jpegQuality: 0.9,
        targetFileSizeEnabled: false,
        targetFileSizeBytes: 0,
        onProgress,
        renderCandidate: async () => candidateCanvas(),
        encodeCandidate: async () => {
          throw new Error('encode failed')
        },
        releaseCandidate,
      }),
    ).rejects.toThrow('encode failed')

    expect(onProgress).toHaveBeenCalledOnce()
    expect(releaseCandidate).toHaveBeenCalledOnce()
  })
})
