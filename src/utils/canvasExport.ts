import type { LayoutRect, LongImageLayout, WorkspaceSettings } from '../types/workspace'
import { ensureFileExtension } from './configFile'

export interface CanvasExportRisk {
  level: 'none' | 'warning' | 'blocked'
  message: string
}

export interface CanvasExportOptions {
  format: WorkspaceSettings['exportFormat']
  fileName: string
}

const MAX_CANVAS_SIDE = 32_767
const MAX_EXPORT_PIXEL_RATIO = 4
const WARNING_CANVAS_PIXELS = 80_000_000
const BLOCKED_CANVAS_PIXELS = 160_000_000

export function assessCanvasExportRisk(canvas: HTMLCanvasElement): CanvasExportRisk {
  const pixels = canvas.width * canvas.height

  if (canvas.width <= 0 || canvas.height <= 0) {
    return {
      level: 'blocked',
      message: '当前 Canvas 还没有可导出的内容',
    }
  }

  if (canvas.width > MAX_CANVAS_SIDE || canvas.height > MAX_CANVAS_SIDE || pixels > BLOCKED_CANVAS_PIXELS) {
    return {
      level: 'blocked',
      message: `当前长图尺寸 ${canvas.width} × ${canvas.height}px，可能超过浏览器导出能力，请降低图片宽度或列数后重试`,
    }
  }

  if (pixels > WARNING_CANVAS_PIXELS) {
    return {
      level: 'warning',
      message: `当前长图约 ${(pixels / 1_000_000).toFixed(1)} MP，导出可能需要较长时间`,
    }
  }

  return {
    level: 'none',
    message: '',
  }
}

export function resolveHighQualityExportPixelRatio(layout: LongImageLayout) {
  const layoutPixels = layout.width * layout.height
  if (layout.width <= 0 || layout.height <= 0 || layoutPixels <= 0) {
    return 1
  }

  const sourceRatio = getSourcePreservingPixelRatio(layout)
  const sideLimitedRatio = MAX_CANVAS_SIDE / Math.max(layout.width, layout.height)
  const pixelLimitedRatio = Math.sqrt(BLOCKED_CANVAS_PIXELS / layoutPixels)
  const safeRatio = Math.min(sourceRatio, sideLimitedRatio, pixelLimitedRatio, MAX_EXPORT_PIXEL_RATIO)

  return Math.max(1, roundPixelRatio(safeRatio))
}

export async function exportCanvasToFile(canvas: HTMLCanvasElement, options: CanvasExportOptions) {
  const mimeType = options.format === 'jpg' ? 'image/jpeg' : 'image/png'
  const quality = options.format === 'jpg' ? 1 : undefined
  const blob = await canvasToBlob(canvas, mimeType, quality)
  const extension = options.format === 'jpg' ? 'jpg' : 'png'
  const fileName = ensureFileExtension(options.fileName, extension, 'activity-long-image')
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')

  try {
    link.href = objectUrl
    link.download = fileName
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
  }

  return {
    fileName,
    size: blob.size,
  }
}

function getSourcePreservingPixelRatio(layout: LongImageLayout) {
  const ratios: number[] = []

  if (layout.header) {
    ratios.push(getRectSourceRatio(layout.header.image, layout.header.rect))
  }

  if (layout.footer) {
    ratios.push(getRectSourceRatio(layout.footer.image, layout.footer.rect))
  }

  for (const moduleLayout of layout.modules) {
    if (moduleLayout.decorationRect) {
      ratios.push(getRectSourceRatio(moduleLayout.decorationRect.image, moduleLayout.decorationRect.rect))
    }

    for (const row of moduleLayout.rows) {
      for (const imageLayout of row.images) {
        ratios.push(
          Math.min(
            imageLayout.sourceRect.width / imageLayout.rect.width,
            imageLayout.sourceRect.height / imageLayout.rect.height,
          ),
        )
      }
    }
  }

  return Math.max(1, ...ratios.filter((ratio) => Number.isFinite(ratio) && ratio > 0))
}

function getRectSourceRatio(image: { width: number; height: number }, rect: LayoutRect) {
  if (image.width <= 0 || image.height <= 0 || rect.width <= 0 || rect.height <= 0) {
    return 1
  }

  return Math.min(image.width / rect.width, image.height / rect.height)
}

function roundPixelRatio(pixelRatio: number) {
  return Math.floor(pixelRatio * 100) / 100
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('浏览器无法生成导出图片，请尝试降低长图尺寸后重试'))
          return
        }

        resolve(blob)
      },
      mimeType,
      quality,
    )
  })
}
