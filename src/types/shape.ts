export type PlacedShapeKind =
  | 'rect'
  | 'circle'
  | 'ellipse'
  | 'triangle'
  | 'line'
  | 'parallelogram'

export type LegacyPlacedShapeKind = 'roundedRect' | 'beveledRect'
export type ConfigShapeKind = PlacedShapeKind | LegacyPlacedShapeKind
export type ShapeCornerStyle = 'square' | 'rounded' | 'beveled'

export interface PlacedShapeAnchor {
  coordinateSpace: 'header' | 'footer'
  x: number
  y: number
  width: number
  height: number
}

export interface PlacedShapeElement {
  id: string
  kind: PlacedShapeKind
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity: number
  fillColor: string
  strokeColor: string
  strokeWidth: number
  cornerStyle: ShapeCornerStyle
  cornerSize: number
  parallelogramOffset: number
  anchor?: PlacedShapeAnchor
}

export const MIN_PARALLELOGRAM_EDGE = 1

const SHAPE_KINDS: PlacedShapeKind[] = ['rect', 'circle', 'ellipse', 'triangle', 'line', 'parallelogram']
const CONFIG_SHAPE_KINDS: ConfigShapeKind[] = [...SHAPE_KINDS, 'roundedRect', 'beveledRect']
const CORNER_STYLES: ShapeCornerStyle[] = ['square', 'rounded', 'beveled']

export function getDefaultShapeSize(kind: PlacedShapeKind) {
  if (kind === 'line') return { width: 180, height: 16 }
  if (kind === 'circle') return { width: 100, height: 100 }
  return { width: 120, height: 80 }
}

export function getMaxParallelogramOffset(width: number) {
  return Math.max(0, finiteNumberOrDefault(width, 1) - MIN_PARALLELOGRAM_EDGE)
}

export function roundShapeDecimal(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function generateShapeId(): string {
  return `shape-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function isPlacedShapeKind(value: unknown): value is PlacedShapeKind {
  return typeof value === 'string' && SHAPE_KINDS.includes(value as PlacedShapeKind)
}

export function isConfigShapeKind(value: unknown): value is ConfigShapeKind {
  return typeof value === 'string' && CONFIG_SHAPE_KINDS.includes(value as ConfigShapeKind)
}

export function isShapeCornerStyle(value: unknown): value is ShapeCornerStyle {
  return typeof value === 'string' && CORNER_STYLES.includes(value as ShapeCornerStyle)
}

export function createDefaultShape(kind: PlacedShapeKind, x: number, y: number): PlacedShapeElement {
  const size = getDefaultShapeSize(kind)
  return normalizePlacedShape({
    id: generateShapeId(),
    kind,
    x,
    y,
    width: size.width,
    height: size.height,
    rotation: 0,
    opacity: 1,
    fillColor: kind === 'line' ? '#409eff' : 'rgba(64, 158, 255, 0)',
    strokeColor: '#409eff',
    strokeWidth: 2,
    cornerStyle: 'square',
    cornerSize: 12,
    parallelogramOffset: kind === 'parallelogram' ? 24 : 0,
  })
}

export function normalizePlacedShape(shape: PlacedShapeElement): PlacedShapeElement {
  const kind = isPlacedShapeKind(shape.kind) ? shape.kind : 'rect'
  const rawWidth = positiveNumberOrDefault(shape.width, 1)
  const rawHeight = positiveNumberOrDefault(shape.height, 1)
  const circleDiameter = Math.min(rawWidth, rawHeight)
  const width = kind === 'line'
    ? Math.max(0.01, roundShapeDecimal(rawWidth))
    : kind === 'circle'
      ? circleDiameter
      : rawWidth
  let cornerStyle = isShapeCornerStyle(shape.cornerStyle) ? shape.cornerStyle : 'square'
  if (kind !== 'rect' && kind !== 'parallelogram') {
    cornerStyle = 'square'
  } else if (kind === 'parallelogram' && cornerStyle === 'beveled') {
    cornerStyle = 'square'
  }

  const rawOffset = finiteNumberOrDefault(shape.parallelogramOffset, 0)
  const maxOffset = getMaxParallelogramOffset(width)

  return {
    ...shape,
    kind,
    x: nonNegativeNumberOrDefault(shape.x, 0),
    y: nonNegativeNumberOrDefault(shape.y, 0),
    width,
    height: kind === 'circle' ? circleDiameter : rawHeight,
    rotation: finiteNumberOrDefault(shape.rotation, 0),
    opacity: clamp(finiteNumberOrDefault(shape.opacity, 1), 0, 1),
    fillColor: stringOrDefault(shape.fillColor, kind === 'line' ? '#409eff' : 'rgba(64, 158, 255, 0)'),
    strokeColor: stringOrDefault(shape.strokeColor, '#409eff'),
    strokeWidth: kind === 'line'
      ? roundShapeDecimal(nonNegativeNumberOrDefault(shape.strokeWidth, 0))
      : nonNegativeNumberOrDefault(shape.strokeWidth, 0),
    cornerStyle,
    cornerSize: nonNegativeNumberOrDefault(shape.cornerSize, 0),
    parallelogramOffset: kind === 'parallelogram' ? clamp(rawOffset, -maxOffset, maxOffset) : 0,
  }
}

function finiteNumberOrDefault(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function nonNegativeNumberOrDefault(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

function positiveNumberOrDefault(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function stringOrDefault(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value : fallback
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}
