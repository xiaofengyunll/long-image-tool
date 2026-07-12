import { invoke } from '@tauri-apps/api/core'
import type { LayoutRect, LongImageLayout, WorkspaceSettings } from '../types/workspace'
import { ensureFileExtension } from './configFile'

export interface CanvasExportRisk {
  level: 'none' | 'warning' | 'blocked'
  message: string
}

export interface CanvasExportOptions {
  format: WorkspaceSettings['exportFormat']
  fileName: string
  jpegQuality?: number
}

export interface CanvasEncodingOptions {
  format: WorkspaceSettings['exportFormat']
  jpegQuality?: number
}

export interface ExportBlobSaveOptions {
  format: WorkspaceSettings['exportFormat']
  fileName: string
}

export interface CanvasExportResult {
  fileName: string
  size: number
  cancelled: boolean
  path?: string
}

export interface CanvasExportSaveTarget {
  fileName: string
  save: (blob: Blob) => Promise<CanvasExportResult>
}

const MAX_CANVAS_SIDE = 32_767
const MAX_EXPORT_PIXEL_RATIO = 4
const WARNING_CANVAS_PIXELS = 80_000_000
const BLOCKED_CANVAS_PIXELS = 160_000_000

export function assessCanvasExportRisk(canvas: HTMLCanvasElement): CanvasExportRisk {
  return assessCanvasExportDimensions(canvas)
}

export function assessCanvasExportDimensions(dimensions: { width: number; height: number }): CanvasExportRisk {
  const width = normalizeCandidateDimension(dimensions.width)
  const height = normalizeCandidateDimension(dimensions.height)
  const pixels = width * height

  if (width <= 0 || height <= 0) {
    return {
      level: 'blocked',
      message: '当前 Canvas 还没有可导出的内容',
    }
  }

  if (width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE || pixels > BLOCKED_CANVAS_PIXELS) {
    return {
      level: 'blocked',
      message: `当前长图尺寸 ${width} × ${height}px，可能超过浏览器导出能力，请降低图片宽度或列数后重试`,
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
  const blob = await encodeCanvasToBlob(canvas, options)
  return saveExportBlob(blob, options)
}

export async function encodeCanvasToBlob(canvas: HTMLCanvasElement, options: CanvasEncodingOptions) {
  const mimeType = options.format === 'jpg' ? 'image/jpeg' : 'image/png'
  const quality = options.format === 'jpg' ? normalizeJpegQuality(options.jpegQuality) : undefined
  return canvasToBlob(canvas, mimeType, quality)
}

export async function saveExportBlob(blob: Blob, options: ExportBlobSaveOptions) {
  const target = await selectExportBlobSaveTarget(options)
  if (!target) {
    const extension = options.format === 'jpg' ? 'jpg' : 'png'
    const fileName = ensureFileExtension(options.fileName, extension, 'activity-long-image')
    return {
      fileName,
      size: blob.size,
      cancelled: true,
    }
  }

  return target.save(blob)
}

export async function selectExportBlobSaveTarget(options: ExportBlobSaveOptions): Promise<CanvasExportSaveTarget | null> {
  const extension = options.format === 'jpg' ? 'jpg' : 'png'
  const fileName = ensureFileExtension(options.fileName, extension, 'activity-long-image')

  if (isTauriDesktopRuntime()) {
    return selectTauriExportSaveTarget(fileName, options.format)
  }

  if (canUseBrowserSavePicker()) {
    return selectBrowserExportSaveTarget(fileName, options.format)
  }

  return {
    fileName,
    save: (blob) => Promise.resolve(exportBlobWithDownloadLink(blob, fileName)),
  }
}

async function selectTauriExportSaveTarget(
  fileName: string,
  format: WorkspaceSettings['exportFormat'],
): Promise<CanvasExportSaveTarget | null> {
  const extension = format === 'jpg' ? 'jpg' : 'png'
  const selectedPath = await invoke<string | null>('select_export_save_path', {
    input: {
      defaultFileName: fileName,
      filterName: format === 'jpg' ? 'JPEG Image' : 'PNG Image',
      extensions: [extension],
    },
  })

  if (!selectedPath) {
    return null
  }

  const finalPath = ensurePathExtension(selectedPath, extension)
  return {
    fileName: getPathFileName(finalPath) || fileName,
    save: async (blob) => {
      const result = await invoke<{ path: string; byteLength: number }>('save_export_file', {
        input: {
          path: finalPath,
          base64: await blobToBase64(blob),
        },
      })

      return {
        fileName: getPathFileName(result.path) || fileName,
        size: result.byteLength || blob.size,
        cancelled: false,
        path: result.path,
      }
    },
  }
}

async function selectBrowserExportSaveTarget(
  fileName: string,
  format: WorkspaceSettings['exportFormat'],
): Promise<CanvasExportSaveTarget | null> {
  try {
    const handle = await (window as unknown as Window & BrowserSavePickerWindow).showSaveFilePicker({
      suggestedName: fileName,
      types: [
        {
          description: format === 'jpg' ? 'JPEG Image' : 'PNG Image',
          accept: {
            [format === 'jpg' ? 'image/jpeg' : 'image/png']: [format === 'jpg' ? '.jpg' : '.png'],
          },
        },
      ],
    })

    return {
      fileName: handle.name || fileName,
      save: async (blob) => {
        const writable = await handle.createWritable()
        await writable.write(blob)
        await writable.close()

        return {
          fileName: handle.name || fileName,
          size: blob.size,
          cancelled: false,
        }
      },
    }
  } catch (error) {
    if (isAbortError(error)) {
      return null
    }

    throw error
  }
}

function exportBlobWithDownloadLink(blob: Blob, fileName: string): CanvasExportResult {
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
    cancelled: false,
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

function normalizeCandidateDimension(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.ceil(value)) : 0
}

function normalizeJpegQuality(quality = 1) {
  return Number.isFinite(quality) ? Math.max(0, Math.min(1, quality)) : 1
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

function isTauriDesktopRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function canUseBrowserSavePicker() {
  if (typeof window === 'undefined') {
    return false
  }
  const candidate = window as Window & Partial<BrowserSavePickerWindow>
  return typeof candidate.showSaveFilePicker === 'function'
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}

function ensurePathExtension(path: string, extension: string) {
  const normalizedExtension = extension.toLowerCase()
  return path.toLowerCase().endsWith(`.${normalizedExtension}`) ? path : `${path}.${normalizedExtension}`
}

function getPathFileName(path: string) {
  const segments = path.split(/[\\/]/).filter(Boolean)
  return segments.at(-1) ?? ''
}

async function blobToBase64(blob: Blob) {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('导出文件数据读取失败'))
    reader.readAsDataURL(blob)
  })

  const base64 = dataUrl.split(',')[1]
  if (!base64) {
    throw new Error('导出文件数据编码失败')
  }

  return base64
}

interface BrowserSaveFilePickerOptions {
  suggestedName?: string
  types?: Array<{
    description?: string
    accept: Record<string, string[]>
  }>
}

interface BrowserSavePickerWindow {
  showSaveFilePicker: (options: BrowserSaveFilePickerOptions) => Promise<BrowserFileSystemFileHandle>
}

interface BrowserFileSystemFileHandle {
  name: string
  createWritable: () => Promise<BrowserFileSystemWritableFileStream>
}

interface BrowserFileSystemWritableFileStream {
  write: (data: Blob) => Promise<void>
  close: () => Promise<void>
}
