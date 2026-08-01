import type {
  DecorationImage,
  ImageCropRect,
  ImageItem,
  ImageRowLayout,
  LayoutRect,
  LongImageLayout,
  ModuleItem,
  ModuleLayout,
  TemplateImage,
  TemplateImageLayout,
  TemplateExportRegion,
  WorkspaceSettings,
} from '../types/workspace'
import type { TextBox } from '../types/textBox'
import type { PlacedShapeElement } from '../types/shape'

export interface ComputeLongImageLayoutInput {
  settings: WorkspaceSettings
  modules: ModuleItem[]
  headerImage: TemplateImage | null
  footerImage: TemplateImage | null
  decorationImage: DecorationImage | null
  textBoxes?: TextBox[]
  placedShapes?: PlacedShapeElement[]
}

const MIN_COLUMNS = 1
const DECORATION_INSET = 8
const MAX_TRANSITION_HEIGHT = 240
const MAX_HEADER_BLEND_HEIGHT = 20

export function computeCanvasWidth(settings: WorkspaceSettings) {
  const columns = normalizeColumns(settings.columns)
  const imageGap = normalizeNumber(settings.imageGap)
  const moduleBorderWidth = getEffectiveModuleBorderWidth(settings)

  return (
    normalizeNumber(settings.padding.left) +
    normalizeNumber(settings.padding.right) +
    moduleBorderWidth * 2 +
    normalizeNumber(settings.modulePadding.left) +
    normalizeNumber(settings.modulePadding.right) +
    columns * normalizeNumber(settings.imageWidth) +
    (columns - 1) * imageGap
  )
}

export function computeLongImageLayout({
  settings,
  modules,
  headerImage,
  footerImage,
  decorationImage,
  textBoxes = [],
  placedShapes = [],
}: ComputeLongImageLayoutInput): LongImageLayout {
  const width = computeCanvasWidth(settings)
  const header = computeTemplateLayout('header', headerImage, width, 0)
  const hasModules = modules.length > 0
  const spacerHeight = header ? normalizeNumber(settings.headerModuleSpacerHeight) : 0
  const headerModuleSpacer =
    header && spacerHeight > 0
      ? {
          x: 0,
          y: header.rect.y + header.rect.height,
          width,
          height: spacerHeight,
        }
      : null
  const headerTransitionRect = computeHeaderBlendRect(
    header,
    settings.headerTransitionEnabled,
    settings.headerTransitionHeight,
  )
  const headerTransitionTarget = headerTransitionRect
    ? resolveHeaderTransitionTarget(headerModuleSpacer, hasModules)
    : null
  const bodyStartY =
    (header?.rect.height ?? 0) +
    spacerHeight +
    (header && hasModules ? normalizeNumber(settings.headerModuleGap) : 0)
  const bodyLayout = computeBodyLayout(settings, modules, decorationImage, width, bodyStartY)
  const footerAreaY = bodyLayout.nextY + (footerImage && hasModules ? normalizeNumber(settings.moduleFooterGap) : 0)
  // Keep existing footer top padding before the transition so the transition remains adjacent to the footer image.
  const footerTransitionRect = computeTransitionRect(
    footerImage,
    settings.footerTransitionEnabled,
    settings.footerTransitionHeight,
    footerAreaY + (footerImage ? normalizeNumber(settings.footerPadding.top) : 0),
    width,
  )
  const footer = computeFooterLayout(
    footerImage,
    width,
    footerAreaY + (footerTransitionRect?.height ?? 0),
    settings.footerPadding,
    settings.footerImageScale,
  )
  const height = footer ? footer.rect.y + footer.rect.height + normalizeNumber(settings.footerPadding.bottom) : footerAreaY
  const footerAreaRect = footer
    ? {
        x: 0,
        y: footerTransitionRect ? footerTransitionRect.y + footerTransitionRect.height : footerAreaY,
        width,
        height: height - (footerTransitionRect ? footerTransitionRect.y + footerTransitionRect.height : footerAreaY),
      }
    : null
  const imageCount = modules.reduce((total, moduleItem) => total + moduleItem.images.length, 0)
  const templateExportRegions = computeTemplateExportRegions(header, headerModuleSpacer, footer, footerAreaRect)

  return {
    width,
    height,
    backgroundRect: {
      x: 0,
      y: 0,
      width,
      height,
    },
    bodyRect: {
      x: 0,
      y: bodyStartY,
      width,
      height: bodyLayout.nextY - bodyStartY,
    },
    header,
    headerTransitionRect,
    headerTransitionTarget,
    headerModuleSpacer,
    footer,
    footerAreaRect,
    footerTransitionRect,
    modules: bodyLayout.modules,
    textBoxes,
    placedShapes,
    templateExportRegions,
    stats: {
      moduleCount: modules.length,
      imageCount,
      rowCount: bodyLayout.modules.reduce((total, moduleLayout) => total + moduleLayout.rows.length, 0),
    },
  }
}

function computeTemplateExportRegions(
  header: TemplateImageLayout | null,
  headerModuleSpacer: LayoutRect | null,
  footer: TemplateImageLayout | null,
  footerAreaRect: LayoutRect | null,
): TemplateExportRegion[] {
  const regions: TemplateExportRegion[] = []
  if (header) {
    const headerExportRect = headerModuleSpacer
      ? {
          x: Math.min(header.rect.x, headerModuleSpacer.x),
          y: Math.min(header.rect.y, headerModuleSpacer.y),
          width: Math.max(header.rect.x + header.rect.width, headerModuleSpacer.x + headerModuleSpacer.width) -
            Math.min(header.rect.x, headerModuleSpacer.x),
          height: Math.max(header.rect.y + header.rect.height, headerModuleSpacer.y + headerModuleSpacer.height) -
            Math.min(header.rect.y, headerModuleSpacer.y),
        }
      : header.rect
    regions.push({
      type: 'header',
      rect: headerExportRect,
      coordinateSpace: 'header',
    })
  }
  const footerRect = footerAreaRect ?? footer?.rect ?? null
  if (footerRect) {
    regions.push({
      type: 'footer',
      rect: footerRect,
      coordinateSpace: 'footer',
    })
  }
  return regions
}

function resolveHeaderTransitionTarget(headerModuleSpacer: LayoutRect | null, hasModules: boolean) {
  if (headerModuleSpacer) {
    return 'headerModuleSpacer' as const
  }

  return hasModules ? 'module' as const : 'headerOnly' as const
}

function computeHeaderBlendRect(
  header: TemplateImageLayout | null,
  enabled: boolean,
  requestedHeight: number,
): LayoutRect | null {
  if (!header || !enabled) {
    return null
  }

  const height = Math.min(
    normalizeNumber(requestedHeight),
    MAX_HEADER_BLEND_HEIGHT,
    header.rect.height,
  )
  if (height <= 0 || header.rect.width <= 0) {
    return null
  }

  return {
    x: header.rect.x,
    y: header.rect.y + header.rect.height - height,
    width: header.rect.width,
    height,
  }
}

function computeTransitionRect(
  template: TemplateImageLayout | TemplateImage | null,
  enabled: boolean,
  requestedHeight: number,
  y: number,
  width: number,
): LayoutRect | null {
  const height = Math.min(normalizeNumber(requestedHeight), MAX_TRANSITION_HEIGHT)
  if (!template || !enabled || height <= 0 || width <= 0) {
    return null
  }

  return { x: 0, y, width, height }
}

function computeTemplateLayout(
  type: 'header' | 'footer',
  image: TemplateImage | null,
  width: number,
  y: number,
): TemplateImageLayout | null {
  if (!image) {
    return null
  }

  return {
    type,
    image,
    rect: {
      x: 0,
      y,
      width,
      height: scaleHeight(image.width, image.height, width),
    },
    scale: width / image.width,
  }
}

function computeFooterLayout(
  image: TemplateImage | null,
  width: number,
  y: number,
  padding: WorkspaceSettings['footerPadding'],
  footerImageScale: number,
): TemplateImageLayout | null {
  if (!image) {
    return null
  }

  const left = Math.min(normalizeNumber(padding.left), Math.max(0, width - 1))
  const right = Math.min(normalizeNumber(padding.right), Math.max(0, width - left - 1))
  const availableWidth = Math.max(1, width - left - right)
  const footerScale = normalizeNumber(footerImageScale) || 1
  const scaledWidth = image.width * footerScale
  const scaledHeight = image.height * footerScale
  const fitScale = Math.min(1, availableWidth / scaledWidth)
  const displayWidth = scaledWidth * fitScale
  const displayHeight = scaledHeight * fitScale

  return {
    type: 'footer',
    image,
    rect: {
      x: left + Math.max(0, (availableWidth - displayWidth) / 2),
      y: y + normalizeNumber(padding.top),
      width: displayWidth,
      height: displayHeight,
    },
    scale: image.width > 0 ? displayWidth / image.width : 0,
  }
}

function computeBodyLayout(
  settings: WorkspaceSettings,
  modules: ModuleItem[],
  decorationImage: DecorationImage | null,
  canvasWidth: number,
  startY: number,
) {
  const moduleLayouts: ModuleLayout[] = []
  const pageLeft = normalizeNumber(settings.padding.left)
  const pageRight = normalizeNumber(settings.padding.right)
  const moduleGap = normalizeNumber(settings.moduleGap)
  const moduleWidth = canvasWidth - pageLeft - pageRight
  let cursorY = startY

  for (const [moduleIndex, moduleItem] of modules.entries()) {
    if (moduleIndex > 0) {
      cursorY += moduleGap
    }

    const moduleLayout = computeModuleLayout(settings, moduleItem, decorationImage, {
      x: pageLeft,
      y: cursorY,
      width: moduleWidth,
      height: 0,
    })
    moduleLayouts.push(moduleLayout)
    cursorY += moduleLayout.rect.height
  }

  return {
    modules: moduleLayouts,
    nextY: cursorY,
  }
}

function computeModuleLayout(
  settings: WorkspaceSettings,
  moduleItem: ModuleItem,
  decorationImage: DecorationImage | null,
  baseRect: LayoutRect,
): ModuleLayout {
  const padding = settings.modulePadding
  const imageGap = normalizeNumber(settings.imageGap)
  const moduleBorderWidth = getEffectiveModuleBorderWidth(settings)
  const contentX = baseRect.x + moduleBorderWidth + normalizeNumber(padding.left)
  const contentY = baseRect.y + moduleBorderWidth + normalizeNumber(padding.top)
  const contentWidth = Math.max(
    0,
    baseRect.width -
      moduleBorderWidth * 2 -
      normalizeNumber(padding.left) -
      normalizeNumber(padding.right),
  )
  const titleHeight = normalizeNumber(settings.titleHeight)
  const titleRect = {
    x: contentX,
    y: contentY,
    width: contentWidth,
    height: titleHeight,
  }
  const imageGridY = titleRect.y + titleRect.height + (moduleItem.images.length > 0 ? imageGap : 0)
  const rows = computeImageRows(settings, moduleItem.images, contentX, imageGridY, contentWidth)
  const imageGridHeight = rows.length === 0 ? 0 : rows.at(-1)!.rect.y + rows.at(-1)!.rect.height - imageGridY
  const imageGridRect = {
    x: contentX,
    y: imageGridY,
    width: contentWidth,
    height: imageGridHeight,
  }
  const contentHeight = titleHeight + (rows.length > 0 ? imageGap + imageGridHeight : 0)
  const rect = {
    ...baseRect,
    height:
      moduleBorderWidth * 2 +
      normalizeNumber(padding.top) +
      contentHeight +
      normalizeNumber(padding.bottom),
  }
  const contentRect = {
    x: contentX,
    y: contentY,
    width: contentWidth,
    height: contentHeight,
  }

  return {
    module: moduleItem,
    rect,
    contentRect,
    titleRect,
    decorationRect: decorationImage ? { image: decorationImage, rect: computeContainRect(decorationImage, insetRect(titleRect)) } : null,
    imageGridRect,
    rows,
  }
}

function computeImageRows(
  settings: WorkspaceSettings,
  images: ImageItem[],
  x: number,
  y: number,
  contentWidth: number,
): ImageRowLayout[] {
  const rows: ImageRowLayout[] = []
  const columns = normalizeColumns(settings.columns)
  const imageGap = normalizeNumber(settings.imageGap)
  const fullRowWidth = columns * normalizeNumber(settings.imageWidth) + (columns - 1) * imageGap

  for (let rowStartIndex = 0; rowStartIndex < images.length; rowStartIndex += columns) {
    const rowImages = images.slice(rowStartIndex, rowStartIndex + columns)
    const rowNumber = rows.length + 1
    const isLastIncompleteRow = rowStartIndex + columns >= images.length && rowImages.length < columns
    const rowImageWidth = isLastIncompleteRow
      ? Math.max(0, (fullRowWidth - (rowImages.length - 1) * imageGap) / rowImages.length)
      : normalizeNumber(settings.imageWidth)
    const rowWidth = normalizeLayoutNumber(rowImages.length * rowImageWidth + Math.max(0, rowImages.length - 1) * imageGap)
    const rowX = normalizeLayoutNumber(x + Math.max(0, (contentWidth - rowWidth) / 2))
    const cropHeight = normalizeNumber(settings.imageHeight)
    const rowY = normalizeLayoutNumber(rows.length === 0 ? y : rows.at(-1)!.rect.y + rows.at(-1)!.rect.height + imageGap)

    rows.push({
      rowNumber,
      rect: {
        x: rowX,
        y: rowY,
        width: rowWidth,
        height: cropHeight,
      },
      cropHeight,
      rowHeight: cropHeight,
      imageWidth: rowImageWidth,
      isLastIncompleteRow,
      appliedCropRatio: null,
      images: rowImages.map((image, imageIndex) => {
        const rect = {
          x: normalizeLayoutNumber(rowX + imageIndex * (rowImageWidth + imageGap)),
          y: rowY,
          width: normalizeLayoutNumber(rowImageWidth),
          height: cropHeight,
        }

        const borderEnabled = settings.imageBorderEnabled && settings.imageBorderStyle !== 'none' && settings.imageBorderWidth > 0

        return {
          image,
          rect,
          sourceRect: normalizeCropRect(computeCenteredCropSourceRect(image, rect)),
          displayScale: rowImageWidth / image.width,
          radius: normalizeNumber(settings.imageRadius),
          rowNumber,
          columnNumber: imageIndex + 1,
          borderEnabled,
          borderColor: settings.imageBorderColor,
          borderWidth: settings.imageBorderWidth,
          borderStyle: settings.imageBorderStyle,
        }
      }),
    })
  }

  return rows
}

function computeCenteredCropSourceRect(image: ImageItem, destinationRect: LayoutRect): ImageCropRect {
  const destinationRatio = destinationRect.width / destinationRect.height
  const imageRatio = image.width / image.height

  if (imageRatio > destinationRatio) {
    const sourceWidth = image.height * destinationRatio
    return {
      x: (image.width - sourceWidth) / 2,
      y: 0,
      width: sourceWidth,
      height: image.height,
    }
  }

  const sourceHeight = image.width / destinationRatio
  return {
    x: 0,
    y: (image.height - sourceHeight) / 2,
    width: image.width,
    height: sourceHeight,
  }
}

function normalizeCropRect(rect: ImageCropRect): ImageCropRect {
  return { x: normalizeLayoutNumber(rect.x), y: normalizeLayoutNumber(rect.y), width: normalizeLayoutNumber(rect.width), height: normalizeLayoutNumber(rect.height) }
}

function computeContainRect(image: TemplateImage | DecorationImage, container: LayoutRect): LayoutRect {
  if (image.width <= 0 || image.height <= 0 || container.width <= 0 || container.height <= 0) {
    return {
      ...container,
      width: 0,
      height: 0,
    }
  }

  const scale = Math.min(container.width / image.width, container.height / image.height)
  const width = image.width * scale
  const height = image.height * scale

  return {
    x: container.x + (container.width - width) / 2,
    y: container.y + (container.height - height) / 2,
    width,
    height,
  }
}

function insetRect(rect: LayoutRect): LayoutRect {
  const inset = Math.min(DECORATION_INSET, rect.width / 2, rect.height / 2)

  return {
    x: rect.x + inset,
    y: rect.y + inset,
    width: Math.max(0, rect.width - inset * 2),
    height: Math.max(0, rect.height - inset * 2),
  }
}

function scaleHeight(sourceWidth: number, sourceHeight: number, targetWidth: number) {
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0) return 0
  return (targetWidth / sourceWidth) * sourceHeight
}

function normalizeColumns(columns: number) {
  return Math.max(MIN_COLUMNS, Math.floor(normalizeNumber(columns)))
}

function getEffectiveModuleBorderWidth(settings: WorkspaceSettings) {
  return settings.moduleBorderEnabled && settings.moduleBorderStyle !== 'none'
    ? normalizeNumber(settings.moduleBorderWidth)
    : 0
}

function normalizeNumber(value: number) {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

export function normalizeLayoutNumber(value: number, precision = 6) {
  if (!Number.isFinite(value)) return 0
  const normalized = Number(value.toFixed(precision))
  return Object.is(normalized, -0) ? 0 : normalized
}
