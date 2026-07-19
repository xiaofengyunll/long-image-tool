import type { TextBox } from '../types/textBox'
import type { PlacedShapeElement } from '../types/shape'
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
const EDGE_SAMPLE_HEIGHT = 32
const EDGE_BOUNDARY_INTRUSION = 3
const EDGE_BOUNDARY_OFFSET_MAX = 3
const EDGE_HORIZONTAL_DIFFUSION_MAX = 8
const EDGE_VERTICAL_DIFFUSION_MAX = 2
const EDGE_ROW_DRIFT_MAX = 7
const OFFSET_CONTROL_SPACING_MIN = 40
const OFFSET_CONTROL_SPACING_MAX = 120
const OFFSET_SEED_MULTIPLIER = 48271
const TEMPLATE_TRANSITION_OVERLAP = 1
const MIN_HEADER_BACKGROUND_BLEND = 0.62
const MAX_HEADER_BACKGROUND_BLEND = 0.88
const HEADER_BLEND_EASE_OUT_POWER = 1.6
const HEADER_BLEND_RANDOM_OFFSET = 0.55
const HEADER_BACKGROUND_SEAL_START = 0.58
const TEXT_BOX_SUPERSAMPLE_RATIO = 2
const MAX_TEXT_BOX_SUPERSAMPLE_PIXELS = 16_000_000
const TEMPLATE_SECTION_SEAM_OVERLAP_PX = 2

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
      blendHeaderBottom(context, layout.headerTransitionRect, settings.backgroundColor, pixelRatio)
    }
  }
  options.onProgress?.(18, '正在绘制头部模板')

  const totalImages = Math.max(layout.stats.imageCount, 1)
  let drawnImages = 0
  for (const [moduleIndex, moduleLayout] of layout.modules.entries()) {
    assertNotAborted(options.signal)
    if (moduleIndex === 0 && layout.header) {
      coverHeaderModuleSeam(
        context,
        layout.header.rect.y + layout.header.rect.height,
        moduleLayout.rect.y,
        layout.width,
        settings.backgroundColor,
        pixelRatio,
      )
    }
    drawModuleBackground(context, moduleLayout.rect, settings)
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

  if (layout.footer) {
    options.onProgress?.(84, '正在绘制尾部模板')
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

  for (const shape of layout.placedShapes) {
    drawPlacedShape(context, shape)
  }

  // Draw text boxes on top of shapes to preserve the existing text editing expectation.
  for (const textBox of layout.textBoxes) {
    if (!textBox.text.trim()) continue
    drawTextBox(context, textBox)
  }

  options.onProgress?.(100, 'Canvas 预览已更新')
  return { titleFont } satisfies RenderLongImageResult
}

export function drawPlacedShape(context: CanvasRenderingContext2D, shape: PlacedShapeElement) {
  const width = Math.max(1, shape.width)
  const height = Math.max(1, shape.height)
  const strokeWidth = Math.max(0, shape.strokeWidth)

  context.save()
  context.globalAlpha = Math.max(0, Math.min(1, shape.opacity))
  context.translate(shape.x + width / 2, shape.y + height / 2)
  context.rotate((shape.rotation * Math.PI) / 180)
  context.translate(-width / 2, -height / 2)
  context.fillStyle = shape.fillColor
  context.strokeStyle = shape.strokeColor
  context.lineWidth = strokeWidth
  context.lineJoin = 'round'
  context.lineCap = 'round'

  buildShapePath(context, shape, width, height)

  if (shape.kind !== 'line') {
    context.fill()
  }
  if (strokeWidth > 0) {
    context.stroke()
  }
  context.restore()
}

function buildShapePath(
  context: CanvasRenderingContext2D,
  shape: PlacedShapeElement,
  width: number,
  height: number,
) {
  context.beginPath()
  switch (shape.kind) {
    case 'roundedRect':
      roundedRect(context, { x: 0, y: 0, width, height }, shape.radius)
      break
    case 'ellipse':
      context.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
      break
    case 'triangle':
      context.moveTo(width / 2, 0)
      context.lineTo(width, height)
      context.lineTo(0, height)
      context.closePath()
      break
    case 'line':
      context.moveTo(0, height / 2)
      context.lineTo(width, height / 2)
      break
    case 'beveledRect':
      beveledRect(context, { x: 0, y: 0, width, height }, shape.bevel)
      break
    case 'rect':
    default:
      context.rect(0, 0, width, height)
      break
  }
}

function beveledRect(context: CanvasRenderingContext2D, rect: LayoutRect, bevel: number) {
  const distance = Math.max(0, Math.min(bevel, rect.width / 2, rect.height / 2))
  if (distance <= 0) {
    context.rect(rect.x, rect.y, rect.width, rect.height)
    return
  }

  context.moveTo(rect.x + distance, rect.y)
  context.lineTo(rect.x + rect.width - distance, rect.y)
  context.lineTo(rect.x + rect.width, rect.y + distance)
  context.lineTo(rect.x + rect.width, rect.y + rect.height - distance)
  context.lineTo(rect.x + rect.width - distance, rect.y + rect.height)
  context.lineTo(rect.x + distance, rect.y + rect.height)
  context.lineTo(rect.x, rect.y + rect.height - distance)
  context.lineTo(rect.x, rect.y + distance)
  context.closePath()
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

function modulePath(
  context: CanvasRenderingContext2D,
  rect: LayoutRect,
  radii: { topLeft: number; topRight: number; bottomRight: number; bottomLeft: number },
  chamfer: { corners: Set<string>; distance: number },
) {
  const { x, y, width, height } = rect
  const r = {
    tl: clampRadius(radii.topLeft, width, height),
    tr: clampRadius(radii.topRight, width, height),
    br: clampRadius(radii.bottomRight, width, height),
    bl: clampRadius(radii.bottomLeft, width, height),
  }
  const cd = clampChamferDistance(chamfer.distance, width, height)
  const isChamfer = (corner: string) => chamfer.corners.has(corner) && cd > 0

  context.beginPath()
  context.moveTo(x + (isChamfer('topLeft') ? cd : r.tl), y)

  // Top edge -> top-right corner
  context.lineTo(x + width - (isChamfer('topRight') ? cd : r.tr), y)
  if (isChamfer('topRight')) {
    context.lineTo(x + width, y + cd)
  } else if (r.tr > 0) {
    context.quadraticCurveTo(x + width, y, x + width, y + r.tr)
  } else {
    context.lineTo(x + width, y)
  }

  // Right edge -> bottom-right corner
  context.lineTo(x + width, y + height - (isChamfer('bottomRight') ? cd : r.br))
  if (isChamfer('bottomRight')) {
    context.lineTo(x + width - cd, y + height)
  } else if (r.br > 0) {
    context.quadraticCurveTo(x + width, y + height, x + width - r.br, y + height)
  } else {
    context.lineTo(x + width, y + height)
  }

  // Bottom edge -> bottom-left corner
  context.lineTo(x + (isChamfer('bottomLeft') ? cd : r.bl), y + height)
  if (isChamfer('bottomLeft')) {
    context.lineTo(x, y + height - cd)
  } else if (r.bl > 0) {
    context.quadraticCurveTo(x, y + height, x, y + height - r.bl)
  } else {
    context.lineTo(x, y + height)
  }

  // Left edge -> top-left corner
  context.lineTo(x, y + (isChamfer('topLeft') ? cd : r.tl))
  if (isChamfer('topLeft')) {
    context.lineTo(x + cd, y)
  } else if (r.tl > 0) {
    context.quadraticCurveTo(x, y, x + r.tl, y)
  } else {
    context.lineTo(x, y)
  }

  context.closePath()
}

function clampRadius(radius: number, width: number, height: number) {
  return Math.max(0, Math.min(radius, width / 2, height / 2))
}

function clampChamferDistance(distance: number, width: number, height: number) {
  return Math.max(0, Math.min(distance, width / 2, height / 2))
}

function getModuleRadii(settings: WorkspaceSettings) {
  if (settings.moduleRadiusIndependent) {
    return {
      topLeft: settings.moduleRadiusTopLeft,
      topRight: settings.moduleRadiusTopRight,
      bottomRight: settings.moduleRadiusBottomRight,
      bottomLeft: settings.moduleRadiusBottomLeft,
    }
  }
  return {
    topLeft: settings.moduleRadius,
    topRight: settings.moduleRadius,
    bottomRight: settings.moduleRadius,
    bottomLeft: settings.moduleRadius,
  }
}

function getModuleChamfer(settings: WorkspaceSettings) {
  if (!settings.moduleChamferEnabled) {
    return { corners: new Set<string>(), distance: 0 }
  }
  return {
    corners: new Set(settings.moduleChamferCorners),
    distance: settings.moduleChamferDistance,
  }
}

function drawModuleBackground(
  context: CanvasRenderingContext2D,
  rect: LayoutRect,
  settings: WorkspaceSettings,
) {
  const radii = getModuleRadii(settings)
  const chamfer = getModuleChamfer(settings)
  context.save()
  context.fillStyle = settings.moduleBackgroundColor
  modulePath(context, rect, radii, chamfer)
  context.fill()
  context.restore()
}

function coverHeaderModuleSeam(
  context: CanvasRenderingContext2D,
  headerBottomY: number,
  moduleTopY: number,
  canvasWidth: number,
  fillStyle: string,
  pixelRatio: number,
) {
  const ratio = Math.max(1, pixelRatio)
  const overlap = TEMPLATE_SECTION_SEAM_OVERLAP_PX / ratio
  const y = Math.floor((headerBottomY - overlap) * ratio) / ratio
  const bottomY = Math.ceil((Math.max(moduleTopY, headerBottomY) + overlap) * ratio) / ratio
  context.save()
  context.fillStyle = fillStyle
  context.fillRect(0, y, canvasWidth, bottomY - y)
  context.restore()
}

function drawModuleBorder(context: CanvasRenderingContext2D, rect: LayoutRect, settings: WorkspaceSettings) {
  if (!settings.moduleBorderEnabled || settings.moduleBorderStyle === 'none' || settings.moduleBorderWidth <= 0) {
    return
  }
  const borderWidth = settings.moduleBorderWidth
  const borderRect = insetRect(rect, borderWidth / 2)
  const radii = getModuleRadii(settings)
  const adjustedRadii = {
    topLeft: Math.max(0, radii.topLeft - borderWidth / 2),
    topRight: Math.max(0, radii.topRight - borderWidth / 2),
    bottomRight: Math.max(0, radii.bottomRight - borderWidth / 2),
    bottomLeft: Math.max(0, radii.bottomLeft - borderWidth / 2),
  }
  const chamfer = getModuleChamfer(settings)
  const adjustedChamfer = {
    corners: chamfer.corners,
    distance: Math.max(0, chamfer.distance - borderWidth / 2),
  }

  context.save()
  context.strokeStyle = settings.moduleBorderColor
  context.lineWidth = borderWidth
  context.setLineDash(getBorderLineDash(settings.moduleBorderStyle, borderWidth))
  modulePath(context, borderRect, adjustedRadii, adjustedChamfer)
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

  if (imageLayout.borderEnabled) {
    const borderRect = insetRect(rect, imageLayout.borderWidth / 2)
    context.save()
    context.strokeStyle = imageLayout.borderColor
    context.lineWidth = imageLayout.borderWidth
    context.setLineDash(getBorderLineDash(imageLayout.borderStyle, imageLayout.borderWidth))
    roundedRect(context, borderRect, Math.max(0, imageLayout.radius - imageLayout.borderWidth / 2))
    context.stroke()
    context.restore()
  }
}

function drawImage(context: CanvasRenderingContext2D, image: HTMLImageElement, rect: LayoutRect) {
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height)
}

export function blendHeaderBottom(
  context: CanvasRenderingContext2D,
  rect: LayoutRect,
  backgroundColor: string,
  pixelRatio = 1,
) {
  const ratio = normalizePixelRatio(pixelRatio)
  const x = Math.max(0, Math.floor(normalizeNonNegativeNumber(rect.x) * ratio))
  const y = Math.max(0, Math.floor(normalizeNonNegativeNumber(rect.y) * ratio))
  const width = Math.min(context.canvas.width - x, Math.ceil(normalizeNonNegativeNumber(rect.width) * ratio))
  const height = Math.min(context.canvas.height - y, Math.ceil(normalizeNonNegativeNumber(rect.height) * ratio))
  if (width <= 0 || height <= 0) {
    return
  }

  const background = resolveCanvasColor(backgroundColor)
  if (!background) {
    return
  }

  try {
    const imageData = context.getImageData(x, y, width, height)
    imageData.data.set(createHeaderBottomBlendPixels(imageData.data, background, width, height))
    context.putImageData(imageData, x, y)
  } catch {
    // Preserve the original header when pixel access is unavailable.
  }
}

export function createHeaderBottomBlendPixels(
  sourcePixels: Uint8ClampedArray,
  background: RgbaColor,
  width: number,
  height: number,
) {
  const outputWidth = Math.max(1, Math.floor(width))
  const outputHeight = Math.max(1, Math.floor(height))
  const expectedLength = outputWidth * outputHeight * 4
  const pixels = new Uint8ClampedArray(expectedLength)
  pixels.set(sourcePixels.slice(0, expectedLength))
  const offsets = generateOffsetCurve(outputWidth, HEADER_BLEND_RANDOM_OFFSET)
  const maxBlend = getAdaptiveHeaderBlendStrength(pixels, background)

  for (let y = 0; y < outputHeight; y += 1) {
    for (let x = 0; x < outputWidth; x += 1) {
      const offset = offsets[x]!
      const progress = outputHeight <= 1
        ? 1
        : Math.min(1, Math.max(0, (y - offset) / Math.max(1, outputHeight - 1 - offset)))
      const adaptiveBlend = easeOut(progress, HEADER_BLEND_EASE_OUT_POWER) * maxBlend
      const backgroundSeal = smoothStep(
        (progress - HEADER_BACKGROUND_SEAL_START) / (1 - HEADER_BACKGROUND_SEAL_START),
      )
      const blend = adaptiveBlend + (1 - adaptiveBlend) * backgroundSeal
      const index = (y * outputWidth + x) * 4
      pixels[index] = mixChannel(pixels[index]!, background.red, blend)
      pixels[index + 1] = mixChannel(pixels[index + 1]!, background.green, blend)
      pixels[index + 2] = mixChannel(pixels[index + 2]!, background.blue, blend)
    }
  }

  return pixels
}

function getAdaptiveHeaderBlendStrength(pixels: Uint8ClampedArray, background: RgbaColor) {
  let distance = 0
  let weight = 0
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = (pixels[index + 3] ?? 0) / 255
    if (alpha === 0) {
      continue
    }
    const redDistance = (pixels[index] ?? 0) - background.red
    const greenDistance = (pixels[index + 1] ?? 0) - background.green
    const blueDistance = (pixels[index + 2] ?? 0) - background.blue
    distance += Math.sqrt(redDistance ** 2 + greenDistance ** 2 + blueDistance ** 2) * alpha
    weight += alpha
  }

  const normalizedDistance = weight === 0 ? 0 : Math.min(1, distance / weight / Math.sqrt(3 * 255 ** 2))
  return MIN_HEADER_BACKGROUND_BLEND +
    (MAX_HEADER_BACKGROUND_BLEND - MIN_HEADER_BACKGROUND_BLEND) * smoothStep(normalizedDistance)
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

    const intrusionHeight = Math.min(EDGE_BOUNDARY_INTRUSION, Math.ceil(rectHeight))
    const transitionWidth = Math.max(1, Math.ceil(rectWidth))
    const totalFadeHeight = rectHeight + intrusionHeight

    const drawY = type === 'header' ? rect.y - intrusionHeight : rect.y

    const edgeLayer = extractTemplateEdgeLayer(image, type, transitionWidth)
    if (!edgeLayer) {
      throw new Error('无法提取模板边缘')
    }

    const transitionCanvas = document.createElement('canvas')
    transitionCanvas.width = transitionWidth
    transitionCanvas.height = totalFadeHeight
    const transitionContext = transitionCanvas.getContext('2d')
    if (!transitionContext) {
      throw new Error('无法创建边界延展 Canvas')
    }
    const pixels = createEdgeExtensionPixels(
      edgeLayer,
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
    drawSolidRect(context, rect, backgroundColor)
  }
}

export function createEdgeExtensionPixels(
  edgeLayer: HTMLCanvasElement,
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
  const offsets = columnOffsets ?? generateOffsetCurve(outputWidth)
  const fadeScale = fadeHeight <= 1 ? 0 : 1 / (fadeHeight - 1)

  const edgeHeight = Math.max(1, edgeLayer.height)
  const edgeContext = edgeLayer.getContext('2d')
  const edgeData = edgeContext ? edgeContext.getImageData(0, 0, outputWidth, edgeHeight).data : null

  for (let y = 0; y < totalHeight; y += 1) {
    const isIntrusion = type === 'header' ? y < intrusionHeight : y >= fadeHeight

    for (let x = 0; x < outputWidth; x += 1) {
      const index = (y * outputWidth + x) * 4
      const normalY = type === 'header' ? y - intrusionHeight : y
      const offset = offsets[x]!
      const rawT =
        type === 'header'
          ? (normalY - offset) / Math.max(1, fadeHeight - 1 - offset)
          : normalY * fadeScale
      const directionT = type === 'header' ? rawT : 1 - rawT
      const blend = isIntrusion ? 0 : smoothStep(directionT)
      const source = sampleDiffusedEdgeTexture(
        edgeData,
        outputWidth,
        edgeHeight,
        x,
        y,
        normalY,
        directionT,
        type,
        isIntrusion,
        intrusionHeight,
        background,
      )

      pixels[index] = mixChannel(source.red, background.red, blend)
      pixels[index + 1] = mixChannel(source.green, background.green, blend)
      pixels[index + 2] = mixChannel(source.blue, background.blue, blend)
      pixels[index + 3] = 255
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

function rgbaColor(color: RgbaColor, alpha: number) {
  const normalizedAlpha = Math.min(1, Math.max(0, alpha * (color.alpha / 255)))
  return `rgba(${color.red}, ${color.green}, ${color.blue}, ${normalizedAlpha})`
}

export function extractTemplateEdgeLayer(
  image: CanvasImageSource,
  type: 'header' | 'footer',
  targetWidth: number,
): HTMLCanvasElement | null {
  const sourceWidth = getCanvasImageDimension(image, 'width')
  const sourceHeight = getCanvasImageDimension(image, 'height')
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0) {
    return null
  }

  const sampleHeight = Math.min(EDGE_SAMPLE_HEIGHT, sourceHeight)
  const sourceY = type === 'header' ? sourceHeight - sampleHeight : 0
  const edgeCanvas = document.createElement('canvas')
  edgeCanvas.width = targetWidth
  edgeCanvas.height = sampleHeight
  const edgeContext = edgeCanvas.getContext('2d')
  if (!edgeContext) {
    return null
  }
  edgeContext.imageSmoothingEnabled = true
  edgeContext.imageSmoothingQuality = 'high'
  edgeContext.drawImage(image, 0, sourceY, sourceWidth, sampleHeight, 0, 0, targetWidth, sampleHeight)
  return edgeCanvas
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

function easeOut(value: number, power: number) {
  const clamped = Math.min(1, Math.max(0, value))
  return 1 - Math.pow(1 - clamped, power)
}

function smootherStep(value: number) {
  const clamped = Math.min(1, Math.max(0, value))
  return clamped * clamped * clamped * (clamped * (clamped * 6 - 15) + 10)
}

function generateOffsetCurve(width: number, maxOffset = EDGE_BOUNDARY_OFFSET_MAX): Float64Array {
  const offsets = new Float64Array(width)

  if (width <= 0) {
    return offsets
  }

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

function sampleDiffusedEdgeTexture(
  edgeData: Uint8ClampedArray | null,
  width: number,
  edgeHeight: number,
  x: number,
  y: number,
  normalY: number,
  progress: number,
  type: 'header' | 'footer',
  isIntrusion: boolean,
  intrusionHeight: number,
  fallback: RgbaColor,
): RgbaColor {
  if (!edgeData) {
    return fallback
  }

  const clampedProgress = Math.min(1, Math.max(0, progress))
  const sourceDepth = Math.min(edgeHeight - 1, clampedProgress * (edgeHeight - 1))
  let centerY = type === 'header' ? edgeHeight - 1 - sourceDepth : sourceDepth
  if (isIntrusion) {
    centerY =
      type === 'header'
        ? Math.min(edgeHeight - 1, Math.max(0, edgeHeight - intrusionHeight + y))
        : Math.min(edgeHeight - 1, Math.max(0, normalY))
  }

  const horizontalRadius = isIntrusion
    ? 0
    : Math.round(clampedProgress * EDGE_HORIZONTAL_DIFFUSION_MAX)
  const verticalRadius = isIntrusion
    ? 0
    : Math.round(clampedProgress * EDGE_VERTICAL_DIFFUSION_MAX)
  const rowDrift = isIntrusion
    ? 0
    : Math.round((deterministicNoise(y, width) * 2 - 1) * EDGE_ROW_DRIFT_MAX * clampedProgress)
  const centerX = Math.min(width - 1, Math.max(0, x + rowDrift))

  // A wide horizontal neighborhood breaks column streaks; the narrow vertical
  // neighborhood retains the source texture's two-dimensional character.
  let red = 0
  let green = 0
  let blue = 0
  let weight = 0
  const sourceYStart = Math.floor(centerY - verticalRadius)
  const sourceYEnd = Math.ceil(centerY + verticalRadius)
  for (let sourceYCandidate = sourceYStart; sourceYCandidate <= sourceYEnd; sourceYCandidate += 1) {
    const sourceY = Math.min(edgeHeight - 1, Math.max(0, sourceYCandidate))
    const verticalDistance = Math.abs(sourceYCandidate - centerY)
    const verticalWeight = Math.max(0, verticalRadius + 1 - verticalDistance)
    if (verticalWeight === 0) {
      continue
    }
    for (let dx = -horizontalRadius; dx <= horizontalRadius; dx += 1) {
      const sourceX = Math.min(width - 1, Math.max(0, centerX + dx))
      const horizontalWeight = horizontalRadius === 0 ? 1 : horizontalRadius + 1 - Math.abs(dx)
      const sampleWeight = horizontalWeight * verticalWeight
      const sourceIndex = (sourceY * width + sourceX) * 4
      red += (edgeData[sourceIndex] ?? fallback.red) * sampleWeight
      green += (edgeData[sourceIndex + 1] ?? fallback.green) * sampleWeight
      blue += (edgeData[sourceIndex + 2] ?? fallback.blue) * sampleWeight
      weight += sampleWeight
    }
  }

  return {
    red: Math.round(red / weight),
    green: Math.round(green / weight),
    blue: Math.round(blue / weight),
    alpha: 255,
  }
}

function deterministicNoise(x: number, y: number) {
  let value = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263)
  value = Math.imul(value ^ (value >>> 13), 1274126177)
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296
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

function drawTextBox(context: CanvasRenderingContext2D, textBox: TextBox) {
  const supersampleRatio = resolveTextBoxSupersampleRatio(textBox.width, textBox.height)
  if (supersampleRatio > 1) {
    drawSupersampledTextBox(context, textBox, supersampleRatio)
    return
  }

  drawTextBoxLines(context, textBox)
}

function drawSupersampledTextBox(context: CanvasRenderingContext2D, textBox: TextBox, ratio: number) {
  if (typeof document === 'undefined') {
    drawTextBoxLines(context, textBox)
    return
  }

  const width = Math.max(1, Math.ceil(textBox.width))
  const height = Math.max(1, Math.ceil(textBox.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(width * ratio))
  canvas.height = Math.max(1, Math.ceil(height * ratio))

  const highResContext = canvas.getContext('2d')
  if (!highResContext) {
    drawTextBoxLines(context, textBox)
    return
  }

  highResContext.setTransform(ratio, 0, 0, ratio, 0, 0)
  highResContext.imageSmoothingEnabled = true
  highResContext.imageSmoothingQuality = 'high'
  drawTextBoxLines(highResContext, {
    ...textBox,
    x: 0,
    y: 0,
  })

  context.save()
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(canvas, textBox.x, textBox.y, width, height)
  context.restore()
}

function drawTextBoxLines(context: CanvasRenderingContext2D, textBox: TextBox) {
  const { x, y, width, text, style } = textBox

  context.save()
  context.fillStyle = style.color
  const fontWeight = style.bold ? '700' : '400'
  const fontStyle = style.italic ? 'italic' : 'normal'
  const fontFamily = quoteCanvasFontFamily(style.fontFamily)
  context.font = `${fontStyle} ${fontWeight} ${style.fontSize}px ${fontFamily}`
  context.textBaseline = 'top'

  let textX: number
  if (style.textAlign === 'center') {
    context.textAlign = 'center'
    textX = x + width / 2
  } else if (style.textAlign === 'right') {
    context.textAlign = 'right'
    textX = x + width
  } else {
    context.textAlign = 'left'
    textX = x
  }

  const lineHeight = getTextBoxLineHeight(style.fontSize, style.lineHeight)
  const lineTopOffset = (lineHeight - style.fontSize) / 2
  const lines = wrapTextBoxText(context, text, Math.max(1, width))
  lines.forEach((line, index) => {
    context.fillText(line, textX, y + lineTopOffset + index * lineHeight)
  })
  context.restore()
}

function resolveTextBoxSupersampleRatio(width: number, height: number) {
  const normalizedWidth = Math.max(1, Math.ceil(width))
  const normalizedHeight = Math.max(1, Math.ceil(height))
  const requestedPixels = normalizedWidth * normalizedHeight * TEXT_BOX_SUPERSAMPLE_RATIO ** 2

  if (requestedPixels <= MAX_TEXT_BOX_SUPERSAMPLE_PIXELS) {
    return TEXT_BOX_SUPERSAMPLE_RATIO
  }

  const limitedRatio = Math.sqrt(MAX_TEXT_BOX_SUPERSAMPLE_PIXELS / (normalizedWidth * normalizedHeight))
  return Math.max(1, Math.min(TEXT_BOX_SUPERSAMPLE_RATIO, limitedRatio))
}

export function measureTextBoxContentHeight(textBox: Pick<TextBox, 'text' | 'width' | 'style'>) {
  const lineHeight = getTextBoxLineHeight(textBox.style.fontSize, textBox.style.lineHeight)
  const context = getTextMeasurementContext()
  if (!context) {
    return Math.ceil(Math.max(lineHeight, fallbackTextBoxLineCount(textBox.text) * lineHeight))
  }

  const fontWeight = textBox.style.bold ? '700' : '400'
  const fontStyle = textBox.style.italic ? 'italic' : 'normal'
  const fontFamily = quoteCanvasFontFamily(textBox.style.fontFamily)
  context.font = `${fontStyle} ${fontWeight} ${textBox.style.fontSize}px ${fontFamily}`

  const lines = wrapTextBoxText(context, textBox.text, Math.max(1, textBox.width))
  return Math.ceil(Math.max(lineHeight, lines.length * lineHeight))
}

function getTextBoxLineHeight(fontSize: number, lineHeightRatio: number) {
  return fontSize * lineHeightRatio
}

let textMeasurementCanvas: HTMLCanvasElement | null = null

function getTextMeasurementContext() {
  if (typeof document === 'undefined') {
    return null
  }

  textMeasurementCanvas ??= document.createElement('canvas')
  return textMeasurementCanvas.getContext('2d')
}

function fallbackTextBoxLineCount(text: string) {
  return Math.max(1, text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').length)
}

function wrapTextBoxText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const paragraphs = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const lines: string[] = []

  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push('')
      continue
    }

    let currentLine = ''
    for (const char of Array.from(paragraph)) {
      const candidateLine = `${currentLine}${char}`
      if (currentLine && context.measureText(candidateLine).width > maxWidth) {
        lines.push(currentLine)
        currentLine = char
      } else {
        currentLine = candidateLine
      }
    }
    lines.push(currentLine)
  }

  return lines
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
