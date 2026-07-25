import { normalizePlacedShape, type PlacedShapeElement } from '../types/shape'
import type { LayoutRect } from '../types/workspace'

export interface ShapePoint {
  x: number
  y: number
}

export type ShapePathCommand =
  | { type: 'move'; point: ShapePoint }
  | { type: 'line'; point: ShapePoint }
  | { type: 'quadratic'; control: ShapePoint; point: ShapePoint }
  | { type: 'close' }

export type LocalShapeGeometry =
  | { type: 'path'; commands: ShapePathCommand[]; closed: boolean }
  | { type: 'ellipse'; center: ShapePoint; radiusX: number; radiusY: number }

export interface ShapeSvgGeometry {
  type: 'path' | 'ellipse'
  pathData: string
  centerX: number
  centerY: number
  radiusX: number
  radiusY: number
}

export function getLocalShapeGeometry(input: PlacedShapeElement): LocalShapeGeometry {
  const shape = normalizePlacedShape(input)
  const width = shape.width
  const height = shape.height

  if (shape.kind === 'ellipse' || shape.kind === 'circle') {
    return {
      type: 'ellipse',
      center: { x: width / 2, y: height / 2 },
      radiusX: width / 2,
      radiusY: height / 2,
    }
  }

  if (shape.kind === 'line') {
    return {
      type: 'path',
      commands: [
        { type: 'move', point: { x: 0, y: height / 2 } },
        { type: 'line', point: { x: width, y: height / 2 } },
      ],
      closed: false,
    }
  }

  if (shape.kind === 'triangle') {
    return polygonGeometry([
      { x: width / 2, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ], 'square', 0)
  }

  if (shape.kind === 'parallelogram') {
    return polygonGeometry(
      getParallelogramPoints(width, height, shape.parallelogramOffset),
      shape.cornerStyle,
      shape.cornerSize,
    )
  }

  return polygonGeometry([
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ], shape.cornerStyle, shape.cornerSize)
}

export function getParallelogramPoints(width: number, height: number, offset: number): ShapePoint[] {
  const safeWidth = Math.max(1, width)
  const safeHeight = Math.max(1, height)
  const safeOffset = Math.max(-(safeWidth - 1), Math.min(safeWidth - 1, offset))
  if (safeOffset >= 0) {
    return [
      { x: safeOffset, y: 0 },
      { x: safeWidth, y: 0 },
      { x: safeWidth - safeOffset, y: safeHeight },
      { x: 0, y: safeHeight },
    ]
  }

  const distance = Math.abs(safeOffset)
  return [
    { x: 0, y: 0 },
    { x: safeWidth - distance, y: 0 },
    { x: safeWidth, y: safeHeight },
    { x: distance, y: safeHeight },
  ]
}

export function getEffectiveCornerSize(input: PlacedShapeElement) {
  const shape = normalizePlacedShape(input)
  if (shape.cornerStyle === 'square' || (shape.kind !== 'rect' && shape.kind !== 'parallelogram')) {
    return 0
  }

  const points = shape.kind === 'parallelogram'
    ? getParallelogramPoints(shape.width, shape.height, shape.parallelogramOffset)
    : [
        { x: 0, y: 0 },
        { x: shape.width, y: 0 },
        { x: shape.width, y: shape.height },
        { x: 0, y: shape.height },
      ]
  return getPolygonCornerDistance(points, shape.cornerSize)
}

export function getMaxShapeCornerSize(input: PlacedShapeElement) {
  const shape = normalizePlacedShape(input)
  if (shape.kind !== 'rect' && shape.kind !== 'parallelogram') return 0
  const points = shape.kind === 'parallelogram'
    ? getParallelogramPoints(shape.width, shape.height, shape.parallelogramOffset)
    : [
        { x: 0, y: 0 },
        { x: shape.width, y: 0 },
        { x: shape.width, y: shape.height },
        { x: 0, y: shape.height },
      ]
  return getPolygonCornerDistance(points, Number.MAX_SAFE_INTEGER)
}

export function getShapeSvgGeometry(shape: PlacedShapeElement): ShapeSvgGeometry {
  const geometry = getLocalShapeGeometry(shape)
  if (geometry.type === 'ellipse') {
    return {
      type: 'ellipse',
      pathData: '',
      centerX: geometry.center.x,
      centerY: geometry.center.y,
      radiusX: geometry.radiusX,
      radiusY: geometry.radiusY,
    }
  }

  return {
    type: 'path',
    pathData: geometry.commands.map(commandToSvg).join(' '),
    centerX: 0,
    centerY: 0,
    radiusX: 0,
    radiusY: 0,
  }
}

export function traceShapeGeometry(context: CanvasRenderingContext2D, shape: PlacedShapeElement) {
  const geometry = getLocalShapeGeometry(shape)
  context.beginPath()
  if (geometry.type === 'ellipse') {
    context.ellipse(
      geometry.center.x,
      geometry.center.y,
      geometry.radiusX,
      geometry.radiusY,
      0,
      0,
      Math.PI * 2,
    )
    return
  }

  for (const command of geometry.commands) {
    if (command.type === 'move') context.moveTo(command.point.x, command.point.y)
    if (command.type === 'line') context.lineTo(command.point.x, command.point.y)
    if (command.type === 'quadratic') {
      context.quadraticCurveTo(command.control.x, command.control.y, command.point.x, command.point.y)
    }
    if (command.type === 'close') context.closePath()
  }
}

export function getShapeVisualBounds(input: PlacedShapeElement): LayoutRect {
  const shape = normalizePlacedShape(input)
  const geometry = getLocalShapeGeometry(shape)
  const radians = (shape.rotation * Math.PI) / 180
  const center = { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 }
  let bounds: Bounds

  if (geometry.type === 'ellipse') {
    const cosine = Math.cos(radians)
    const sine = Math.sin(radians)
    const extentX = Math.sqrt((geometry.radiusX * cosine) ** 2 + (geometry.radiusY * sine) ** 2)
    const extentY = Math.sqrt((geometry.radiusX * sine) ** 2 + (geometry.radiusY * cosine) ** 2)
    bounds = {
      minX: center.x - extentX,
      minY: center.y - extentY,
      maxX: center.x + extentX,
      maxY: center.y + extentY,
    }
  } else {
    bounds = getRotatedPathBounds(geometry.commands, shape, radians)
  }

  const strokeExpansion = shape.strokeWidth / 2
  return {
    x: bounds.minX - strokeExpansion,
    y: bounds.minY - strokeExpansion,
    width: bounds.maxX - bounds.minX + strokeExpansion * 2,
    height: bounds.maxY - bounds.minY + strokeExpansion * 2,
  }
}

export function getShapeSelectionRect(input: PlacedShapeElement): LayoutRect {
  const shape = normalizePlacedShape(input)
  if (shape.kind !== 'line') {
    return { x: shape.x, y: shape.y, width: shape.width, height: shape.height }
  }

  const height = Math.max(1, shape.strokeWidth)
  return {
    x: shape.x,
    y: shape.y + (shape.height - height) / 2,
    width: shape.width,
    height,
  }
}

function polygonGeometry(
  points: ShapePoint[],
  cornerStyle: PlacedShapeElement['cornerStyle'],
  cornerSize: number,
): LocalShapeGeometry {
  const distance = getPolygonCornerDistance(points, cornerSize)
  if (cornerStyle === 'square' || distance <= 0) {
    return {
      type: 'path',
      commands: [
        { type: 'move', point: points[0]! },
        ...points.slice(1).map((point) => ({ type: 'line' as const, point })),
        { type: 'close' },
      ],
      closed: true,
    }
  }

  if (cornerStyle === 'beveled') {
    const pairs = points.map((_point, index) => getCornerTangentPair(points, index, distance))
    return {
      type: 'path',
      commands: [
        { type: 'move', point: pairs[0]!.incoming },
        { type: 'line', point: pairs[0]!.outgoing },
        ...pairs.slice(1).flatMap((pair) => [
          { type: 'line' as const, point: pair.incoming },
          { type: 'line' as const, point: pair.outgoing },
        ]),
        { type: 'close' },
      ],
      closed: true,
    }
  }

  const pairs = points.map((point, index) => ({
    vertex: point,
    ...getCornerTangentPair(points, index, distance),
  }))
  return {
    type: 'path',
    commands: [
      { type: 'move', point: pairs[0]!.incoming },
      { type: 'quadratic', control: pairs[0]!.vertex, point: pairs[0]!.outgoing },
      ...pairs.slice(1).flatMap((pair) => [
        { type: 'line' as const, point: pair.incoming },
        { type: 'quadratic' as const, control: pair.vertex, point: pair.outgoing },
      ]),
      { type: 'close' },
    ],
    closed: true,
  }
}

function getPolygonCornerDistance(points: ShapePoint[], requested: number) {
  const shortestEdge = points.reduce((shortest, point, index) => {
    const next = points[(index + 1) % points.length]!
    return Math.min(shortest, distanceBetween(point, next))
  }, Number.POSITIVE_INFINITY)
  return Math.max(0, Math.min(Number.isFinite(requested) ? requested : 0, shortestEdge / 2))
}

function getCornerTangentPair(points: ShapePoint[], index: number, distance: number) {
  const current = points[index]!
  const previous = points[(index - 1 + points.length) % points.length]!
  const next = points[(index + 1) % points.length]!
  return {
    incoming: moveToward(current, previous, distance),
    outgoing: moveToward(current, next, distance),
  }
}

function moveToward(from: ShapePoint, to: ShapePoint, distance: number): ShapePoint {
  const length = distanceBetween(from, to)
  if (length <= 0) return { ...from }
  const ratio = Math.min(1, distance / length)
  return {
    x: from.x + (to.x - from.x) * ratio,
    y: from.y + (to.y - from.y) * ratio,
  }
}

function distanceBetween(first: ShapePoint, second: ShapePoint) {
  return Math.hypot(second.x - first.x, second.y - first.y)
}

function commandToSvg(command: ShapePathCommand) {
  if (command.type === 'move') return `M ${formatNumber(command.point.x)} ${formatNumber(command.point.y)}`
  if (command.type === 'line') return `L ${formatNumber(command.point.x)} ${formatNumber(command.point.y)}`
  if (command.type === 'quadratic') {
    return `Q ${formatNumber(command.control.x)} ${formatNumber(command.control.y)} ${formatNumber(command.point.x)} ${formatNumber(command.point.y)}`
  }
  return 'Z'
}

function formatNumber(value: number) {
  return Number(value.toFixed(4)).toString()
}

interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function getRotatedPathBounds(commands: ShapePathCommand[], shape: PlacedShapeElement, radians: number): Bounds {
  const bounds = emptyBounds()
  let current: ShapePoint | null = null
  let start: ShapePoint | null = null

  for (const command of commands) {
    if (command.type === 'move') {
      current = transformLocalPoint(command.point, shape, radians)
      start = current
      includePoint(bounds, current)
      continue
    }
    if (command.type === 'line' && current) {
      const next = transformLocalPoint(command.point, shape, radians)
      includePoint(bounds, next)
      current = next
      continue
    }
    if (command.type === 'quadratic' && current) {
      const control = transformLocalPoint(command.control, shape, radians)
      const next = transformLocalPoint(command.point, shape, radians)
      includeQuadraticBounds(bounds, current, control, next)
      current = next
      continue
    }
    if (command.type === 'close' && current && start) {
      includePoint(bounds, start)
      current = start
    }
  }

  if (!Number.isFinite(bounds.minX)) {
    includePoint(bounds, { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 })
  }
  return bounds
}

function transformLocalPoint(point: ShapePoint, shape: PlacedShapeElement, radians: number): ShapePoint {
  const centerX = shape.width / 2
  const centerY = shape.height / 2
  const deltaX = point.x - centerX
  const deltaY = point.y - centerY
  const cosine = Math.cos(radians)
  const sine = Math.sin(radians)
  return {
    x: shape.x + centerX + deltaX * cosine - deltaY * sine,
    y: shape.y + centerY + deltaX * sine + deltaY * cosine,
  }
}

function includeQuadraticBounds(bounds: Bounds, start: ShapePoint, control: ShapePoint, end: ShapePoint) {
  includePoint(bounds, start)
  includePoint(bounds, end)
  const tx = quadraticExtremum(start.x, control.x, end.x)
  const ty = quadraticExtremum(start.y, control.y, end.y)
  if (tx !== null) includePoint(bounds, quadraticPoint(start, control, end, tx))
  if (ty !== null) includePoint(bounds, quadraticPoint(start, control, end, ty))
}

function quadraticExtremum(start: number, control: number, end: number) {
  const denominator = start - 2 * control + end
  if (Math.abs(denominator) < Number.EPSILON) return null
  const value = (start - control) / denominator
  return value > 0 && value < 1 ? value : null
}

function quadraticPoint(start: ShapePoint, control: ShapePoint, end: ShapePoint, t: number): ShapePoint {
  const oneMinusT = 1 - t
  return {
    x: oneMinusT ** 2 * start.x + 2 * oneMinusT * t * control.x + t ** 2 * end.x,
    y: oneMinusT ** 2 * start.y + 2 * oneMinusT * t * control.y + t ** 2 * end.y,
  }
}

function emptyBounds(): Bounds {
  return {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  }
}

function includePoint(bounds: Bounds, point: ShapePoint) {
  bounds.minX = Math.min(bounds.minX, point.x)
  bounds.minY = Math.min(bounds.minY, point.y)
  bounds.maxX = Math.max(bounds.maxX, point.x)
  bounds.maxY = Math.max(bounds.maxY, point.y)
}
