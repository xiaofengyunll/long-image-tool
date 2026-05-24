import type { WorkspaceSettings } from '../types/workspace'
import { ensureFileExtension } from './configFile'

export interface CanvasExportRisk {
  level: 'none' | 'warning' | 'blocked'
  message: string
}

export interface CanvasExportOptions {
  format: WorkspaceSettings['exportFormat']
  fileName: string
  jpegQuality: number
}

const MAX_CANVAS_SIDE = 32_767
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

export async function exportCanvasToFile(canvas: HTMLCanvasElement, options: CanvasExportOptions) {
  const mimeType = options.format === 'jpg' ? 'image/jpeg' : 'image/png'
  const quality = options.format === 'jpg' ? normalizeQuality(options.jpegQuality) : undefined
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

function normalizeQuality(quality: number) {
  if (!Number.isFinite(quality)) {
    return 0.92
  }

  return Math.max(0.5, Math.min(1, quality))
}
