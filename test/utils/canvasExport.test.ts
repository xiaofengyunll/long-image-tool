import { describe, expect, it } from 'vitest'
import { assessCanvasExportRisk, resolveHighQualityExportPixelRatio } from '../../src/utils/canvasExport'
import type { LongImageLayout } from '../../src/types/workspace'

function canvas(width: number, height: number) {
  return { width, height } as HTMLCanvasElement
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
})
