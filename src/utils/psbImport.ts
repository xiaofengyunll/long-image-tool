import { invoke } from '@tauri-apps/api/core'
import type {
  ExportPsbLayerImageResult,
  PsbParseErrorDto,
  PsbParseResult,
} from '../types/psb'

export class PsbImportError extends Error {
  dto: PsbParseErrorDto | null

  constructor(message: string, dto: PsbParseErrorDto | null = null) {
    super(message)
    this.name = 'PsbImportError'
    this.dto = dto
  }
}

export function isTauriDesktopRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export async function selectPsbFile(): Promise<string | null> {
  if (!isTauriDesktopRuntime()) {
    throw new PsbImportError('PSB/PSD 结构解析需要在桌面端使用')
  }

  try {
    return await invoke<string | null>('select_psb_file')
  } catch (error) {
    throw new PsbImportError(errorMessage(error, 'PSB/PSD 文件选择失败'))
  }
}

export async function parsePsb(path: string): Promise<PsbParseResult> {
  const input = path.trim()
  if (!input) {
    throw new PsbImportError('请选择 PSB/PSD 文件后再解析')
  }

  try {
    return await invoke<PsbParseResult>('parse_psb', { input })
  } catch (error) {
    throw normalizePsbImportError(error)
  }
}

export async function exportPsbLayerImage(
  path: string,
  layerId: string,
): Promise<ExportPsbLayerImageResult> {
  const inputPath = path.trim()
  const inputLayerId = layerId.trim()
  if (!inputPath) {
    throw new PsbImportError('请选择 PSB/PSD 文件后再导出图层图片')
  }
  if (!inputLayerId) {
    throw new PsbImportError('请选择要导出的 PSB 图层')
  }

  try {
    return await invoke<ExportPsbLayerImageResult>('export_psb_layer_image', {
      input: {
        path: inputPath,
        layerId: inputLayerId,
        format: 'png',
      },
    })
  } catch (error) {
    throw normalizePsbImportError(error)
  }
}

export function normalizePsbImportError(error: unknown): PsbImportError {
  if (error instanceof PsbImportError) {
    return error
  }

  if (isPsbParseErrorDto(error)) {
    return new PsbImportError(formatPsbParseError(error), error)
  }

  if (error instanceof Error) {
    return new PsbImportError(error.message || 'PSB/PSD 解析失败')
  }

  if (typeof error === 'string') {
    return new PsbImportError(error)
  }

  return new PsbImportError('PSB/PSD 解析失败')
}

export function formatPsbParseError(error: PsbParseErrorDto) {
  return `${error.code} / ${error.section} / offset ${error.offset}: ${error.message}`
}

function isPsbParseErrorDto(error: unknown): error is PsbParseErrorDto {
  if (!error || typeof error !== 'object') {
    return false
  }

  const candidate = error as Partial<PsbParseErrorDto>
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.section === 'string' &&
    typeof candidate.offset === 'number' &&
    typeof candidate.message === 'string'
  )
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) {
    return error.message
  }
  return typeof error === 'string' && error ? error : fallback
}
