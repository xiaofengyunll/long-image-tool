import JSZip from 'jszip'
import type { ImageItem, ModuleItem } from '../types/workspace'
import { cleanModuleTitle, compareSortableNames } from './naming'

const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif'])
const unsupportedArchiveExtensions = new Set(['.7z', '.rar', '.tar', '.gz', '.tgz'])

export interface NormalizedAssetFile {
  file: File
  relativePath: string
  rootDepth: number
}

export interface NormalizedAssetBundle {
  assets: NormalizedAssetFile[]
  knownModuleNames: string[]
}

export interface ParsedAssetsResult {
  modules: ModuleItem[]
  totalFiles: number
  imageFiles: number
  ignoredFiles: number
  unsupportedArchives: number
  emptyModules: number
  estimatedPixels: number
}

export interface ParseProgress {
  done: number
  total: number
  message: string
}

export type ProgressReporter = (progress: ParseProgress) => void

const createId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

const getExtension = (name: string) => {
  const dotIndex = name.lastIndexOf('.')
  return dotIndex >= 0 ? name.slice(dotIndex).toLowerCase() : ''
}

const isHiddenOrSystemPath = (path: string) => {
  const segments = path.split('/').filter(Boolean)
  return segments.some((segment) => segment === '__MACOSX' || segment.startsWith('.') || segment === 'Thumbs.db')
}

export const isSupportedImageFile = (file: File | { name: string; type?: string }) =>
  Boolean(file.type?.startsWith('image/')) || imageExtensions.has(getExtension(file.name))

export const isUnsupportedArchiveFile = (file: File | { name: string }) =>
  unsupportedArchiveExtensions.has(getExtension(file.name))

export const isZipFile = (file: File | { name: string; type?: string }) =>
  getExtension(file.name) === '.zip' || file.type === 'application/zip' || file.type === 'application/x-zip-compressed'

export function filesToNormalizedAssets(files: FileList | File[]): NormalizedAssetFile[] {
  return Array.from(files).map((file) => ({
    file,
    relativePath: file.webkitRelativePath || file.name,
    rootDepth: file.webkitRelativePath ? 1 : 0,
  }))
}

export async function zipToNormalizedAssets(file: File, reportProgress?: ProgressReporter): Promise<NormalizedAssetBundle> {
  const zip = await JSZip.loadAsync(file)
  const allEntries = Object.values(zip.files).filter((entry) => !isHiddenOrSystemPath(entry.name))
  const fileEntries = allEntries.filter((entry) => !entry.dir)
  const directoryEntries = allEntries.filter((entry) => entry.dir)
  const rootDepth = inferZipRootDepth(allEntries.map((entry) => entry.name))
  const normalizedAssets: NormalizedAssetFile[] = []
  const knownModuleNames = new Set<string>()

  for (const entry of directoryEntries) {
    const moduleName = getModuleNameFromPath(entry.name, rootDepth, true)
    if (moduleName) {
      knownModuleNames.add(moduleName)
    }
  }

  for (const [index, entry] of fileEntries.entries()) {
    reportProgress?.({
      done: index,
      total: fileEntries.length,
      message: `正在解压 ${entry.name}`,
    })

    const moduleName = getModuleNameFromPath(entry.name, rootDepth, false)
    if (moduleName) {
      knownModuleNames.add(moduleName)
    }

    const blob = await entry.async('blob')
    const name = entry.name.split('/').pop() || entry.name
    normalizedAssets.push({
      file: new File([blob], name, { type: blob.type || guessMimeType(name) }),
      relativePath: entry.name,
      rootDepth,
    })
  }

  reportProgress?.({
    done: fileEntries.length,
    total: fileEntries.length,
    message: 'ZIP 解压完成',
  })

  return {
    assets: normalizedAssets,
    knownModuleNames: Array.from(knownModuleNames),
  }
}

export async function parseAssets(
  assets: NormalizedAssetFile[],
  knownModuleNames: string[] = [],
  reportProgress?: ProgressReporter,
): Promise<ParsedAssetsResult> {
  const moduleBuckets = new Map<string, NormalizedAssetFile[]>()
  const seenModules = new Set(knownModuleNames)
  let ignoredFiles = 0
  let unsupportedArchives = 0

  for (const asset of assets) {
    if (isHiddenOrSystemPath(asset.relativePath)) {
      ignoredFiles += 1
      continue
    }

    const moduleName = getModuleNameFromPath(asset.relativePath, asset.rootDepth, false)
    if (moduleName) {
      seenModules.add(moduleName)
    }

    if (isUnsupportedArchiveFile(asset.file)) {
      unsupportedArchives += 1
      ignoredFiles += 1
      continue
    }

    if (!moduleName || !isSupportedImageFile(asset.file)) {
      ignoredFiles += 1
      continue
    }

    const bucket = moduleBuckets.get(moduleName) ?? []
    bucket.push(asset)
    moduleBuckets.set(moduleName, bucket)
  }

  const totalImages = Array.from(moduleBuckets.values()).reduce((total, files) => total + files.length, 0)
  let decodedImages = 0
  let estimatedPixels = 0
  const modules: ModuleItem[] = []
  const retainedObjectUrls: string[] = []

  try {
    const sortedModuleEntries = Array.from(moduleBuckets.entries()).sort(([firstName], [secondName]) =>
      compareSortableNames(firstName, secondName),
    )

    for (const [moduleIndex, [moduleName, moduleAssets]] of sortedModuleEntries.entries()) {
      const images: ImageItem[] = []
      const sortedModuleAssets = [...moduleAssets].sort((firstAsset, secondAsset) =>
        compareSortableNames(firstAsset.file.name, secondAsset.file.name),
      )

      for (const [imageIndex, asset] of sortedModuleAssets.entries()) {
        const objectUrl = URL.createObjectURL(asset.file)
        let dimensions: { width: number; height: number }
        try {
          dimensions = await readImageDimensions(asset.file, objectUrl)
        } catch (error) {
          URL.revokeObjectURL(objectUrl)
          throw error
        }
        retainedObjectUrls.push(objectUrl)
        decodedImages += 1
        estimatedPixels += dimensions.width * dimensions.height
        reportProgress?.({
          done: decodedImages,
          total: totalImages,
          message: `正在读取图片 ${asset.file.name}`,
        })

        images.push({
          id: createId(),
          order: imageIndex + 1,
          name: asset.file.name,
          relativePath: asset.relativePath,
          file: asset.file,
          objectUrl,
          width: dimensions.width,
          height: dimensions.height,
          size: asset.file.size,
        })
      }

      if (images.length > 0) {
        modules.push({
          id: createId(),
          order: moduleIndex + 1,
          sourceName: moduleName,
          title: cleanModuleTitle(moduleName),
          images,
        })
      }
    }
  } catch (error) {
    for (const objectUrl of retainedObjectUrls) {
      URL.revokeObjectURL(objectUrl)
    }
    throw error
  }

  return {
    modules,
    totalFiles: assets.length,
    imageFiles: totalImages,
    ignoredFiles,
    unsupportedArchives,
    emptyModules: Math.max(seenModules.size - modules.length, 0),
    estimatedPixels,
  }
}

function getModuleNameFromPath(relativePath: string, rootDepth: number, isDirectory: boolean) {
  const normalizedPath = relativePath.replaceAll('\\', '/')
  const segments = normalizedPath.split('/').filter(Boolean)

  const minimumSegments = rootDepth + (isDirectory ? 1 : 2)
  if (segments.length < minimumSegments) {
    return ''
  }

  return segments[rootDepth] || ''
}

function inferZipRootDepth(paths: string[]) {
  const visibleEntries = paths
    .map((path) => {
      const normalizedPath = path.replaceAll('\\', '/')
      return {
        isDirectory: normalizedPath.endsWith('/'),
        segments: normalizedPath.split('/').filter(Boolean),
      }
    })
    .filter((entry) => entry.segments.length > 0)

  if (visibleEntries.length === 0) {
    return 0
  }

  const firstSegment = visibleEntries[0].segments[0]
  const hasCommonFirstSegment = visibleEntries.every((entry) => entry.segments[0] === firstSegment)
  const hasExplicitRootDirectory = paths.some((path) => path.replaceAll('\\', '/') === `${firstSegment}/`)
  const hasNestedModuleDirectory = paths.some((path) => {
    const normalizedPath = path.replaceAll('\\', '/')
    const segments = normalizedPath.split('/').filter(Boolean)
    return normalizedPath.endsWith('/') && segments.length >= 2 && segments[0] === firstSegment
  })
  const fileEntries = visibleEntries.filter((entry) => !entry.isDirectory)
  const hasNestedImageFileUnderCommonRoot = fileEntries.some((entry) => {
    const fileName = entry.segments.at(-1) ?? ''
    return entry.segments[0] === firstSegment && entry.segments.length >= 3 && imageExtensions.has(getExtension(fileName))
  })

  return hasCommonFirstSegment && (hasExplicitRootDirectory || hasNestedModuleDirectory || hasNestedImageFileUnderCommonRoot)
    ? 1
    : 0
}

function guessMimeType(fileName: string) {
  const extension = getExtension(fileName)
  if (extension === '.jpg' || extension === '.jpeg') {
    return 'image/jpeg'
  }
  if (extension === '.png') {
    return 'image/png'
  }
  if (extension === '.webp') {
    return 'image/webp'
  }
  if (extension === '.gif') {
    return 'image/gif'
  }
  if (extension === '.bmp') {
    return 'image/bmp'
  }
  if (extension === '.avif') {
    return 'image/avif'
  }
  return 'application/octet-stream'
}

export async function readImageDimensions(file: File, objectUrl: string) {
  if ('createImageBitmap' in window) {
    try {
      const bitmap = await createImageBitmap(file)
      const dimensions = {
        width: bitmap.width,
        height: bitmap.height,
      }
      bitmap.close()
      return dimensions
    } catch {
      // Fall through to the HTMLImageElement decoder for older or stricter browsers.
    }
  }

  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      resolve({
        width: image.naturalWidth,
        height: image.naturalHeight,
      })
    }
    image.onerror = () => reject(new Error(`无法读取图片尺寸：${file.name}`))
    image.src = objectUrl
  })
}
