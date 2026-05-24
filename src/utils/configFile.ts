import type { ConfigImagePayload, TemplateImage, WorkspaceConfigFile } from '../types/workspace'

export async function templateImageToConfigPayload(image: TemplateImage): Promise<ConfigImagePayload> {
  const response = await fetch(image.objectUrl)
  const blob = await response.blob()

  return {
    name: image.name,
    type: image.type || blob.type || 'application/octet-stream',
    size: blob.size || image.size,
    width: image.width,
    height: image.height,
    dataUrl: await blobToDataUrl(blob),
  }
}

export async function configPayloadToTemplateImage(payload: ConfigImagePayload): Promise<TemplateImage> {
  if (!payload.dataUrl.startsWith('data:')) {
    throw new Error(`配置文件中的图片 ${payload.name || ''} 数据无效`)
  }

  const blob = dataUrlToBlob(payload.dataUrl, payload.type)
  const dimensions =
    payload.width > 0 && payload.height > 0
      ? { width: payload.width, height: payload.height }
      : await readDataUrlImageDimensions(payload.dataUrl, payload.name)

  return {
    name: payload.name || 'template-image',
    type: payload.type || blob.type || 'application/octet-stream',
    size: blob.size || payload.size || 0,
    width: dimensions.width,
    height: dimensions.height,
    objectUrl: URL.createObjectURL(blob),
  }
}

export async function readWorkspaceConfigFile(file: File): Promise<WorkspaceConfigFile> {
  const text = await file.text()
  const parsedConfig = JSON.parse(text) as Partial<WorkspaceConfigFile>

  if (parsedConfig.version !== 1) {
    throw new Error('配置文件版本不受支持')
  }

  if (!parsedConfig.headerImage || !parsedConfig.footerImage || !parsedConfig.settings) {
    throw new Error('配置文件缺少头图、尾图或样式配置')
  }

  return parsedConfig as WorkspaceConfigFile
}

export function downloadWorkspaceConfigFile(config: WorkspaceConfigFile, fileName: string) {
  const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')

  try {
    link.href = objectUrl
    link.download = ensureFileExtension(fileName, 'json', 'long-image-config')
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
  }
}

export function ensureFileExtension(fileName: string, extension: string, fallbackName: string) {
  const sanitizedName = sanitizeFileName(fileName) || fallbackName
  const normalizedExtension = extension.toLowerCase()
  const lowerName = sanitizedName.toLowerCase()

  return lowerName.endsWith(`.${normalizedExtension}`) ? sanitizedName : `${sanitizedName}.${normalizedExtension}`
}

export function sanitizeFileName(fileName: string) {
  return fileName
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('图片转配置数据失败'))
    reader.readAsDataURL(blob)
  })
}

function dataUrlToBlob(dataUrl: string, fallbackType: string) {
  const [metadata, base64Data] = dataUrl.split(',')
  if (!metadata || !base64Data) {
    throw new Error('配置文件中的图片数据格式无效')
  }

  const mimeType = metadata.match(/^data:([^;]+);base64$/)?.[1] || fallbackType || 'application/octet-stream'
  const binary = window.atob(base64Data)
  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }

  return new Blob([bytes], { type: mimeType })
}

function readDataUrlImageDimensions(dataUrl: string, fileName: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      resolve({
        width: image.naturalWidth,
        height: image.naturalHeight,
      })
    }
    image.onerror = () => reject(new Error(`无法读取配置图片尺寸：${fileName || '未命名图片'}`))
    image.src = dataUrl
  })
}
