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
  WorkspaceSettings,
} from '../types/workspace'

export interface ComputeLongImageLayoutInput {
  settings: WorkspaceSettings
  modules: ModuleItem[]
  headerImage: TemplateImage | null
  footerImage: TemplateImage | null
  decorationImage: DecorationImage | null
}

const MIN_COLUMNS = 1
const DECORATION_INSET = 8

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
}: ComputeLongImageLayoutInput): LongImageLayout {
  const width = computeCanvasWidth(settings)
  const header = computeTemplateLayout('header', headerImage, width, 0)
  const hasModules = modules.length > 0
  const bodyStartY =
    (header?.rect.height ?? 0) + (header && hasModules ? normalizeNumber(settings.headerModuleGap) : 0)
  const bodyLayout = computeBodyLayout(settings, modules, decorationImage, width, bodyStartY)
  const footerAreaY = bodyLayout.nextY + (footerImage && hasModules ? normalizeNumber(settings.moduleFooterGap) : 0)
  const footer = computeFooterLayout(footerImage, width, footerAreaY, settings.footerPadding)
  const height = footer ? footer.rect.y + footer.rect.height + normalizeNumber(settings.footerPadding.bottom) : footerAreaY
  const imageCount = modules.reduce((total, moduleItem) => total + moduleItem.images.length, 0)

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
    footer,
    modules: bodyLayout.modules,
    stats: {
      moduleCount: modules.length,
      imageCount,
      rowCount: bodyLayout.modules.reduce((total, moduleLayout) => total + moduleLayout.rows.length, 0),
    },
  }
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
): TemplateImageLayout | null {
  if (!image) {
    return null
  }

  const left = Math.min(normalizeNumber(padding.left), Math.max(0, width - 1))
  const right = Math.min(normalizeNumber(padding.right), Math.max(0, width - left - 1))
  const availableWidth = Math.max(1, width - left - right)
  const imageHeight = scaleHeight(image.width, image.height, availableWidth)

  return {
    type: 'footer',
    image,
    rect: {
      x: left,
      y: y + normalizeNumber(padding.top),
      width: availableWidth,
      height: imageHeight,
    },
    scale: image.width > 0 ? availableWidth / image.width : 0,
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
    const rowWidth = rowImages.length * rowImageWidth + Math.max(0, rowImages.length - 1) * imageGap
    const rowX = x + Math.max(0, (contentWidth - rowWidth) / 2)
    const cropRatio = getRowCropRatio(settings.rowCropRatios, rowNumber)
    const cropHeight =
      cropRatio === null
        ? Math.min(...rowImages.map((image) => scaleHeight(image.width, image.height, rowImageWidth)))
        : rowImageWidth * cropRatio
    const rowY = rows.length === 0 ? y : rows.at(-1)!.rect.y + rows.at(-1)!.rect.height + imageGap

    rows.push({
      rowNumber,
      rect: {
        x: rowX,
        y: rowY,
        width: rowWidth,
        height: cropHeight,
      },
      cropHeight,
      imageWidth: rowImageWidth,
      isLastIncompleteRow,
      appliedCropRatio: cropRatio,
      images: rowImages.map((image, imageIndex) => {
        const rect = {
          x: rowX + imageIndex * (rowImageWidth + imageGap),
          y: rowY,
          width: rowImageWidth,
          height: cropHeight,
        }

        return {
          image,
          rect,
          sourceRect: computeCenteredCropSourceRect(image, rect),
          displayScale: rowImageWidth / image.width,
          radius: normalizeNumber(settings.imageRadius),
          rowNumber,
          columnNumber: imageIndex + 1,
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

function getRowCropRatio(rowCropRatios: WorkspaceSettings['rowCropRatios'], rowNumber: number) {
  let value: number | null = null

  for (const rule of rowCropRatios) {
    if (rule.row === rowNumber && Number.isFinite(rule.ratio) && rule.ratio >= 0.1 && rule.ratio <= 3) {
      value = rule.ratio
    }
  }

  return value
}

function scaleHeight(sourceWidth: number, sourceHeight: number, targetWidth: number) {
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0) {
    return 0
  }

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
