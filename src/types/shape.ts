export type PlacedShapeKind =
  | 'rect'
  | 'roundedRect'
  | 'ellipse'
  | 'triangle'
  | 'line'
  | 'beveledRect'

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
  radius: number
  bevel: number
  anchor?: PlacedShapeAnchor
}

const SHAPE_KINDS: PlacedShapeKind[] = ['rect', 'roundedRect', 'ellipse', 'triangle', 'line', 'beveledRect']

export function generateShapeId(): string {
  return `shape-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function isPlacedShapeKind(value: unknown): value is PlacedShapeKind {
  return typeof value === 'string' && SHAPE_KINDS.includes(value as PlacedShapeKind)
}

export function createDefaultShape(kind: PlacedShapeKind, x: number, y: number): PlacedShapeElement {
  const size = kind === 'line' ? { width: 180, height: 16 } : { width: 120, height: 80 }
  return normalizePlacedShape({
    id: generateShapeId(),
    kind,
    x,
    y,
    width: size.width,
    height: size.height,
    rotation: 0,
    opacity: 1,
    fillColor: kind === 'line' ? 'rgba(64, 158, 255, 0)' : 'rgba(64, 158, 255, 0.18)',
    strokeColor: '#409eff',
    strokeWidth: 2,
    radius: 12,
    bevel: 14,
  })
}

export function normalizePlacedShape(shape: PlacedShapeElement): PlacedShapeElement {
  return {
    ...shape,
    kind: isPlacedShapeKind(shape.kind) ? shape.kind : 'rect',
    x: nonNegativeNumberOrDefault(shape.x, 0),
    y: nonNegativeNumberOrDefault(shape.y, 0),
    width: positiveNumberOrDefault(shape.width, 1),
    height: positiveNumberOrDefault(shape.height, 1),
    rotation: finiteNumberOrDefault(shape.rotation, 0),
    opacity: clamp(finiteNumberOrDefault(shape.opacity, 1), 0, 1),
    fillColor: stringOrDefault(shape.fillColor, 'rgba(64, 158, 255, 0.18)'),
    strokeColor: stringOrDefault(shape.strokeColor, '#409eff'),
    strokeWidth: nonNegativeNumberOrDefault(shape.strokeWidth, 0),
    radius: nonNegativeNumberOrDefault(shape.radius, 0),
    bevel: nonNegativeNumberOrDefault(shape.bevel, 0),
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
