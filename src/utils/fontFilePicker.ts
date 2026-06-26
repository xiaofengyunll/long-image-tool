import { invoke } from '@tauri-apps/api/core'
import { isTauriDesktopRuntime } from './psbImport'

interface ReadFontFileResult {
  fileName: string
  base64: string
}

export async function selectDesktopFontFile(): Promise<File | null> {
  if (!isTauriDesktopRuntime()) {
    throw new Error('原生字体文件选择仅支持桌面端')
  }

  try {
    const result = await invoke<ReadFontFileResult | null>('select_font_file')
    if (!result) {
      return null
    }
    return new File([decodeBase64(result.base64)], result.fileName)
  } catch (error) {
    throw new Error(errorMessage(error, '字体文件读取失败'), { cause: error })
  }
}

function decodeBase64(encoded: string) {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) {
    return error.message
  }
  return typeof error === 'string' && error ? error : fallback
}
