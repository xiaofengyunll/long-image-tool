// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHeaderBottomBlendPixels,
  createEdgeExtensionPixels,
  drawPlacedShape,
  drawBodyTransition,
  drawSolidRect,
  extractTemplateEdgeLayer,
  getHeaderTransitionDrawRect,
} from '../../src/utils/canvasRenderer'
import type { LongImageLayout } from '../../src/types/workspace'

// happy-dom lacks Canvas 2D support — provide a minimal mock so
// createEdgeExtensionPixels can read pixel data back from the edge
// canvases constructed in these tests.
const canvasPixelStore = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>()

function installCanvasMock() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
  ) {
    if (contextId === '2d') {
      return {
        createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (imageData: ImageData, _x: number, _y: number) => {
          canvasPixelStore.set(this, new Uint8ClampedArray(imageData.data))
        },
        getImageData: (_x: number, _y: number, w: number, h: number) => {
          const stored = canvasPixelStore.get(this)
          const fallback = w === 1 && h === 1
            ? new Uint8ClampedArray([18, 52, 86, 255])
            : new Uint8ClampedArray(w * h * 4)
          return {
            x: _x,
            y: _y,
            width: w,
            height: h,
            data: stored ? new Uint8ClampedArray(stored) : fallback,
          }
        },
        setTransform: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        fillStyle: '',
      } as unknown as CanvasRenderingContext2D
    }
    return null
  })
}

function createAtmosphereCanvas(
  width: number,
  height: number,
  getColor: (x: number, y: number) => { red: number; green: number; blue: number; alpha: number },
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const imageData = ctx.createImageData(width, height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = getColor(x, y)
      const i = (y * width + x) * 4
      imageData.data[i] = color.red
      imageData.data[i + 1] = color.green
      imageData.data[i + 2] = color.blue
      imageData.data[i + 3] = color.alpha
    }
  }
  ctx.putImageData(imageData, 0, 0)
  return canvas
}

/** Create an atmosphere canvas where every row has the same per-column colours (mimics the old 1D row behaviour). */
function createUniformAtmosphereCanvas(
  rowColors: Array<{ red: number; green: number; blue: number; alpha: number }>,
  height: number,
): HTMLCanvasElement {
  return createAtmosphereCanvas(rowColors.length, height, (x) => rowColors[x]!)
}

function mockContext() {
  const colorStops: Array<[number, string]> = []
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    createLinearGradient: vi.fn(() => ({
      addColorStop: vi.fn((offset: number, color: string) => colorStops.push([offset, color])),
    })),
    fillStyle: '',
  } as unknown as CanvasRenderingContext2D

  return { context, colorStops }
}

beforeEach(() => {
  installCanvasMock()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('body transitions', () => {
  it('renders rounded parallelograms through the shared geometry path', () => {
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      lineJoin: 'miter',
      lineCap: 'butt',
    } as unknown as CanvasRenderingContext2D

    drawPlacedShape(context, {
      id: 'shape-1',
      kind: 'parallelogram',
      x: 10,
      y: 20,
      width: 100,
      height: 40,
      rotation: 15,
      opacity: 0.8,
      fillColor: '#ffffff',
      strokeColor: '#111111',
      strokeWidth: 2,
      cornerStyle: 'rounded',
      cornerSize: 8,
      parallelogramOffset: -20,
    })

    expect(context.quadraticCurveTo).toHaveBeenCalledTimes(4)
    expect(context.fill).toHaveBeenCalledTimes(1)
    expect(context.stroke).toHaveBeenCalledTimes(1)
  })

  it('fills the complete footer area behind footer padding', () => {
    const { context } = mockContext()

    drawSolidRect(context, { x: 0, y: 100, width: 200, height: 80 }, '#123456')

    expect(context.fillRect).toHaveBeenCalledWith(0, 100, 200, 80)
    expect(context.fillStyle).toBe('#123456')
  })

  it('resolves header transition drawing only when layout selected a target', () => {
    const rect = { x: 0, y: 41, width: 244, height: 20 }

    expect(getHeaderTransitionDrawRect({
      headerTransitionRect: rect,
      headerTransitionTarget: 'headerModuleSpacer',
    } as LongImageLayout)).toBe(rect)
    expect(getHeaderTransitionDrawRect({
      headerTransitionRect: rect,
      headerTransitionTarget: 'module',
    } as LongImageLayout)).toBe(rect)
    expect(getHeaderTransitionDrawRect({
      headerTransitionRect: rect,
      headerTransitionTarget: null,
    } as LongImageLayout)).toBeNull()
  })
  it('preserves bottom texture while gradually converging to the background color', () => {
    const source = new Uint8ClampedArray([
      100, 150, 200, 255,
      20, 50, 80, 255,
      100, 150, 200, 255,
      20, 50, 80, 255,
      100, 150, 200, 255,
      20, 50, 80, 255,
      100, 150, 200, 255,
      20, 50, 80, 255,
      100, 150, 200, 255,
      20, 50, 80, 255,
    ])
    const background = { red: 0, green: 50, blue: 100, alpha: 255 }
    const pixels = createHeaderBottomBlendPixels(source, background, 2, 5)
    const lastRow = Array.from(pixels.slice(32, 40))

    expect(Array.from(pixels.slice(0, 8))).toEqual(Array.from(source.slice(0, 8)))
    expect(lastRow).toEqual([0, 50, 100, 255, 0, 50, 100, 255])
  })

  it('adapts bottom blending strength to the distance from the background', () => {
    const background = { red: 10, green: 30, blue: 20, alpha: 255 }
    const near = new Uint8ClampedArray(Array.from({ length: 5 }, () => [12, 32, 22, 255]).flat())
    const far = new Uint8ClampedArray(Array.from({ length: 5 }, () => [240, 220, 200, 255]).flat())

    const nearPixels = createHeaderBottomBlendPixels(near, background, 1, 5)
    const farPixels = createHeaderBottomBlendPixels(far, background, 1, 5)
    const sampleIndex = 2 * 4
    const nearResidualRatio = (nearPixels[sampleIndex]! - background.red) / (12 - background.red)
    const farResidualRatio = (farPixels[sampleIndex]! - background.red) / (240 - background.red)

    expect(farResidualRatio).toBeLessThan(nearResidualRatio)
  })

  it('draws header and footer body gradients in opposite directions', () => {
    const header = mockContext()
    const footer = mockContext()

    drawBodyTransition(header.context, { x: 0, y: 80, width: 100, height: 40 }, 'header', 'rgb(10, 20, 30)', '#f5f7fb')
    drawBodyTransition(footer.context, { x: 5, y: 120, width: 90, height: 30 }, 'footer', 'rgb(40, 50, 60)', '#f5f7fb')

    expect(header.context.fillRect).toHaveBeenCalledWith(0, 79, 100, 41)
    expect(header.colorStops).toEqual([[0, 'rgb(10, 20, 30)'], [1, '#f5f7fb']])
    expect(footer.context.fillRect).toHaveBeenCalledWith(5, 120, 90, 31)
    expect(footer.colorStops).toEqual([[0, '#f5f7fb'], [1, 'rgb(40, 50, 60)']])
  })

  it('ignores invalid transition rectangles without touching template images', () => {
    const { context } = mockContext()
    drawBodyTransition(context, { x: 0, y: 0, width: Number.NaN, height: 20 }, 'header', '#111111', '#ffffff')
    drawBodyTransition(context, { x: 0, y: 0, width: 100, height: 0 }, 'footer', '#111111', '#ffffff')

    expect(context.fillRect).not.toHaveBeenCalled()
    expect('drawImage' in context).toBe(false)
  })

  function zeroOffsets(width: number) {
    return new Float64Array(width)
  }

  it('diffuses horizontal texture before blending it into the background', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [
        { red: 20, green: 60, blue: 30, alpha: 255 },
        { red: 100, green: 140, blue: 30, alpha: 255 },
      ],
      5,
    )
    const background = { red: 10, green: 30, blue: 20, alpha: 255 }
    const pixels = createEdgeExtensionPixels(
      atmosphereCanvas,
      background,
      2,
      5,
      'header',
      zeroOffsets(2),
    )
    const channel = (x: number, y: number, offset: number) => pixels[(y * 2 + x) * 4 + offset]!

    // Row 0 (t=0, bgA=0): pure atmosphere colors
    expect(channel(0, 0, 0)).toBe(20)
    expect(channel(0, 0, 1)).toBe(60)
    expect(channel(1, 0, 0)).toBe(100)
    expect(channel(1, 0, 1)).toBe(140)

    // Row 4 (t=1, bgA=1): pure background, both columns equal
    expect(channel(0, 4, 0)).toBe(10)
    expect(channel(0, 4, 1)).toBe(30)
    expect(channel(1, 4, 0)).toBe(10)
    expect(channel(1, 4, 1)).toBe(30)

    // The midpoint keeps the original hue range, but neighboring columns
    // have moved closer together because horizontal diffusion happens first.
    expect(channel(0, 2, 0)).toBeGreaterThan(10)
    expect(channel(1, 2, 0)).toBeGreaterThan(10)
    expect(Math.abs(channel(1, 2, 0) - channel(0, 2, 0))).toBeLessThan(80)
    expect(Math.abs(channel(1, 2, 1) - channel(0, 2, 1))).toBeLessThan(80)
  })

  it('reaches pure atmosphere at the near end and pure background at the far end', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [{ red: 200, green: 0, blue: 0, alpha: 255 }],
      5,
    )
    const background = { red: 100, green: 100, blue: 100, alpha: 255 }
    const pixels = createEdgeExtensionPixels(
      atmosphereCanvas,
      background,
      1,
      5,
      'header',
      zeroOffsets(1),
    )
    const pixel = (y: number) => Array.from(pixels.slice(y * 4, y * 4 + 4))

    // First row: atmosphere color (t=0, no blend)
    expect(pixel(0)).toEqual([200, 0, 0, 255])
    // Last row: pure background (t=1, full blend)
    expect(pixel(4)).toEqual([100, 100, 100, 255])
  })

  it('fades progressively and reaches near-background before the final row', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [
        { red: 200, green: 0, blue: 0, alpha: 255 },
        { red: 0, green: 0, blue: 200, alpha: 255 },
      ],
      11,
    )
    const background = { red: 0, green: 0, blue: 0, alpha: 255 }
    const pixels = createEdgeExtensionPixels(
      atmosphereCanvas,
      background,
      2,
      11,
      'header',
      zeroOffsets(2),
    )
    const pixel = (x: number, y: number) => Array.from(pixels.slice((y * 2 + x) * 4, (y * 2 + x) * 4 + 4))

    // Row 0: atmosphere colors
    expect(pixel(0, 0)).toEqual([200, 0, 0, 255])
    expect(pixel(1, 0)).toEqual([0, 0, 200, 255])
    // Row 5: roughly halfway (t≈0.5, bgA≈0.5)
    const mid = pixel(0, 5)
    expect(mid[0]).toBeGreaterThan(0)
    expect(mid[0]).toBeLessThan(100)
    // Row 10 (last): pure background
    expect(pixel(0, 10)).toEqual([0, 0, 0, 255])
    expect(pixel(1, 10)).toEqual([0, 0, 0, 255])
    // All pixels fully opaque
    for (let y = 0; y < 11; y++) {
      expect(pixel(0, y)[3]).toBe(255)
    }
  })

  it('runs the edge extension in reverse for footer transitions', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [
        { red: 90, green: 60, blue: 30, alpha: 255 },
        { red: 90, green: 60, blue: 30, alpha: 255 },
      ],
      3,
    )
    const background = { red: 0, green: 0, blue: 0, alpha: 255 }
    const pixels = createEdgeExtensionPixels(
      atmosphereCanvas,
      background,
      2,
      3,
      'footer',
      zeroOffsets(2),
    )

    // Footer: top (y=0) is background, bottom (y=2) is atmosphere
    expect(Array.from(pixels.slice(0, 4))).toEqual([0, 0, 0, 255])
    expect(Array.from(pixels.slice(-4))).toEqual([90, 60, 30, 255])
  })

  it('perturbs transition boundary per column so the fade does not start on a uniform horizontal line', () => {
    const width = 200
    const height = 40
    const background = { red: 255, green: 255, blue: 255, alpha: 255 }
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      Array.from({ length: width }, () => ({ red: 60, green: 80, blue: 40, alpha: 255 })),
      height,
    )

    // Use auto-generated offsets (omit columnOffsets parameter)
    const pixels = createEdgeExtensionPixels(
      atmosphereCanvas,
      background,
      width,
      height,
      'header',
    )
    const channel = (x: number, y: number, offset: number) => pixels[(y * width + x) * 4 + offset]!

    // Bottom of every column must be background-dominant (near white)
    const bottomRow = height - 1
    for (let x = 0; x < width; x += 10) {
      expect(channel(x, bottomRow, 0)).toBeGreaterThan(200)
      expect(channel(x, bottomRow, 1)).toBeGreaterThan(200)
      expect(channel(x, bottomRow, 2)).toBeGreaterThan(200)
    }

    // Different columns should have different green-channel values at the same
    // row because the offset shifts each column's effective t.
    const midRow = Math.floor(height * 0.3)
    const midGreens = new Set<number>()
    for (let x = 0; x < width; x += 5) {
      midGreens.add(channel(x, midRow, 1))
    }
    expect(midGreens.size).toBeGreaterThan(1)

    // Columns near each other should have similar values (smooth curve, not noise)
    const row = Math.floor(height * 0.5)
    const g0 = channel(0, row, 1)
    const g1 = channel(1, row, 1)
    const g10 = channel(10, row, 1)
    expect(Math.abs(g1 - g0)).toBeLessThanOrEqual(3)
    expect(Math.abs(g10 - g0)).toBeLessThanOrEqual(15)
  })

  it('uses changing two-dimensional neighborhoods instead of stretching pixel columns', () => {
    const width = 24
    const height = 48
    const texture = createAtmosphereCanvas(width, 32, (x, y) => {
      const bright = (x + y * 3) % 8 < 4
      return bright
        ? { red: 180, green: 70, blue: 30, alpha: 255 }
        : { red: 20, green: 40, blue: 110, alpha: 255 }
    })
    const pixels = createEdgeExtensionPixels(
      texture,
      { red: 10, green: 20, blue: 30, alpha: 255 },
      width,
      height,
      'header',
      zeroOffsets(width),
    )
    const row = (y: number) => Array.from(pixels.slice(y * width * 4, (y + 1) * width * 4))
    const redRange = (y: number) => {
      const reds = Array.from({ length: width }, (_, x) => pixels[(y * width + x) * 4]!)
      return Math.max(...reds) - Math.min(...reds)
    }

    expect(row(8)).not.toEqual(row(9))
    expect(row(16)).not.toEqual(row(17))
    expect(redRange(20)).toBeLessThan(redRange(0))
  })

  it('keeps the perturbed header boundary fully opaque', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [
        { red: 50, green: 100, blue: 150, alpha: 255 },
        { red: 200, green: 50, blue: 50, alpha: 255 },
      ],
      6,
    )
    const background = { red: 255, green: 255, blue: 255, alpha: 255 }
    const intrusionHeight = 2
    const pixels = createEdgeExtensionPixels(
      atmosphereCanvas,
      background,
      2,
      6,
      'header',
      zeroOffsets(2),
      intrusionHeight,
    )
    const pixel = (x: number, y: number) => Array.from(pixels.slice((y * 2 + x) * 4, (y * 2 + x) * 4 + 4))

    // totalHeight = 6 + 2 = 8
    // The intrusion zone redraws edge pixels without a transparent overlay.
    expect(pixel(0, 0)[3]).toBe(255)
    expect(pixel(1, 0)[3]).toBe(255)
    expect(pixel(0, 1)[3]).toBe(255)
    expect(pixel(1, 1)[3]).toBe(255)
    expect(pixel(0, 1)[0]).toBe(50)
    expect(pixel(1, 1)[0]).toBe(200)
    // Normal zone (y=2..7): alpha=255, blends to background
    expect(pixel(0, 2)[0]).toBe(50)  // atmosphere at normal zone start
    expect(pixel(0, 7)[0]).toBe(255) // pure background at end
    expect(pixel(0, 7)[3]).toBe(255)
  })

  it('keeps the footer intrusion zone fully opaque', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [{ red: 50, green: 100, blue: 150, alpha: 255 }],
      4,
    )
    const background = { red: 255, green: 255, blue: 255, alpha: 255 }
    const intrusionHeight = 2
    const pixels = createEdgeExtensionPixels(
      atmosphereCanvas,
      background,
      1,
      4,
      'footer',
      zeroOffsets(1),
      intrusionHeight,
    )
    const pixel = (y: number) => Array.from(pixels.slice(y * 4, y * 4 + 4))

    // totalHeight = 4 + 2 = 6
    // Normal zone (y=0..3): footer, background at top, atmosphere at bottom
    expect(pixel(0)).toEqual([255, 255, 255, 255])  // pure background at top
    expect(pixel(3)).toEqual([50, 100, 150, 255])   // atmosphere at normal zone end
    // Intrusion pixels remain opaque, avoiding a transparent transition band.
    expect(pixel(4)[3]).toBe(255)
    expect(pixel(5)[3]).toBe(255)
    expect(pixel(5)[0]).toBe(50)
  })

  it('extracts only the bottom 32 pixels as a two-dimensional texture block', () => {
    const edgeContext = {
      drawImage: vi.fn(),
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
    }
    const edgeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => edgeContext),
    } as unknown as HTMLCanvasElement
    vi.spyOn(document, 'createElement').mockReturnValue(edgeCanvas)
    const image = { width: 200, height: 100 } as unknown as CanvasImageSource

    expect(extractTemplateEdgeLayer(image, 'header', 100)).toBe(edgeCanvas)
    expect(edgeContext.drawImage).toHaveBeenCalledWith(image, 0, 68, 200, 32, 0, 0, 100, 32)
  })

})
