// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createCrossFadeTransitionPixels,
  drawBodyTransition,
  drawSolidRect,
  extractTemplateEdgeColor,
} from '../../src/utils/canvasRenderer'

// happy-dom lacks Canvas 2D support — provide a minimal mock so
// createCrossFadeTransitionPixels can read pixel data back from the
// atmosphere canvases constructed in these tests.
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
          return {
            x: _x,
            y: _y,
            width: w,
            height: h,
            data: stored ? new Uint8ClampedArray(stored) : new Uint8ClampedArray(w * h * 4),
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
  it('fills the complete footer area behind footer padding', () => {
    const { context } = mockContext()

    drawSolidRect(context, { x: 0, y: 100, width: 200, height: 80 }, '#123456')

    expect(context.fillRect).toHaveBeenCalledWith(0, 100, 200, 80)
    expect(context.fillStyle).toBe('#123456')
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

  it('blends varied atmosphere colors to background via smoothstep', () => {
    // Two columns with distinct colors — horizontal color distribution preserved
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [
        { red: 20, green: 60, blue: 30, alpha: 255 },
        { red: 100, green: 140, blue: 30, alpha: 255 },
      ],
      5,
    )
    const background = { red: 10, green: 30, blue: 20, alpha: 255 }
    const pixels = createCrossFadeTransitionPixels(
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

    // Row 2 (t=0.5, bgA=smoothStep(0.5)=0.5): midpoint blend
    // x=0: red=mix(20,10,0.5)=15, green=mix(60,30,0.5)=45
    expect(channel(0, 2, 0)).toBe(15)
    expect(channel(0, 2, 1)).toBe(45)
    // x=1: red=mix(100,10,0.5)=55, green=mix(140,30,0.5)=85
    expect(channel(1, 2, 0)).toBe(55)
    expect(channel(1, 2, 1)).toBe(85)
  })

  it('reaches pure atmosphere at the near end and pure background at the far end', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [{ red: 200, green: 0, blue: 0, alpha: 255 }],
      5,
    )
    const background = { red: 100, green: 100, blue: 100, alpha: 255 }
    const pixels = createCrossFadeTransitionPixels(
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
    const pixels = createCrossFadeTransitionPixels(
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
    expect(mid[0]).toBeGreaterThan(50)
    expect(mid[0]).toBeLessThan(150)
    // Row 10 (last): pure background
    expect(pixel(0, 10)).toEqual([0, 0, 0, 255])
    expect(pixel(1, 10)).toEqual([0, 0, 0, 255])
    // All pixels fully opaque
    for (let y = 0; y < 11; y++) {
      expect(pixel(0, y)[3]).toBe(255)
    }
  })

  it('runs the cross-fade in reverse for footer transitions', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [
        { red: 90, green: 60, blue: 30, alpha: 255 },
        { red: 90, green: 60, blue: 30, alpha: 255 },
      ],
      3,
    )
    const background = { red: 0, green: 0, blue: 0, alpha: 255 }
    const pixels = createCrossFadeTransitionPixels(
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
    const pixels = createCrossFadeTransitionPixels(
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

  it('handles intrusion zone with alpha blending for header', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [
        { red: 50, green: 100, blue: 150, alpha: 255 },
        { red: 200, green: 50, blue: 50, alpha: 255 },
      ],
      6,
    )
    const background = { red: 255, green: 255, blue: 255, alpha: 255 }
    const intrusionHeight = 2
    const pixels = createCrossFadeTransitionPixels(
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
    // Intrusion zone (y=0,1): header type, alpha increases from 0→255
    // y=0: intrusionT=0, alpha=0 → fully transparent
    expect(pixel(0, 0)[3]).toBe(0)
    expect(pixel(1, 0)[3]).toBe(0)
    // y=1: intrusionT=1, alpha=255 → fully opaque atmosphere
    expect(pixel(0, 1)[3]).toBe(255)
    expect(pixel(1, 1)[3]).toBe(255)
    expect(pixel(0, 1)[0]).toBe(50)
    expect(pixel(1, 1)[0]).toBe(200)
    // Normal zone (y=2..7): alpha=255, blends to background
    expect(pixel(0, 2)[0]).toBe(50)  // atmosphere at normal zone start
    expect(pixel(0, 7)[0]).toBe(255) // pure background at end
    expect(pixel(0, 7)[3]).toBe(255)
  })

  it('handles intrusion zone with alpha blending for footer', () => {
    const atmosphereCanvas = createUniformAtmosphereCanvas(
      [{ red: 50, green: 100, blue: 150, alpha: 255 }],
      4,
    )
    const background = { red: 255, green: 255, blue: 255, alpha: 255 }
    const intrusionHeight = 2
    const pixels = createCrossFadeTransitionPixels(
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
    // Intrusion zone (y=4,5): footer type, alpha decreases from 255→0
    expect(pixel(4)[3]).toBe(255)  // fully opaque at start of intrusion
    expect(pixel(5)[3]).toBe(0)    // fully transparent at end of intrusion
    expect(pixel(5)[0]).toBe(50)   // color still atmosphere (will be overlaid on image)
  })

  it('extracts representative opaque edge colors and ignores transparent pixels', () => {
    const pixels = new Uint8ClampedArray([
      255, 0, 0, 0,
      10, 20, 30, 255,
      30, 40, 50, 255,
      0, 0, 0, 1,
    ])
    const sampleContext = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: pixels })),
    }
    vi.spyOn(document, 'createElement').mockReturnValue({
      width: 0,
      height: 0,
      getContext: vi.fn(() => sampleContext),
    } as unknown as HTMLCanvasElement)

    const color = extractTemplateEdgeColor({ width: 4, height: 1 } as unknown as CanvasImageSource, 'header', '#fallback')

    expect(color).toBe('rgb(20, 30, 40)')
    expect(sampleContext.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 4, 1, 0, 0, 4, 1)
  })

  it('samples the footer top edge and falls back when sampling fails or is transparent', () => {
    const transparentContext = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([1, 2, 3, 0]) })),
    }
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      width: 0,
      height: 0,
      getContext: vi.fn(() => transparentContext),
    } as unknown as HTMLCanvasElement)

    expect(extractTemplateEdgeColor({ width: 1, height: 10 } as unknown as CanvasImageSource, 'footer', '#fallback')).toBe('#fallback')
    expect(transparentContext.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1, 4, 0, 0, 1, 4)

    vi.spyOn(document, 'createElement').mockImplementationOnce(() => {
      throw new Error('blocked')
    })
    expect(extractTemplateEdgeColor({ width: 1, height: 1 } as unknown as CanvasImageSource, 'header', '#fallback')).toBe('#fallback')
  })
})
