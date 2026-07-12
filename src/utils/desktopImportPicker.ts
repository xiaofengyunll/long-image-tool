import { invoke } from '@tauri-apps/api/core'
import type { ImportSlot } from '../types/workspace'
import { isTauriDesktopRuntime } from './psbImport'

interface SelectedImportFile {
  fileName: string
  mimeType: string
  relativePath: string
  base64: string
}

interface SelectedImportFilesResult {
  files: SelectedImportFile[]
}

export async function selectDesktopImportFiles(slot: ImportSlot): Promise<File[] | null> {
  if (!isTauriDesktopRuntime()) {
    throw new Error('原生导入文件选择仅支持桌面端')
  }

  try {
    const result = await invoke<SelectedImportFilesResult | null>('select_import_files', {
      input: { slot },
    })
    if (!result) {
      return null
    }
    return result.files.map(importFileToFile)
  } catch (error) {
    throw new Error(errorMessage(error, '导入文件选择失败'), { cause: error })
  }
}

function importFileToFile(importFile: SelectedImportFile) {
  const file = new File([decodeBase64(importFile.base64)], importFile.fileName, {
    type: importFile.mimeType || guessMimeType(importFile.fileName),
  })

  if (importFile.relativePath && importFile.relativePath !== importFile.fileName) {
    Object.defineProperty(file, 'webkitRelativePath', {
      value: importFile.relativePath,
      configurable: true,
    })
  }

  return file
}

function decodeBase64(encoded: string) {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function guessMimeType(fileName: string) {
  const extension = fileName.toLowerCase().slice(fileName.lastIndexOf('.'))
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg'
  if (extension === '.png') return 'image/png'
  if (extension === '.webp') return 'image/webp'
  if (extension === '.gif') return 'image/gif'
  if (extension === '.bmp') return 'image/bmp'
  if (extension === '.avif') return 'image/avif'
  if (extension === '.zip') return 'application/zip'
  if (extension === '.json') return 'application/json'
  return 'application/octet-stream'
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) {
    return error.message
  }
  return typeof error === 'string' && error ? error : fallback
}
