import type { LongImageLayout, WorkspaceSettings } from '../types/workspace'
import { assessCanvasExportDimensions, encodeCanvasToBlob, resolveHighQualityExportPixelRatio } from './canvasExport'

export interface ExportOptimizationProgress {
  attempt: number
  maxAttempts: number
  pixelRatio: number
  jpegQuality: number | null
  message: string
}

export type ExportOptimizationStopReason =
  | 'target-disabled'
  | 'within-tolerance'
  | 'initial-below-target'
  | 'minimum-pixel-ratio'
  | 'max-attempts'

export interface ExportOptimizationResult {
  blob: Blob
  targetBytes: number | null
  actualBytes: number
  width: number
  height: number
  pixelRatio: number
  jpegQuality: number | null
  withinTolerance: boolean
  attempts: number
  stopReason: ExportOptimizationStopReason
}

export interface OptimizeCanvasExportOptions {
  format: WorkspaceSettings['exportFormat']
  layoutWidth: number
  layoutHeight: number
  initialPixelRatio: number
  jpegQuality: number
  targetFileSizeEnabled: boolean
  targetFileSizeBytes: number
  minJpegQuality?: number
  minPixelRatio?: number
  maxAttempts?: number
  signal?: AbortSignal
  onProgress?: (progress: ExportOptimizationProgress) => void
  renderCandidate: (pixelRatio: number, signal?: AbortSignal) => Promise<HTMLCanvasElement>
  encodeCandidate?: typeof encodeCanvasToBlob
  releaseCandidate?: (canvas: HTMLCanvasElement) => void
}

interface ExportCandidate {
  blob: Blob
  width: number
  height: number
  pixelRatio: number
  jpegQuality: number | null
  attempt: number
}

const TARGET_LOWER_RATIO = 0.8
const TARGET_UPPER_RATIO = 1.1
const PIXEL_RATIO_SAFETY_FACTOR = 0.95

export function resolveExportPixelRatio(layout: LongImageLayout, settings: WorkspaceSettings) {
  const highQualityRatio = resolveHighQualityExportPixelRatio(layout)

  if (settings.exportScaleMode === 'original') {
    return 1
  }

  if (settings.exportScaleMode === 'compressed') {
    return Math.min(highQualityRatio, 0.75)
  }

  if (settings.exportScaleMode === 'custom') {
    return Math.min(highQualityRatio, settings.exportPixelRatio)
  }

  return highQualityRatio
}

export async function optimizeCanvasExport(options: OptimizeCanvasExportOptions): Promise<ExportOptimizationResult> {
  const encodeCandidate = options.encodeCandidate ?? encodeCanvasToBlob
  const releaseCandidate = options.releaseCandidate ?? releaseCanvas
  const maxAttempts = normalizeInteger(options.maxAttempts, 1, 10, 5)
  const minPixelRatio = normalizeNumber(options.minPixelRatio, 0.1, options.initialPixelRatio, 0.5)
  const minJpegQuality = normalizeNumber(options.minJpegQuality, 0, 1, 0.6)
  const targetBytes = normalizePositiveNumber(options.targetFileSizeBytes)
  const targetEnabled = options.targetFileSizeEnabled && targetBytes > 0
  let pixelRatio = normalizeNumber(options.initialPixelRatio, minPixelRatio, 4, 1)
  let jpegQuality = normalizeNumber(options.jpegQuality, minJpegQuality, 1, 0.92)
  let qualityUpperBound = jpegQuality
  let qualityLowerBound = minJpegQuality
  let bestCandidate: ExportCandidate | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    assertNotAborted(options.signal)
    assertCandidateDimensions(options.layoutWidth, options.layoutHeight, pixelRatio)
    options.onProgress?.({
      attempt,
      maxAttempts,
      pixelRatio,
      jpegQuality: options.format === 'jpg' ? jpegQuality : null,
      message: targetEnabled ? `正在逼近目标体积（${attempt}/${maxAttempts}）` : '正在生成导出文件',
    })

    const canvas = await options.renderCandidate(pixelRatio, options.signal)
    let candidate: ExportCandidate
    try {
      assertNotAborted(options.signal)
      const blob = await encodeCandidate(canvas, {
        format: options.format,
        jpegQuality: options.format === 'jpg' ? jpegQuality : undefined,
      })
      assertNotAborted(options.signal)
      candidate = {
        blob,
        width: canvas.width,
        height: canvas.height,
        pixelRatio,
        jpegQuality: options.format === 'jpg' ? jpegQuality : null,
        attempt,
      }
    } finally {
      releaseCandidate(canvas)
    }

    bestCandidate = chooseBetterCandidate(bestCandidate, candidate, targetEnabled ? targetBytes : null)
    if (!targetEnabled) {
      return toResult(candidate, null, false, 'target-disabled')
    }

    if (isWithinTargetTolerance(candidate.blob.size, targetBytes)) {
      return toResult(candidate, targetBytes, true, 'within-tolerance')
    }

    if (attempt === 1 && candidate.blob.size < targetBytes * TARGET_LOWER_RATIO) {
      return toResult(candidate, targetBytes, false, 'initial-below-target')
    }

    if (options.format === 'jpg' && candidate.blob.size > targetBytes * TARGET_UPPER_RATIO && jpegQuality > minJpegQuality) {
      qualityUpperBound = jpegQuality
      jpegQuality = roundQuality(Math.max(minJpegQuality, jpegQuality * (targetBytes / candidate.blob.size)))
      continue
    }

    if (
      options.format === 'jpg' &&
      candidate.blob.size < targetBytes * TARGET_LOWER_RATIO &&
      jpegQuality < qualityUpperBound
    ) {
      qualityLowerBound = jpegQuality
      const nextQuality = roundQuality((qualityLowerBound + qualityUpperBound) / 2)
      if (nextQuality > jpegQuality) {
        jpegQuality = nextQuality
        continue
      }
    }

    const nextPixelRatio = estimateReducedPixelRatio(pixelRatio, targetBytes, candidate.blob.size, minPixelRatio)
    if (nextPixelRatio >= pixelRatio || pixelRatio <= minPixelRatio) {
      return toResult(bestCandidate, targetBytes, false, 'minimum-pixel-ratio')
    }

    pixelRatio = nextPixelRatio
    if (options.format === 'jpg') {
      jpegQuality = minJpegQuality
      qualityUpperBound = minJpegQuality
      qualityLowerBound = minJpegQuality
    }
  }

  if (!bestCandidate) {
    throw new Error('未能生成可导出的候选图片')
  }

  return toResult(bestCandidate, targetEnabled ? targetBytes : null, false, 'max-attempts', maxAttempts)
}

export function isWithinTargetTolerance(actualBytes: number, targetBytes: number) {
  return actualBytes >= targetBytes * TARGET_LOWER_RATIO && actualBytes <= targetBytes * TARGET_UPPER_RATIO
}

export function estimateReducedPixelRatio(
  currentPixelRatio: number,
  targetBytes: number,
  actualBytes: number,
  minPixelRatio = 0.5,
) {
  if (targetBytes <= 0 || actualBytes <= 0 || actualBytes <= targetBytes) {
    return currentPixelRatio
  }

  const estimatedRatio = currentPixelRatio * Math.sqrt(targetBytes / actualBytes) * PIXEL_RATIO_SAFETY_FACTOR
  return roundPixelRatio(Math.max(minPixelRatio, Math.min(currentPixelRatio, estimatedRatio)))
}

function chooseBetterCandidate(current: ExportCandidate | null, next: ExportCandidate, targetBytes: number | null) {
  if (!current || targetBytes === null) {
    return next
  }

  return candidateScore(next.blob.size, targetBytes) < candidateScore(current.blob.size, targetBytes) ? next : current
}

function candidateScore(actualBytes: number, targetBytes: number) {
  const distance = Math.abs(actualBytes - targetBytes) / targetBytes
  return actualBytes > targetBytes * TARGET_UPPER_RATIO ? 10 + distance : distance
}

function toResult(
  candidate: ExportCandidate,
  targetBytes: number | null,
  withinTolerance: boolean,
  stopReason: ExportOptimizationStopReason,
  attempts = candidate.attempt,
): ExportOptimizationResult {
  return {
    blob: candidate.blob,
    targetBytes,
    actualBytes: candidate.blob.size,
    width: candidate.width,
    height: candidate.height,
    pixelRatio: candidate.pixelRatio,
    jpegQuality: candidate.jpegQuality,
    withinTolerance,
    attempts,
    stopReason,
  }
}

function assertCandidateDimensions(layoutWidth: number, layoutHeight: number, pixelRatio: number) {
  const risk = assessCanvasExportDimensions({
    width: layoutWidth * pixelRatio,
    height: layoutHeight * pixelRatio,
  })
  if (risk.level === 'blocked') {
    throw new Error(risk.message)
  }
}

function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 1
  canvas.height = 1
}

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Export optimization aborted', 'AbortError')
  }
}

function roundPixelRatio(pixelRatio: number) {
  return Math.floor(pixelRatio * 100) / 100
}

function roundQuality(quality: number) {
  return Math.round(quality * 1000) / 1000
}

function normalizePositiveNumber(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0
}

function normalizeNumber(value: number | undefined, minimum: number, maximum: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(minimum, Math.min(maximum, value))
    : Math.max(minimum, Math.min(maximum, fallback))
}

function normalizeInteger(value: number | undefined, minimum: number, maximum: number, fallback: number) {
  return Math.round(normalizeNumber(value, minimum, maximum, fallback))
}
