import type { ImageLayout, LayoutRect, LongImageLayout, WorkspaceSettings } from '../types/workspace'
import { quoteCanvasFontFamily, resolveTitleFontById, type TitleFontResolution } from './fontRuntime'
import { DEFAULT_TITLE_FONT } from './settings'

export interface RenderLongImageOptions {
  batchSize?: number
  pixelRatio?: number
  signal?: AbortSignal
  onProgress?: (percent: number, message: string) => void
}

export interface RenderLongImageResult {
  titleFont: TitleFontResolution
}

const imageCache = new Map<string, HTMLImageElement>()
const DEFAULT_BATCH_SIZE = 8
const EDGE_SAMPLE_WIDTH = 64
const EDGE_SAMPLE_HEIGHT = 4
const ATMOSPHERE_SAMPLE_HEIGHT = 80
const ATMOSPHERE_TINY_WIDTH = 32
const ATMOSPHERE_TINY_HEIGHT = 6
const ATMOSPHERE_BLUR_RADIUS = 12
const OFFSET_MAX_RATIO = 0.15
const OFFSET_CONTROL_SPACING_MIN = 40
const OFFSET_CONTROL_SPACING_MAX = 120
const OFFSET_SEED_MULTIPLIER = 48271
const INTRUSION_RATIO = 0.15
const MIN_SAMPLE_ALPHA = 16
const TEMPLATE_TRANSITION_OVERLAP = 1

export interface RgbaColor {
  red: number
  green: number
  blue: number
  alpha: number
}

export async function renderLongImageToCanvas(
  canvas: HTMLCanvasElement,
  layout: LongImageLayout,
  settings: WorkspaceSettings,
  options: RenderLongImageOptions = {},
) {
  const width = Math.max(1, Math.ceil(layout.width))
  const height = Math.max(1, Math.ceil(layout.height))
  const pixelRatio = normalizePixelRatio(options.pixelRatio)
  const context = canvas.getContext('2d')

  if (!context) {
    throw new Error('当前浏览器无法初始化 Canvas')
  }

  assertNotAborted(options.signal)
  canvas.width = Math.max(1, Math.ceil(width * pixelRatio))
  canvas.height = Math.max(1, Math.ceil(height * pixelRatio))
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  context.clearRect(0, 0, width, height)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  const titleFont = resolveTitleFontById(settings.titleFontId)
  const titleFontFamily = titleFont.status === 'available' ? titleFont.fontFamily : DEFAULT_TITLE_FONT.fontFamily

  drawBackground(context, layout, settings)
  options.onProgress?.(8, '正在绘制背景')

  if (layout.header) {
    const image = await loadCanvasImage(layout.header.image.objectUrl, options.signal)
    drawImage(context, image, layout.header.rect)
    if (layout.headerTransitionRect) {
      drawTemplateEdgeTransition(context, image, layout.headerTransitionRect, 'header', settings.backgroundColor)
    }
  }
  options.onProgress?.(18, '正在绘制头部模板')

  const totalImages = Math.max(layout.stats.imageCount, 1)
  let drawnImages = 0
  for (const moduleLayout of layout.modules) {
    assertNotAborted(options.signal)
    drawRoundedFill(context, moduleLayout.rect, settings.moduleRadius, settings.moduleBackgroundColor)
    drawRoundedFill(context, moduleLayout.titleRect, settings.titleRadius, settings.titleBackgroundColor)

    if (moduleLayout.decorationRect) {
      const decorationImage = await loadCanvasImage(moduleLayout.decorationRect.image.objectUrl, options.signal)
      context.save()
      roundedRect(context, moduleLayout.titleRect, settings.titleRadius)
      context.clip()
      drawImage(context, decorationImage, moduleLayout.decorationRect.rect)
      context.restore()
    }

    drawTitle(context, moduleLayout.module.title, moduleLayout.titleRect, settings, titleFontFamily)

    for (const row of moduleLayout.rows) {
      for (const imageLayout of row.images) {
        assertNotAborted(options.signal)
        await drawGridImage(context, imageLayout, options.signal)
        drawnImages += 1

        if (drawnImages % (options.batchSize ?? DEFAULT_BATCH_SIZE) === 0) {
          const percent = 18 + Math.round((drawnImages / totalImages) * 62)
          options.onProgress?.(percent, `正在绘制图片 ${drawnImages}/${layout.stats.imageCount}`)
          await waitNextFrame()
        }
      }
    }

    drawModuleBorder(context, moduleLayout.rect, settings)
  }

  options.onProgress?.(84, '正在绘制尾部模板')
  if (layout.footer) {
    const footerBackgroundColor = settings.footerBackgroundColor || settings.backgroundColor
    if (layout.footerAreaRect) {
      drawSolidRect(context, layout.footerAreaRect, footerBackgroundColor)
    }
    const image = await loadCanvasImage(layout.footer.image.objectUrl, options.signal)
    drawImage(context, image, layout.footer.rect)
    if (layout.footerTransitionRect) {
      if (settings.footerBackgroundColor) {
        drawBodyTransition(
          context,
          layout.footerTransitionRect,
          'footer',
          settings.footerBackgroundColor,
          settings.backgroundColor,
        )
      } else {
        drawTemplateEdgeTransition(context, image, layout.footerTransitionRect, 'footer', settings.backgroundColor)
      }
    }
  }

  options.onProgress?.(100, 'Canvas 预览已更新')
  return { titleFont } satisfies RenderLongImageResult
}

export function clearCanvasImageCache() {
  imageCache.clear()
}

export function drawSolidRect(context: CanvasRenderingContext2D, rect: LayoutRect, color: string) {
  context.save()
  context.fillStyle = color
  context.fillRect(rect.x, rect.y, rect.width, rect.height)
  context.restore()
}

function drawBackground(context: CanvasRenderingContext2D, layout: LongImageLayout, settings: WorkspaceSettings) {
  context.save()
  context.fillStyle = settings.backgroundColor
  context.fillRect(layout.backgroundRect.x, layout.backgroundRect.y, layout.backgroundRect.width, layout.backgroundRect.height)
  context.restore()
}

function drawRoundedFill(context: CanvasRenderingContext2D, rect: LayoutRect, radius: number, fillStyle: string) {
  context.save()
  context.fillStyle = fillStyle
  roundedRect(context, rect, radius)
  context.fill()
  context.restore()
}

function drawModuleBorder(context: CanvasRenderingContext2D, rect: LayoutRect, settings: WorkspaceSettings) {
  if (!settings.moduleBorderEnabled || settings.moduleBorderStyle === 'none' || settings.moduleBorderWidth <= 0) {
    return
  }

  const borderWidth = settings.moduleBorderWidth
  const borderRect = insetRect(rect, borderWidth / 2)

  context.save()
  context.strokeStyle = settings.moduleBorderColor
  context.lineWidth = borderWidth
  context.setLineDash(getBorderLineDash(settings.moduleBorderStyle, borderWidth))
  roundedRect(context, borderRect, Math.max(0, settings.moduleRadius - borderWidth / 2))
  context.stroke()
  context.restore()
}

function getBorderLineDash(style: WorkspaceSettings['moduleBorderStyle'], borderWidth: number) {
  if (style === 'dashed') {
    return [borderWidth * 6, borderWidth * 3]
  }

  if (style === 'dotted') {
    return [borderWidth, borderWidth * 2]
  }

  return []
}

async function drawGridImage(context: CanvasRenderingContext2D, imageLayout: ImageLayout, signal?: AbortSignal) {
  const image = await loadCanvasImage(imageLayout.image.objectUrl, signal)
  const { sourceRect, rect } = imageLayout

  context.save()
  roundedRect(context, rect, imageLayout.radius)
  context.clip()
  context.drawImage(
    image,
    sourceRect.x,
    sourceRect.y,
    sourceRect.width,
    sourceRect.height,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
  )
  context.restore()
}

function drawImage(context: CanvasRenderingContext2D, image: HTMLImageElement, rect: LayoutRect) {
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height)
}

export function drawTemplateEdgeTransition(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: LayoutRect,
  type: 'header' | 'footer',
  backgroundColor: string,
) {
  const rectWidth = normalizeNonNegativeNumber(rect.width)
  const rectHeight = normalizeNonNegativeNumber(rect.height)
  const sourceWidth = getCanvasImageDimension(image, 'width')
  const sourceHeight = getCanvasImageDimension(image, 'height')
  if (rectHeight <= 0 || rectWidth <= 0 || sourceWidth <= 0 || sourceHeight <= 0) {
    return
  }

  try {
    const background = resolveCanvasColor(backgroundColor)
    if (!background) {
      throw new Error('无法解析背景颜色')
    }

    const intrusionHeight = Math.max(1, Math.ceil(rectHeight * INTRUSION_RATIO))
    const transitionWidth = Math.max(1, Math.ceil(rectWidth))
    const totalFadeHeight = rectHeight + intrusionHeight

    // Header: extend upward into the header image so the overlay fades in.
    // Footer: extend downward into the footer image so the overlay fades out.
    const drawY = type === 'header' ? rect.y - intrusionHeight : rect.y

    const atmosphereLayer = extractColorAtmosphereLayer(image, type, transitionWidth, rectHeight)
    if (!atmosphereLayer) {
      throw new Error('无法提取颜色氛围')
    }

    const transitionCanvas = document.createElement('canvas')
    transitionCanvas.width = transitionWidth
    transitionCanvas.height = totalFadeHeight
    const transitionContext = transitionCanvas.getContext('2d')
    if (!transitionContext) {
      throw new Error('无法创建交叉淡化 Canvas')
    }
    const pixels = createCrossFadeTransitionPixels(
      atmosphereLayer,
      background,
      transitionWidth,
      rectHeight,
      type,
      undefined,
      intrusionHeight,
    )
    transitionContext.putImageData(new ImageData(pixels, transitionWidth, totalFadeHeight), 0, 0)
    context.drawImage(transitionCanvas, rect.x, drawY, rectWidth, totalFadeHeight)
  } catch {
    const edgeColor = extractTemplateEdgeColor(image, type, backgroundColor)
    drawBodyTransition(context, rect, type, edgeColor, backgroundColor)
  }
}

export function createCrossFadeTransitionPixels(
  atmosphereLayer: HTMLCanvasElement,
  background: RgbaColor,
  width: number,
  height: number,
  type: 'header' | 'footer',
  columnOffsets?: Float64Array | null,
  intrusionHeight = 0,
) {
  const outputWidth = Math.max(1, Math.floor(width))
  const fadeHeight = Math.max(1, Math.floor(height))
  const totalHeight = fadeHeight + Math.max(0, Math.floor(intrusionHeight))
  const pixels = new Uint8ClampedArray(outputWidth * totalHeight * 4)
  const offsets = columnOffsets ?? generateOffsetCurve(outputWidth, fadeHeight)
  const fadeScale = fadeHeight <= 1 ? 0 : 1 / (fadeHeight - 1)

  // Read 2D atmosphere pixel data (already sized to outputWidth × fadeHeight).
  const atmosCtx = atmosphereLayer.getContext('2d')
  const atmosData = atmosCtx ? atmosCtx.getImageData(0, 0, outputWidth, fadeHeight).data : null

  for (let y = 0; y < totalHeight; y += 1) {
    const isIntrusion = type === 'header' ? y < intrusionHeight : y >= fadeHeight

    if (isIntrusion) {
      // Intrusion zone: smoothly fade the overlay in/out over the original image.
      // Use the atmosphere edge row at varying layer alpha.
      let intrusionT: number
      if (type === 'header') {
        intrusionT = intrusionHeight <= 1 ? 1 : y / (intrusionHeight - 1)
      } else {
        intrusionT = intrusionHeight <= 1 ? 1 : (totalHeight - 1 - y) / (intrusionHeight - 1)
      }
      const layerAlpha = Math.round(smoothStep(intrusionT) * 255)

      // Use the edge row of the atmosphere closest to the image.
      const atmosY = type === 'header' ? 0 : fadeHeight - 1

      for (let x = 0; x < outputWidth; x += 1) {
        const index = (y * outputWidth + x) * 4
        if (atmosData) {
          const ai = (atmosY * outputWidth + x) * 4
          pixels[index] = atmosData[ai] ?? background.red
          pixels[index + 1] = atmosData[ai + 1] ?? background.green
          pixels[index + 2] = atmosData[ai + 2] ?? background.blue
        } else {
          pixels[index] = background.red
          pixels[index + 1] = background.green
          pixels[index + 2] = background.blue
        }
        pixels[index + 3] = layerAlpha
      }
    } else {
      // Normal transition zone: cross-fade 2D atmosphere → background via smoothstep.
      // Each row samples its corresponding atmosphere row, preserving vertical
      // colour structure so the transition reads as colour naturally diffusing
      // into the background rather than a uniform-colour overlay.
      const normalY = type === 'header' ? y - intrusionHeight : y

      for (let x = 0; x < outputWidth; x += 1) {
        const rawT = (normalY - offsets[x]!) * fadeScale
        const t = Math.min(1, Math.max(0, rawT))
        const texT = type === 'header' ? t : 1 - t
        const bgA = smoothStep(texT)

        const index = (y * outputWidth + x) * 4
        if (atmosData) {
          const atmosY = Math.min(fadeHeight - 1, Math.max(0, normalY))
          const ai = (atmosY * outputWidth + x) * 4
          pixels[index] = mixChannel(atmosData[ai] ?? background.red, background.red, bgA)
          pixels[index + 1] = mixChannel(atmosData[ai + 1] ?? background.green, background.green, bgA)
          pixels[index + 2] = mixChannel(atmosData[ai + 2] ?? background.blue, background.blue, bgA)
        } else {
          pixels[index] = mixChannel(background.red, background.red, bgA)
          pixels[index + 1] = mixChannel(background.green, background.green, bgA)
          pixels[index + 2] = mixChannel(background.blue, background.blue, bgA)
        }
        pixels[index + 3] = 255
      }
    }
  }

  return pixels
}

export function drawBodyTransition(
  context: CanvasRenderingContext2D,
  rect: LayoutRect,
  type: 'header' | 'footer',
  edgeColor: string,
  backgroundColor: string,
) {
  const rectWidth = normalizeNonNegativeNumber(rect.width)
  const rectHeight = normalizeNonNegativeNumber(rect.height)
  if (rectHeight <= 0 || rectWidth <= 0) {
    return
  }

  const gradient = context.createLinearGradient(
    rect.x,
    rect.y,
    rect.x,
    rect.y + rectHeight,
  )
  if (type === 'header') {
    gradient.addColorStop(0, edgeColor)
    gradient.addColorStop(1, backgroundColor)
  } else {
    gradient.addColorStop(0, backgroundColor)
    gradient.addColorStop(1, edgeColor)
  }

  context.save()
  context.fillStyle = gradient
  // Place the transition beneath the template edge to avoid fractional-pixel antialiasing seams.
  if (type === 'header') {
    context.fillRect(
      rect.x,
      rect.y - TEMPLATE_TRANSITION_OVERLAP,
      rectWidth,
      rectHeight + TEMPLATE_TRANSITION_OVERLAP,
    )
  } else {
    context.fillRect(rect.x, rect.y, rectWidth, rectHeight + TEMPLATE_TRANSITION_OVERLAP)
  }
  context.restore()
}

function normalizeNonNegativeNumber(value: number) {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

export function extractTemplateEdgeColor(
  image: CanvasImageSource,
  type: 'header' | 'footer',
  fallbackColor: string,
) {
  try {
    const sourceWidth = getCanvasImageDimension(image, 'width')
    const sourceHeight = getCanvasImageDimension(image, 'height')
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      return fallbackColor
    }

    const sampleWidth = Math.min(EDGE_SAMPLE_WIDTH, sourceWidth)
    const sampleHeight = Math.min(EDGE_SAMPLE_HEIGHT, sourceHeight)
    const sampleCanvas = document.createElement('canvas')
    sampleCanvas.width = sampleWidth
    sampleCanvas.height = sampleHeight
    const sampleContext = sampleCanvas.getContext('2d', { willReadFrequently: true })
    if (!sampleContext) {
      return fallbackColor
    }

    const sourceY = type === 'header' ? sourceHeight - sampleHeight : 0
    sampleContext.drawImage(image, 0, sourceY, sourceWidth, sampleHeight, 0, 0, sampleWidth, sampleHeight)
    const pixels = sampleContext.getImageData(0, 0, sampleWidth, sampleHeight).data
    let red = 0
    let green = 0
    let blue = 0
    let weight = 0

    for (let index = 0; index < pixels.length; index += 4) {
      const alpha = pixels[index + 3] ?? 0
      if (alpha < MIN_SAMPLE_ALPHA) {
        continue
      }
      red += (pixels[index] ?? 0) * alpha
      green += (pixels[index + 1] ?? 0) * alpha
      blue += (pixels[index + 2] ?? 0) * alpha
      weight += alpha
    }

    if (weight === 0) {
      return fallbackColor
    }
    return `rgb(${Math.round(red / weight)}, ${Math.round(green / weight)}, ${Math.round(blue / weight)})`
  } catch {
    return fallbackColor
  }
}

function extractColorAtmosphereLayer(
  image: CanvasImageSource,
  type: 'header' | 'footer',
  targetWidth: number,
  targetHeight: number,
): HTMLCanvasElement | null {
  const sourceWidth = getCanvasImageDimension(image, 'width')
  const sourceHeight = getCanvasImageDimension(image, 'height')
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
    return null
  }

  // Step 1 — Sample a 50–100 px strip from the image edge.
  const stripHeight = Math.min(ATMOSPHERE_SAMPLE_HEIGHT, sourceHeight)
  const sourceY = type === 'header' ? sourceHeight - stripHeight : 0

  const stripCanvas = document.createElement('canvas')
  stripCanvas.width = sourceWidth
  stripCanvas.height = stripHeight
  const stripContext = stripCanvas.getContext('2d')
  if (!stripContext) {
    return null
  }
  stripContext.drawImage(image, 0, sourceY, sourceWidth, stripHeight, 0, 0, sourceWidth, stripHeight)

  // Step 2 — Downscale to ~32×6 px to erase texture while keeping low-frequency
  // colour structure (horizontal rhythm, brightness and hue variation).
  const tinyWidth = Math.min(ATMOSPHERE_TINY_WIDTH, sourceWidth)
  const tinyHeight = Math.min(ATMOSPHERE_TINY_HEIGHT, stripHeight)
  const tinyCanvas = document.createElement('canvas')
  tinyCanvas.width = tinyWidth
  tinyCanvas.height = tinyHeight
  const tinyContext = tinyCanvas.getContext('2d')
  if (!tinyContext) {
    return null
  }
  tinyContext.drawImage(stripCanvas, 0, 0, sourceWidth, stripHeight, 0, 0, tinyWidth, tinyHeight)

  // Step 3 — Gaussian blur (radius 8–15) on the tiny canvas.
  const blurredCanvas = applyGaussianBlur(tinyCanvas, ATMOSPHERE_BLUR_RADIUS)

  // Step 4 — Upscale back to the target transition dimensions.
  const resultCanvas = document.createElement('canvas')
  resultCanvas.width = targetWidth
  resultCanvas.height = targetHeight
  const resultContext = resultCanvas.getContext('2d')
  if (!resultContext) {
    return null
  }
  resultContext.imageSmoothingEnabled = true
  resultContext.imageSmoothingQuality = 'high'
  resultContext.drawImage(blurredCanvas, 0, 0, tinyWidth, tinyHeight, 0, 0, targetWidth, targetHeight)

  return resultCanvas
}

function applyGaussianBlur(canvas: HTMLCanvasElement, radius: number): HTMLCanvasElement {
  const width = canvas.width
  const height = canvas.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return canvas
  }

  const srcData = ctx.getImageData(0, 0, width, height)
  const src = srcData.data

  // Build 1D Gaussian kernel (separable 2-pass blur).
  const sigma = radius / 2
  const kernelRadius = Math.ceil(radius)
  const kernelSize = kernelRadius * 2 + 1
  const kernel = new Float32Array(kernelSize)
  let kernelSum = 0
  for (let i = 0; i < kernelSize; i += 1) {
    const x = i - kernelRadius
    const value = Math.exp(-(x * x) / (2 * sigma * sigma))
    kernel[i] = value
    kernelSum += value
  }
  for (let i = 0; i < kernelSize; i += 1) {
    kernel[i] = kernel[i]! / kernelSum
  }

  // Horizontal pass
  const hPass = new Float32Array(src.length)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let k = 0; k < kernelSize; k += 1) {
        const sx = Math.min(width - 1, Math.max(0, x + k - kernelRadius))
        const si = (y * width + sx) * 4
        const wk = kernel[k]!
        r += src[si]! * wk
        g += src[si + 1]! * wk
        b += src[si + 2]! * wk
        a += src[si + 3]! * wk
      }
      const di = (y * width + x) * 4
      hPass[di] = r
      hPass[di + 1] = g
      hPass[di + 2] = b
      hPass[di + 3] = a
    }
  }

  // Vertical pass
  const resultCanvas = document.createElement('canvas')
  resultCanvas.width = width
  resultCanvas.height = height
  const resultCtx = resultCanvas.getContext('2d')
  if (!resultCtx) {
    return canvas
  }
  const resultData = resultCtx.createImageData(width, height)
  const dst = resultData.data

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let k = 0; k < kernelSize; k += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + k - kernelRadius))
        const si = (sy * width + x) * 4
        const wk = kernel[k]!
        r += hPass[si]! * wk
        g += hPass[si + 1]! * wk
        b += hPass[si + 2]! * wk
        a += hPass[si + 3]! * wk
      }
      const di = (y * width + x) * 4
      dst[di] = Math.round(r)
      dst[di + 1] = Math.round(g)
      dst[di + 2] = Math.round(b)
      dst[di + 3] = Math.round(a)
    }
  }

  resultCtx.putImageData(resultData, 0, 0)
  return resultCanvas
}

function resolveCanvasColor(color: string): RgbaColor | null {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) {
    return null
  }

  context.clearRect(0, 0, 1, 1)
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const pixel = context.getImageData(0, 0, 1, 1).data
  return {
    red: pixel[0] ?? 0,
    green: pixel[1] ?? 0,
    blue: pixel[2] ?? 0,
    alpha: pixel[3] ?? 255,
  }
}

function smoothStep(value: number) {
  const clamped = Math.min(1, Math.max(0, value))
  return clamped * clamped * (3 - 2 * clamped)
}

function generateOffsetCurve(width: number, fadeHeight: number): Float64Array {
  const offsets = new Float64Array(width)

  if (width <= 0 || fadeHeight <= 0) {
    return offsets
  }

  const maxOffset = fadeHeight * OFFSET_MAX_RATIO

  // Deterministic PRNG based on width so the curve is stable across renders
  let state = width * OFFSET_SEED_MULTIPLIER
  const random = () => {
    state = (state * 16807) % 2147483647
    return (state - 1) / 2147483646
  }

  // Place control points at irregular intervals
  const controlPoints: { x: number; offset: number }[] = []
  controlPoints.push({ x: 0, offset: (random() * 2 - 1) * maxOffset })

  let cursor = 0
  while (cursor < width - 1) {
    const spacing = OFFSET_CONTROL_SPACING_MIN + Math.floor(random() * (OFFSET_CONTROL_SPACING_MAX - OFFSET_CONTROL_SPACING_MIN))
    cursor = Math.min(cursor + spacing, width - 1)
    controlPoints.push({ x: cursor, offset: (random() * 2 - 1) * maxOffset })
  }

  // Ensure the last control point is at the right edge
  if (controlPoints[controlPoints.length - 1]!.x < width - 1) {
    controlPoints.push({ x: width - 1, offset: (random() * 2 - 1) * maxOffset })
  }

  // Cosine interpolation between control points for a smooth continuous curve
  let segment = 0
  for (let x = 0; x < width; x += 1) {
    while (segment < controlPoints.length - 2 && controlPoints[segment + 1]!.x <= x) {
      segment += 1
    }

    const left = controlPoints[segment]!
    const right = controlPoints[Math.min(segment + 1, controlPoints.length - 1)]!

    if (left.x === right.x) {
      offsets[x] = left.offset
    } else {
      const linearT = (x - left.x) / (right.x - left.x)
      const smoothT = (1 - Math.cos(linearT * Math.PI)) / 2
      offsets[x] = left.offset + (right.offset - left.offset) * smoothT
    }
  }

  return offsets
}

function mixChannel(start: number, end: number, progress: number) {
  return Math.round(start + (end - start) * progress)
}

function getCanvasImageDimension(image: CanvasImageSource, dimension: 'width' | 'height') {
  const candidate = image as CanvasImageSource & Partial<Record<'width' | 'height' | 'naturalWidth' | 'naturalHeight', number>>
  const naturalDimension = dimension === 'width' ? candidate.naturalWidth : candidate.naturalHeight
  const value = naturalDimension || candidate[dimension] || 0
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

function drawTitle(
  context: CanvasRenderingContext2D,
  title: string,
  rect: LayoutRect,
  settings: WorkspaceSettings,
  fontFamily: string,
) {
  const fontSize = settings.titleFontSize
  const maxWidth = Math.max(0, rect.width - 32)
  context.save()
  context.fillStyle = settings.titleColor
  context.font = `700 ${fontSize}px ${quoteCanvasFontFamily(fontFamily)}`
  context.textAlign = 'center'
  const displayTitle = trimTextToWidth(context, title, maxWidth)
  const centerX = rect.x + rect.width / 2
  const centerY = rect.y + rect.height / 2
  const baselineY = getVisualCenteredTextBaselineY(context, displayTitle, centerY)
  context.textBaseline = baselineY === null ? 'middle' : 'alphabetic'
  context.fillText(displayTitle, centerX, baselineY ?? centerY, maxWidth)
  context.restore()
}

function getVisualCenteredTextBaselineY(context: CanvasRenderingContext2D, text: string, centerY: number) {
  const metrics = context.measureText(text)
  const ascent = metrics.actualBoundingBoxAscent
  const descent = metrics.actualBoundingBoxDescent

  if (!Number.isFinite(ascent) || !Number.isFinite(descent) || ascent + descent <= 0) {
    return null
  }

  return centerY + (ascent - descent) / 2
}

function trimTextToWidth(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (context.measureText(text).width <= maxWidth) {
    return text
  }

  const ellipsis = '...'
  let left = 0
  let right = text.length
  while (left < right) {
    const middle = Math.ceil((left + right) / 2)
    const candidate = `${text.slice(0, middle)}${ellipsis}`
    if (context.measureText(candidate).width <= maxWidth) {
      left = middle
    } else {
      right = middle - 1
    }
  }

  return `${text.slice(0, left)}${ellipsis}`
}

function roundedRect(context: CanvasRenderingContext2D, rect: LayoutRect, radius: number) {
  const normalizedRadius = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2))
  context.beginPath()
  if (normalizedRadius === 0) {
    context.rect(rect.x, rect.y, rect.width, rect.height)
    return
  }

  context.moveTo(rect.x + normalizedRadius, rect.y)
  context.lineTo(rect.x + rect.width - normalizedRadius, rect.y)
  context.quadraticCurveTo(rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + normalizedRadius)
  context.lineTo(rect.x + rect.width, rect.y + rect.height - normalizedRadius)
  context.quadraticCurveTo(rect.x + rect.width, rect.y + rect.height, rect.x + rect.width - normalizedRadius, rect.y + rect.height)
  context.lineTo(rect.x + normalizedRadius, rect.y + rect.height)
  context.quadraticCurveTo(rect.x, rect.y + rect.height, rect.x, rect.y + rect.height - normalizedRadius)
  context.lineTo(rect.x, rect.y + normalizedRadius)
  context.quadraticCurveTo(rect.x, rect.y, rect.x + normalizedRadius, rect.y)
  context.closePath()
}

function insetRect(rect: LayoutRect, inset: number): LayoutRect {
  return {
    x: rect.x + inset,
    y: rect.y + inset,
    width: Math.max(0, rect.width - inset * 2),
    height: Math.max(0, rect.height - inset * 2),
  }
}

function loadCanvasImage(src: string, signal?: AbortSignal) {
  assertNotAborted(signal)
  const cachedImage = imageCache.get(src)
  if (cachedImage) {
    return Promise.resolve(cachedImage)
  }

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    const cleanup = () => {
      image.onload = null
      image.onerror = null
      signal?.removeEventListener('abort', handleAbort)
    }
    const handleAbort = () => {
      cleanup()
      image.src = ''
      reject(new DOMException('Canvas render aborted', 'AbortError'))
    }

    image.onload = () => {
      cleanup()
      imageCache.set(src, image)
      resolve(image)
    }
    image.onerror = () => {
      cleanup()
      reject(new Error('图片载入失败，无法绘制预览'))
    }
    signal?.addEventListener('abort', handleAbort, { once: true })
    image.src = src
  })
}

function waitNextFrame() {
  return new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve())
  })
}

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Canvas render aborted', 'AbortError')
  }
}

function normalizePixelRatio(pixelRatio = 1) {
  return Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1
}
