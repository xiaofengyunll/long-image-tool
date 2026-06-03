import JSZip from 'jszip'
import type { ImageItem, ModuleItem } from '../types/workspace'
import { cleanModuleTitle, compareSortableNames } from './naming'

const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif'])
const archiveFormatExtensions = {
  zip: ['.zip'],
  tar: ['.tar'],
  'tar.gz': ['.tar.gz'],
  tgz: ['.tgz'],
  rar: ['.rar'],
  '7z': ['.7z'],
} as const
const archiveFormatLabels = {
  zip: 'ZIP',
  tar: 'TAR',
  'tar.gz': 'TAR.GZ',
  tgz: 'TGZ',
  rar: 'RAR',
  '7z': '7Z',
} as const
const archiveFormatAcceptValues = {
  zip: ['.zip', 'application/zip', 'application/x-zip-compressed'],
  tar: ['.tar'],
  'tar.gz': ['.tar.gz'],
  tgz: ['.tgz'],
  rar: ['.rar'],
  '7z': ['.7z'],
} as const
export type ArchiveFormat = keyof typeof archiveFormatExtensions

const allArchiveExtensions = new Set([...Object.values(archiveFormatExtensions).flat(), '.gz'])
export const supportedArchiveFormats = parseSupportedArchiveFormats(import.meta.env.VITE_SUPPORTED_ARCHIVE_FORMATS)
export const supportedArchiveAccept = supportedArchiveFormats
  .flatMap((format) => archiveFormatAcceptValues[format])
  .join(',')
let isLibarchiveInitialized = false
let libarchiveArchiveClass: LibarchiveArchiveClass | null = null
let libarchiveWasmUrl: string | null = null
let libarchiveWorkerSource: string | null = null
let libarchiveWorkerObjectUrl: string | null = null

type LibarchiveArchiveClass = typeof import('libarchive.js').Archive
type LibarchiveReader = Awaited<ReturnType<typeof import('libarchive.js').Archive.open>>

interface LibarchiveEntry {
  path: string
  type: string
  fileName: string
}

interface LibarchiveReaderClientAccess {
  client: {
    listFiles: () => Promise<LibarchiveEntry[]>
  }
}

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

function parseSupportedArchiveFormats(value: string | undefined): ArchiveFormat[] {
  const configuredFormats = String(value || 'zip')
    .split(/[,\s|;]+/)
    .map((token) => normalizeArchiveFormatToken(token))
    .filter((format): format is ArchiveFormat => Boolean(format))

  return configuredFormats.length > 0 ? Array.from(new Set(configuredFormats)) : ['zip']
}

function normalizeArchiveFormatToken(token: string): ArchiveFormat | null {
  const normalizedToken = token.trim().toLowerCase().replace(/^\./, '')
  if (!normalizedToken) {
    return null
  }

  if (normalizedToken === 'tar.gz' || normalizedToken === 'tgz') {
    return normalizedToken
  }

  if (normalizedToken === 'zip' || normalizedToken === 'tar' || normalizedToken === 'rar' || normalizedToken === '7z') {
    return normalizedToken
  }

  return null
}

function getArchiveFormat(file: File | { name: string; type?: string }): ArchiveFormat | null {
  const lowerName = file.name.toLowerCase()
  if (isZipFile(file)) {
    return 'zip'
  }
  if (lowerName.endsWith('.tar.gz')) {
    return 'tar.gz'
  }
  if (lowerName.endsWith('.tgz')) {
    return 'tgz'
  }

  const extension = getExtension(file.name)
  if (extension === '.tar') {
    return 'tar'
  }
  if (extension === '.rar') {
    return 'rar'
  }
  if (extension === '.7z') {
    return '7z'
  }

  return null
}

const isHiddenOrSystemPath = (path: string) => {
  const segments = path.split('/').filter(Boolean)
  return segments.some((segment) => segment === '__MACOSX' || segment.startsWith('.') || segment === 'Thumbs.db')
}

export const isSupportedImageFile = (file: File | { name: string; type?: string }) =>
  Boolean(file.type?.startsWith('image/')) || imageExtensions.has(getExtension(file.name))

export const isZipFile = (file: File | { name: string; type?: string }) =>
  getExtension(file.name) === '.zip' || file.type === 'application/zip' || file.type === 'application/x-zip-compressed'

export const isSupportedArchiveFile = (file: File | { name: string; type?: string }) => {
  const archiveFormat = getArchiveFormat(file)
  return Boolean(archiveFormat && supportedArchiveFormats.includes(archiveFormat))
}

export const isArchiveLikeFile = (file: File | { name: string; type?: string }) => {
  return Boolean(getArchiveFormat(file)) || allArchiveExtensions.has(getExtension(file.name))
}

export const getUnsupportedArchiveMessage = (file: File | { name: string; type?: string }) =>
  getExtension(file.name) === '.gz' && !file.name.toLowerCase().endsWith('.tar.gz')
    ? `${file.name} 是单文件 GZIP，当前不支持单文件 GZIP 素材包`
    : getArchiveFormat(file)
      ? `${file.name} 是 ${getArchiveFormatLabel(file)} 格式，当前仅开放 ${getSupportedArchiveFormatLabel()} 格式，请转换后重试`
      : `${file.name} 不是支持的素材压缩包`

export const getArchiveFormatLabel = (file: File | { name: string; type?: string }) => {
  const archiveFormat = getArchiveFormat(file)
  return archiveFormat ? archiveFormatLabels[archiveFormat] : '压缩包'
}

export const getSupportedArchiveFormatLabel = () =>
  supportedArchiveFormats.map((format) => archiveFormatLabels[format]).join(' / ')

export function filesToNormalizedAssets(files: FileList | File[]): NormalizedAssetFile[] {
  return Array.from(files).map((file) => ({
    file,
    relativePath: file.webkitRelativePath || file.name,
    rootDepth: file.webkitRelativePath ? 1 : 0,
  }))
}

export async function parseArchiveToNormalizedAssets(
  file: File,
  reportProgress?: ProgressReporter,
): Promise<NormalizedAssetBundle> {
  if (!isSupportedArchiveFile(file)) {
    throw new Error(getUnsupportedArchiveMessage(file))
  }

  if (isZipFile(file)) {
    return zipToNormalizedAssets(file, reportProgress)
  }

  return libarchiveToNormalizedAssets(file, reportProgress)
}

export async function zipToNormalizedAssets(file: File, reportProgress?: ProgressReporter): Promise<NormalizedAssetBundle> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const allEntries = Object.values(zip.files).filter((entry) => !isHiddenOrSystemPath(entry.name))
  const fileEntries = allEntries.filter((entry) => !entry.dir)
  const directoryEntries = allEntries.filter((entry) => entry.dir)
  const rootDepth = inferArchiveRootDepth(allEntries.map((entry) => entry.name))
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

async function libarchiveToNormalizedAssets(
  file: File,
  reportProgress?: ProgressReporter,
): Promise<NormalizedAssetBundle> {
  let archive: LibarchiveReader | null = null

  reportProgress?.({
    done: 0,
    total: 1,
    message: `正在读取 ${getArchiveFormatLabel(file)} 压缩包`,
  })

  try {
    const Libarchive = await getLibarchiveArchiveClass()
    archive = await Libarchive.open(file)

    if ((await archive.hasEncryptedData()) === true) {
      throw new Error(`${file.name} 是加密压缩包，当前不支持导入加密素材包`)
    }

    const listedEntries = await listLibarchiveEntries(archive)
    const listedPaths = listedEntries.map((entry) => normalizeArchivePath(entry.path, entry.fileName))
    const rootDepth = inferArchiveRootDepth(
      listedEntries.map((entry) => normalizeArchivePath(entry.path, entry.fileName, isLibarchiveDirectoryEntry(entry))),
    )
    const knownModuleNames = new Set<string>()

    for (const entry of listedEntries) {
      const isDirectory = isLibarchiveDirectoryEntry(entry)
      const moduleName = getModuleNameFromPath(
        normalizeArchivePath(entry.path, entry.fileName, isDirectory),
        rootDepth,
        isDirectory,
      )
      if (moduleName) {
        knownModuleNames.add(moduleName)
      }
    }

    reportProgress?.({
      done: 0,
      total: listedPaths.length,
      message: `正在解压 ${getArchiveFormatLabel(file)} 压缩包`,
    })

    const extractedFilesObject = await archive.extractFiles()
    const extractedEntries = flattenExtractedFiles(extractedFilesObject)
    const normalizedAssets: NormalizedAssetFile[] = []

    for (const [index, entry] of extractedEntries.entries()) {
      const relativePath = normalizeArchivePath(entry.path, entry.file.name)
      const name = relativePath.split('/').pop() || entry.file.name
      const normalizedFile = new File([entry.file], name, {
        type: entry.file.type || guessMimeType(name),
        lastModified: entry.file.lastModified,
      })

      reportProgress?.({
        done: index,
        total: extractedEntries.length,
        message: `正在解压 ${relativePath}`,
      })

      const moduleName = getModuleNameFromPath(relativePath, rootDepth, false)
      if (moduleName) {
        knownModuleNames.add(moduleName)
      }

      normalizedAssets.push({
        file: normalizedFile,
        relativePath,
        rootDepth,
      })
    }

    reportProgress?.({
      done: extractedEntries.length,
      total: extractedEntries.length,
      message: `${getArchiveFormatLabel(file)} 解压完成`,
    })

    return {
      assets: normalizedAssets,
      knownModuleNames: Array.from(knownModuleNames),
    }
  } catch (error) {
    throw normalizeArchiveError(error, file)
  } finally {
    await archive?.close()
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

    if (isArchiveLikeFile(asset.file)) {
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

function inferArchiveRootDepth(paths: string[]) {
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

async function getLibarchiveArchiveClass() {
  if (!libarchiveArchiveClass || !libarchiveWasmUrl || !libarchiveWorkerSource) {
    const [libarchiveModule, wasmAsset, workerAsset] = await Promise.all([
      import('libarchive.js'),
      import('libarchive.js/dist/libarchive.wasm?url'),
      import('libarchive.js/dist/worker-bundle.js?raw'),
    ])
    libarchiveArchiveClass = libarchiveModule.Archive
    libarchiveWasmUrl = wasmAsset.default
    libarchiveWorkerSource = workerAsset.default
  }

  if (isLibarchiveInitialized) {
    return libarchiveArchiveClass
  }

  libarchiveArchiveClass.init({
    getWorker: () => new Worker(getLibarchiveWorkerObjectUrl(), { type: 'module' }),
  })
  isLibarchiveInitialized = true

  return libarchiveArchiveClass
}

function getLibarchiveWorkerObjectUrl() {
  if (!libarchiveWorkerObjectUrl) {
    const workerSource = createLibarchiveWorkerSource()
    libarchiveWorkerObjectUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
  }

  return libarchiveWorkerObjectUrl
}

function createLibarchiveWorkerSource() {
  if (!libarchiveWasmUrl || !libarchiveWorkerSource) {
    throw new Error('libarchive 资源未初始化')
  }

  const wasmBase64 = getDataUrlBase64(libarchiveWasmUrl)
  if (wasmBase64) {
    const workerSourceWithBinary = libarchiveWorkerSource.replace(
      'k(new S).then(',
      `k(Object.assign(new S(),{wasmBinary:Uint8Array.from(atob(${JSON.stringify(
        wasmBase64,
      )}),char=>char.charCodeAt(0))})).then(`,
    )
    if (workerSourceWithBinary !== libarchiveWorkerSource) {
      return workerSourceWithBinary
    }
  }

  return libarchiveWorkerSource.replaceAll(
    'new URL("libarchive.wasm",import.meta.url).href',
    JSON.stringify(normalizeLibarchiveWasmUrl(libarchiveWasmUrl)),
  )
}

function getDataUrlBase64(url: string) {
  return /^data:[^,]+;base64,(.+)$/.exec(url)?.[1] ?? ''
}

function normalizeLibarchiveWasmUrl(url: string) {
  return url.replace(/^data:application\/wasm;base64,/, 'data:application/octet-stream;base64,')
}

async function listLibarchiveEntries(archive: LibarchiveReader) {
  // libarchive.js public file-list APIs flatten directories away. We use the
  // internal worker client here only to preserve empty module folders.
  const archiveWithClient = archive as unknown as LibarchiveReaderClientAccess
  return archiveWithClient.client.listFiles()
}

function isLibarchiveDirectoryEntry(entry: LibarchiveEntry) {
  return entry.type === 'DIR' || entry.type === 'DIRECTORY'
}

function flattenExtractedFiles(value: unknown, parentPath = ''): Array<{ path: string; file: File }> {
  if (value instanceof File) {
    return [{ path: parentPath || value.name, file: value }]
  }

  if (!value || typeof value !== 'object') {
    return []
  }

  const entries: Array<{ path: string; file: File }> = []
  for (const [name, childValue] of Object.entries(value)) {
    const nextPath = parentPath ? `${parentPath}/${name}` : name
    entries.push(...flattenExtractedFiles(childValue, nextPath))
  }

  return entries
}

function normalizeArchivePath(path: string, fileName = '', isDirectory = false) {
  const normalizedPath = path.replaceAll('\\', '/').replace(/^\/+/, '')
  if (isDirectory) {
    return normalizedPath.endsWith('/') ? normalizedPath : `${normalizedPath}/`
  }

  if (!fileName || normalizedPath.endsWith(fileName)) {
    return normalizedPath
  }

  return `${normalizedPath.replace(/\/+$/, '')}/${fileName}`.replace(/^\/+/, '')
}

function normalizeArchiveError(error: unknown, file: File) {
  if (error instanceof Error && error.message) {
    if (/password|encrypted/i.test(error.message)) {
      return new Error(`${file.name} 是加密压缩包，当前不支持导入加密素材包`)
    }

    return new Error(`${getArchiveFormatLabel(file)} 压缩包解析失败：${error.message}`)
  }

  return new Error(`${getArchiveFormatLabel(file)} 压缩包解析失败，请确认文件未损坏且不是分卷压缩包`)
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
  if ('createImageBitmap' in globalThis) {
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
