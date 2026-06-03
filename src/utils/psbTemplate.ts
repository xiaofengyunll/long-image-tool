import type {
  ExportPsbLayerImageResult,
  PsbLayerNode,
  PsbParseResult,
  PsbTemplateConfigPatch,
  PsbTemplateLayerMatch,
  PsbTemplateLayerNameConfig,
  PsbTemplateLayerRole,
} from '../types/psb'
import { DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG } from '../types/psb'
import type { ConfigImagePayload, EdgeSpacing, WorkspaceSettings } from '../types/workspace'
import { exportPsbLayerImage } from './psbImport'

const PSB_TEMPLATE_LAYER_ROLES: PsbTemplateLayerRole[] = [
  'header',
  'footer',
  'contentContainer',
  'moduleBackground',
  'moduleTitleDecoration',
]

export function flattenPsbLayerTree(layers: PsbLayerNode[]): PsbLayerNode[] {
  const flattenedLayers: PsbLayerNode[] = []

  for (const layer of layers) {
    collectLayer(layer, flattenedLayers)
  }

  return flattenedLayers
}

export function matchPsbTemplateLayers(
  layers: PsbLayerNode[],
  config: PsbTemplateLayerNameConfig = DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG,
): PsbTemplateLayerMatch[] {
  const flattenedLayers = flattenPsbLayerTree(layers)

  return PSB_TEMPLATE_LAYER_ROLES.map((role) => matchPsbTemplateLayer(flattenedLayers, role, config[role]))
}

export function matchPsbTemplateLayer(
  layers: PsbLayerNode[],
  role: PsbTemplateLayerRole,
  configuredName: string,
): PsbTemplateLayerMatch {
  const normalizedConfiguredName = normalizeLayerName(configuredName)
  if (!normalizedConfiguredName) {
    return createUnmatchedLayerMatch(role, configuredName)
  }

  const matchedLayers = layers.filter((layer) => normalizeLayerName(layer.name) === normalizedConfiguredName)
  const selectedLayer = matchedLayers.find((layer) => layer.visible) ?? matchedLayers[0] ?? null

  if (!selectedLayer) {
    return createUnmatchedLayerMatch(role, configuredName)
  }

  return {
    role,
    configuredName,
    layerId: selectedLayer.id,
    layerName: selectedLayer.name,
    matched: true,
  }
}

export interface DerivePsbTemplateConfigPatchOptions {
  sourcePath: string
  parseResult: PsbParseResult
  matches: PsbTemplateLayerMatch[]
  exportLayerImage?: (path: string, layerId: string) => Promise<ExportPsbLayerImageResult>
}

export async function derivePsbTemplateConfigPatch({
  sourcePath,
  parseResult,
  matches,
  exportLayerImage = exportPsbLayerImage,
}: DerivePsbTemplateConfigPatchOptions): Promise<PsbTemplateConfigPatch> {
  const flattenedLayers = flattenPsbLayerTree(parseResult.layers)
  const matchByRole = createMatchByRole(matches)
  const layerByRole = createLayerByRole(flattenedLayers, matchByRole)
  const settings: Partial<WorkspaceSettings> = {}

  applyDocumentBackgroundColor(settings, flattenedLayers, parseResult.document.width, parseResult.document.height)
  applySpacingSettings(settings, parseResult, layerByRole, matchByRole, flattenedLayers)
  applyModuleStyleSettings(settings, layerByRole.moduleBackground ?? null)
  applyTitleStyleSettings(
    settings,
    layerByRole.moduleTitleDecoration ?? null,
    findTitleTextLayer(flattenedLayers, layerByRole),
  )
  applyImageGridSettings(settings, flattenedLayers, layerByRole, matchByRole)

  const [headerImage, footerImage, moduleHeaderDecorationImage] = await Promise.all([
    exportMatchedConfigImage(sourcePath, matchByRole.header ?? null, exportLayerImage),
    exportMatchedConfigImage(sourcePath, matchByRole.footer ?? null, exportLayerImage),
    exportMatchedConfigImage(sourcePath, matchByRole.moduleTitleDecoration ?? null, exportLayerImage),
  ])

  return {
    settings,
    headerImage,
    footerImage,
    moduleHeaderDecorationImage,
  }
}

function collectLayer(layer: PsbLayerNode, flattenedLayers: PsbLayerNode[]) {
  flattenedLayers.push(layer)

  for (const childLayer of layer.children) {
    collectLayer(childLayer, flattenedLayers)
  }
}

function createUnmatchedLayerMatch(role: PsbTemplateLayerRole, configuredName: string): PsbTemplateLayerMatch {
  return {
    role,
    configuredName,
    layerId: null,
    layerName: null,
    matched: false,
  }
}

function normalizeLayerName(name: string) {
  return name.trim().toLowerCase()
}

function createMatchByRole(matches: PsbTemplateLayerMatch[]) {
  return matches.reduce<Partial<Record<PsbTemplateLayerRole, PsbTemplateLayerMatch>>>((result, match) => {
    result[match.role] = match
    return result
  }, {})
}

function createLayerByRole(
  flattenedLayers: PsbLayerNode[],
  matchByRole: Partial<Record<PsbTemplateLayerRole, PsbTemplateLayerMatch>>,
) {
  return PSB_TEMPLATE_LAYER_ROLES.reduce<Partial<Record<PsbTemplateLayerRole, PsbLayerNode>>>((result, role) => {
    const layerId = matchByRole[role]?.layerId
    if (layerId) {
      const layer = flattenedLayers.find((item) => item.id === layerId)
      if (layer) {
        result[role] = layer
      }
    }
    return result
  }, {})
}

function applyDocumentBackgroundColor(
  settings: Partial<WorkspaceSettings>,
  layers: PsbLayerNode[],
  documentWidth: number,
  documentHeight: number,
) {
  const backgroundLayer = layers.find(
    (layer) =>
      layer.visible &&
      Boolean(layer.colors.fill?.hex) &&
      layer.bbox.left <= 0 &&
      layer.bbox.top <= 0 &&
      layer.bbox.right >= documentWidth &&
      layer.bbox.bottom >= documentHeight,
  )

  if (backgroundLayer?.colors.fill?.hex) {
    settings.backgroundColor = backgroundLayer.colors.fill.hex
  }
}

function applySpacingSettings(
  settings: Partial<WorkspaceSettings>,
  parseResult: PsbParseResult,
  layerByRole: Partial<Record<PsbTemplateLayerRole, PsbLayerNode>>,
  matchByRole: Partial<Record<PsbTemplateLayerRole, PsbTemplateLayerMatch>>,
  flattenedLayers: PsbLayerNode[],
) {
  const moduleBackground = layerByRole.moduleBackground ?? null
  const contentMatch = matchByRole.contentContainer
  const contentLayers = contentMatch?.configuredName
    ? findMatchedLayersByConfiguredName(flattenedLayers, contentMatch.configuredName)
    : []
  const sortedContentLayers = contentLayers.filter(hasPositiveBounds).sort((first, second) => first.bbox.top - second.bbox.top)
  const firstModuleReference = sortedContentLayers[0] ?? moduleBackground ?? null
  const lastModuleReference = sortedContentLayers[sortedContentLayers.length - 1] ?? moduleBackground ?? null
  const header = layerByRole.header ?? null
  const footer = layerByRole.footer ?? null

  if (firstModuleReference && hasPositiveBounds(firstModuleReference)) {
    const padding = spacingFromHorizontalDocumentInset(firstModuleReference, parseResult.document.width)
    if (padding) {
      settings.padding = padding
    }
  }

  const headerModuleGap = verticalGap(header, firstModuleReference)
  if (headerModuleGap !== null) {
    settings.headerModuleGap = headerModuleGap
  }

  const moduleFooterGap = verticalGap(lastModuleReference, footer)
  if (moduleFooterGap !== null) {
    settings.moduleFooterGap = moduleFooterGap
  }

  if (footer && hasPositiveBounds(footer)) {
    const footerPadding = spacingFromFooterLayer(footer, parseResult.document.width, parseResult.document.height)
    if (footerPadding) {
      settings.footerPadding = footerPadding
    }
  }

  if (contentLayers.length > 0) {
    const moduleGap = averageVerticalGap(contentLayers)
    if (moduleGap !== null) {
      settings.moduleGap = moduleGap
    }
  }

  const titleDecoration = layerByRole.moduleTitleDecoration ?? null
  if (titleDecoration && hasPositiveBounds(titleDecoration)) {
    settings.titleHeight = titleDecoration.bbox.bottom - titleDecoration.bbox.top
  }
}

function applyModuleStyleSettings(settings: Partial<WorkspaceSettings>, moduleBackground: PsbLayerNode | null) {
  if (!moduleBackground) {
    return
  }

  if (moduleBackground.colors.fill?.hex) {
    settings.moduleBackgroundColor = moduleBackground.colors.fill.hex
  }

  if (moduleBackground.colors.stroke?.hex) {
    settings.moduleBorderEnabled = true
    settings.moduleBorderColor = moduleBackground.colors.stroke.hex
    settings.moduleBorderStyle = 'solid'
  }

  const radius = uniformRadius(moduleBackground)
  if (radius !== null) {
    settings.moduleRadius = radius
  }
}

function applyTitleStyleSettings(
  settings: Partial<WorkspaceSettings>,
  titleDecoration: PsbLayerNode | null,
  titleTextLayer: PsbLayerNode | null,
) {
  if (!titleDecoration) {
    if (titleTextLayer?.colors.text?.hex) {
      settings.titleColor = titleTextLayer.colors.text.hex
    }
    return
  }

  if (titleDecoration.colors.fill?.hex) {
    settings.titleBackgroundColor = titleDecoration.colors.fill.hex
  }

  if (titleDecoration.colors.text?.hex) {
    settings.titleColor = titleDecoration.colors.text.hex
  } else if (titleTextLayer?.colors.text?.hex) {
    settings.titleColor = titleTextLayer.colors.text.hex
  }

  const radius = uniformRadius(titleDecoration)
  if (radius !== null) {
    settings.titleRadius = radius
  }
}

function applyImageGridSettings(
  settings: Partial<WorkspaceSettings>,
  flattenedLayers: PsbLayerNode[],
  layerByRole: Partial<Record<PsbTemplateLayerRole, PsbLayerNode>>,
  matchByRole: Partial<Record<PsbTemplateLayerRole, PsbTemplateLayerMatch>>,
) {
  const candidateLayers = findImageGridCandidateLayers(flattenedLayers, layerByRole, matchByRole)
  const grid = detectStrongImageGrid(candidateLayers)
  if (!grid) {
    return
  }

  settings.columns = grid.columns
  settings.imageWidth = grid.imageWidth
  settings.imageGap = grid.imageGap

  const imageRadius = uniformLayersRadius(grid.layers)
  if (imageRadius !== null) {
    settings.imageRadius = imageRadius
  }

  const moduleReference = layerByRole.moduleBackground ?? layerByRole.contentContainer ?? null
  const titleDecoration = layerByRole.moduleTitleDecoration ?? null
  const modulePadding = inferModulePadding(moduleReference, [titleDecoration, ...grid.layers].filter(isPsbLayerNode))
  if (modulePadding) {
    settings.modulePadding = modulePadding
  }
}

function spacingFromHorizontalDocumentInset(layer: PsbLayerNode, documentWidth: number): EdgeSpacing | null {
  const left = layer.bbox.left
  const right = documentWidth - layer.bbox.right
  if (!isNonNegativeFinite(left) || !isNonNegativeFinite(right)) {
    return null
  }

  return {
    top: 0,
    right: Math.round(right),
    bottom: 0,
    left: Math.round(left),
  }
}

function spacingFromFooterLayer(layer: PsbLayerNode, documentWidth: number, documentHeight: number): EdgeSpacing | null {
  const right = documentWidth - layer.bbox.right
  const bottom = documentHeight - layer.bbox.bottom
  if (!isNonNegativeFinite(layer.bbox.left) || !isNonNegativeFinite(right) || !isNonNegativeFinite(bottom)) {
    return null
  }

  return {
    top: 0,
    right: Math.round(right),
    bottom: Math.round(bottom),
    left: Math.round(layer.bbox.left),
  }
}

function verticalGap(topLayer: PsbLayerNode | null, bottomLayer: PsbLayerNode | null) {
  if (!topLayer || !bottomLayer || !hasPositiveBounds(topLayer) || !hasPositiveBounds(bottomLayer)) {
    return null
  }

  const gap = bottomLayer.bbox.top - topLayer.bbox.bottom
  return isNonNegativeFinite(gap) ? Math.round(gap) : null
}

function averageVerticalGap(layers: PsbLayerNode[]) {
  const sortedLayers = layers.filter(hasPositiveBounds).sort((first, second) => first.bbox.top - second.bbox.top)
  if (sortedLayers.length < 2) {
    return null
  }

  const gaps: number[] = []
  for (let index = 1; index < sortedLayers.length; index += 1) {
    const previousLayer = sortedLayers[index - 1]
    const nextLayer = sortedLayers[index]
    const gap = nextLayer.bbox.top - previousLayer.bbox.bottom
    if (!isNonNegativeFinite(gap)) {
      return null
    }
    gaps.push(gap)
  }

  return Math.round(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length)
}

function findMatchedLayersByConfiguredName(layers: PsbLayerNode[], configuredName: string) {
  const normalizedName = normalizeLayerName(configuredName)
  if (!normalizedName) {
    return []
  }

  const matchedLayers = layers.filter((layer) => normalizeLayerName(layer.name) === normalizedName)
  const visibleLayers = matchedLayers.filter((layer) => layer.visible)
  return visibleLayers.length > 0 ? visibleLayers : matchedLayers
}

function uniformRadius(layer: PsbLayerNode) {
  const radius = layer.shape.cornerRadius
  if (typeof radius === 'number' && isNonNegativeFinite(radius)) {
    return Math.round(radius)
  }

  if (!radius || typeof radius !== 'object') {
    return null
  }

  const values = [radius.topLeft, radius.topRight, radius.bottomRight, radius.bottomLeft]
  if (!values.every(isNonNegativeFinite)) {
    return null
  }

  const firstValue = values[0]
  return values.every((value) => value === firstValue) ? Math.round(firstValue) : null
}

function findTitleTextLayer(
  layers: PsbLayerNode[],
  layerByRole: Partial<Record<PsbTemplateLayerRole, PsbLayerNode>>,
) {
  const searchBounds = layerByRole.moduleTitleDecoration ?? layerByRole.contentContainer ?? layerByRole.moduleBackground ?? null
  const textLayers = layers.filter(
    (layer) =>
      layer.visible &&
      Boolean(layer.colors.text?.hex) &&
      hasPositiveBounds(layer) &&
      (!searchBounds || isLayerContainedInBounds(layer, searchBounds)),
  )

  return textLayers[0] ?? null
}

function findImageGridCandidateLayers(
  flattenedLayers: PsbLayerNode[],
  layerByRole: Partial<Record<PsbTemplateLayerRole, PsbLayerNode>>,
  matchByRole: Partial<Record<PsbTemplateLayerRole, PsbTemplateLayerMatch>>,
) {
  const contentContainer = layerByRole.contentContainer ?? null
  const moduleBackground = layerByRole.moduleBackground ?? null
  const titleDecoration = layerByRole.moduleTitleDecoration ?? null
  const searchRootLayers = contentContainer?.children.length
    ? flattenPsbLayerTree(contentContainer.children)
    : flattenedLayers
  const matchedLayerIds = new Set(
    Object.values(matchByRole)
      .map((match) => match?.layerId)
      .filter((layerId): layerId is string => Boolean(layerId)),
  )
  const searchBounds = moduleBackground ?? contentContainer

  return searchRootLayers
    .filter(
      (layer) =>
        layer.visible &&
        hasPositiveBounds(layer) &&
        !matchedLayerIds.has(layer.id) &&
        layer.children.length === 0 &&
        (!searchBounds || isLayerContainedInBounds(layer, searchBounds)) &&
        (!titleDecoration || layer.bbox.top >= titleDecoration.bbox.bottom),
    )
    .sort((first, second) => first.bbox.top - second.bbox.top || first.bbox.left - second.bbox.left)
}

function groupLayersByRows(layers: PsbLayerNode[]) {
  const rowTolerance = 2
  const rows: PsbLayerNode[][] = []

  for (const layer of layers) {
    const row = rows.find((candidateRow) => Math.abs(candidateRow[0].bbox.top - layer.bbox.top) <= rowTolerance)
    if (row) {
      row.push(layer)
    } else {
      rows.push([layer])
    }
  }

  return rows.map((row) => row.sort((first, second) => first.bbox.left - second.bbox.left))
}

interface DetectedImageGrid {
  layers: PsbLayerNode[]
  rows: PsbLayerNode[][]
  columns: number
  imageWidth: number
  imageGap: number
}

function detectStrongImageGrid(candidateLayers: PsbLayerNode[]): DetectedImageGrid | null {
  const rows = groupLayersByRows(candidateLayers).filter((row) => row.length > 0)
  if (rows.length === 0 || rows.every((row) => row.length < 2)) {
    return null
  }

  const fullRows = rows.filter((row) => row.length >= 2)
  const columns = Math.max(...fullRows.map((row) => row.length))
  if (columns < 2) {
    return null
  }

  const completeRows = fullRows.filter((row) => row.length === columns)
  if (completeRows.length === 0) {
    return null
  }

  const imageWidth = averageDimension(completeRows.flat().map((layer) => layer.bbox.right - layer.bbox.left))
  const imageHeight = averageDimension(completeRows.flat().map((layer) => layer.bbox.bottom - layer.bbox.top))
  if (imageWidth === null || imageHeight === null) {
    return null
  }

  const imageGap = averageHorizontalGap(completeRows)
  if (imageGap === null || !rowsHaveConsistentGridGeometry(completeRows, imageWidth, imageHeight, imageGap)) {
    return null
  }

  const compatibleRows = rows.filter((row) => isCompatibleGridRow(row, completeRows[0], imageWidth, imageHeight, imageGap))
  if (compatibleRows.length === 0) {
    return null
  }

  return {
    layers: compatibleRows.flat(),
    rows: compatibleRows,
    columns,
    imageWidth,
    imageGap,
  }
}

function averageDimension(values: number[]) {
  const validValues = values.filter((value) => Number.isFinite(value) && value > 0)
  if (validValues.length === 0) {
    return null
  }

  return Math.round(validValues.reduce((sum, value) => sum + value, 0) / validValues.length)
}

function averageHorizontalGap(rows: PsbLayerNode[][]) {
  const gaps: number[] = []

  for (const row of rows) {
    if (row.length < 2) {
      continue
    }

    for (let index = 1; index < row.length; index += 1) {
      const gap = row[index].bbox.left - row[index - 1].bbox.right
      if (!isNonNegativeFinite(gap)) {
        return null
      }
      gaps.push(gap)
    }
  }

  return gaps.length > 0 ? Math.round(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length) : null
}

function rowsHaveConsistentGridGeometry(rows: PsbLayerNode[][], imageWidth: number, imageHeight: number, imageGap: number) {
  return rows.every((row) => isCompatibleGridRow(row, rows[0], imageWidth, imageHeight, imageGap))
}

function isCompatibleGridRow(
  row: PsbLayerNode[],
  referenceRow: PsbLayerNode[],
  imageWidth: number,
  imageHeight: number,
  imageGap: number,
) {
  if (row.length === 0 || row.length > referenceRow.length) {
    return false
  }

  for (let index = 0; index < row.length; index += 1) {
    const layer = row[index]
    const referenceLayer = referenceRow[index]
    const width = layer.bbox.right - layer.bbox.left
    const height = layer.bbox.bottom - layer.bbox.top

    if (!nearlyEqual(width, imageWidth) || !nearlyEqual(height, imageHeight)) {
      return false
    }

    if (!nearlyEqual(layer.bbox.left, referenceLayer.bbox.left)) {
      return false
    }

    if (index > 0) {
      const gap = layer.bbox.left - row[index - 1].bbox.right
      if (!nearlyEqual(gap, imageGap)) {
        return false
      }
    }
  }

  return true
}

function uniformLayersRadius(layers: PsbLayerNode[]) {
  const radii = layers.map(uniformRadius)
  if (radii.length === 0 || radii.some((radius) => radius === null)) {
    return null
  }

  const firstRadius = radii[0]
  return radii.every((radius) => radius === firstRadius) ? firstRadius : null
}

function inferModulePadding(moduleReference: PsbLayerNode | null, contentLayers: PsbLayerNode[]): EdgeSpacing | null {
  if (!moduleReference || !hasPositiveBounds(moduleReference) || contentLayers.length === 0) {
    return null
  }

  const contentBounds = mergeLayerBounds(contentLayers)
  const top = contentBounds.top - moduleReference.bbox.top
  const right = moduleReference.bbox.right - contentBounds.right
  const bottom = moduleReference.bbox.bottom - contentBounds.bottom
  const left = contentBounds.left - moduleReference.bbox.left

  if (![top, right, bottom, left].every(isNonNegativeFinite)) {
    return null
  }

  return {
    top: Math.round(top),
    right: Math.round(right),
    bottom: Math.round(bottom),
    left: Math.round(left),
  }
}

function mergeLayerBounds(layers: PsbLayerNode[]) {
  return layers.slice(1).reduce(
    (bounds, layer) => ({
      top: Math.min(bounds.top, layer.bbox.top),
      right: Math.max(bounds.right, layer.bbox.right),
      bottom: Math.max(bounds.bottom, layer.bbox.bottom),
      left: Math.min(bounds.left, layer.bbox.left),
    }),
    { ...layers[0].bbox },
  )
}

function isLayerContainedInBounds(layer: PsbLayerNode, boundsLayer: PsbLayerNode) {
  return (
    layer.bbox.left >= boundsLayer.bbox.left &&
    layer.bbox.top >= boundsLayer.bbox.top &&
    layer.bbox.right <= boundsLayer.bbox.right &&
    layer.bbox.bottom <= boundsLayer.bbox.bottom
  )
}

function isPsbLayerNode(layer: PsbLayerNode | null): layer is PsbLayerNode {
  return layer !== null
}

async function exportMatchedConfigImage(
  sourcePath: string,
  match: PsbTemplateLayerMatch | null,
  exportLayerImage: (path: string, layerId: string) => Promise<ExportPsbLayerImageResult>,
): Promise<ConfigImagePayload | null> {
  if (!match?.layerId) {
    return null
  }

  try {
    const image = await exportLayerImage(sourcePath, match.layerId)
    return {
      name: image.name,
      type: image.mimeType,
      size: image.byteLength,
      width: image.width,
      height: image.height,
      dataUrl: image.dataUrl,
    }
  } catch {
    return null
  }
}

function hasPositiveBounds(layer: PsbLayerNode) {
  return layer.bbox.right > layer.bbox.left && layer.bbox.bottom > layer.bbox.top
}

function isNonNegativeFinite(value: number) {
  return Number.isFinite(value) && value >= 0
}

function nearlyEqual(first: number, second: number, tolerance = 2) {
  return Math.abs(first - second) <= tolerance
}
