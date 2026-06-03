import type { ImageLayout, LayoutRect, LongImageLayout, WorkspaceSettings } from '../types/workspace'

export interface RenderLongImageOptions {
  batchSize?: number
  pixelRatio?: number
  signal?: AbortSignal
  onProgress?: (percent: number, message: string) => void
}

const imageCache = new Map<string, HTMLImageElement>()
const DEFAULT_BATCH_SIZE = 8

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

  drawBackground(context, layout, settings)
  options.onProgress?.(8, '正在绘制背景')

  if (layout.header) {
    const image = await loadCanvasImage(layout.header.image.objectUrl, options.signal)
    drawImage(context, image, layout.header.rect)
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

    drawTitle(context, moduleLayout.module.title, moduleLayout.titleRect, settings)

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
    const image = await loadCanvasImage(layout.footer.image.objectUrl, options.signal)
    drawImage(context, image, layout.footer.rect)
  }

  options.onProgress?.(100, 'Canvas 预览已更新')
}

export function clearCanvasImageCache() {
  imageCache.clear()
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

function drawTitle(context: CanvasRenderingContext2D, title: string, rect: LayoutRect, settings: WorkspaceSettings) {
  const fontSize = settings.titleFontSize
  const maxWidth = Math.max(0, rect.width - 32)
  context.save()
  context.fillStyle = settings.titleColor
  context.font = `700 ${fontSize}px ${settings.titleFontFamily}`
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
