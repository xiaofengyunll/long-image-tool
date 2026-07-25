import { describe, expect, it, vi } from 'vitest'
import { createDefaultShape, normalizePlacedShape, type PlacedShapeElement } from '../../src/types/shape'
import {
  getEffectiveCornerSize,
  getLocalShapeGeometry,
  getParallelogramPoints,
  getShapeSelectionRect,
  getShapeSvgGeometry,
  getShapeVisualBounds,
  traceShapeGeometry,
} from '../../src/utils/shapeGeometry'

function shape(patch: Partial<PlacedShapeElement> = {}): PlacedShapeElement {
  return {
    id: 'shape-1',
    kind: 'rect',
    x: 10,
    y: 10,
    width: 100,
    height: 40,
    rotation: 0,
    opacity: 1,
    fillColor: '#fff',
    strokeColor: '#111',
    strokeWidth: 0,
    cornerStyle: 'square',
    cornerSize: 0,
    parallelogramOffset: 0,
    ...patch,
  }
}

describe('shape geometry', () => {
  it('creates closed shapes with a transparent fill by default', () => {
    expect(createDefaultShape('rect', 0, 0).fillColor).toBe('rgba(64, 158, 255, 0)')
    expect(createDefaultShape('circle', 0, 0).fillColor).toBe('rgba(64, 158, 255, 0)')
    expect(createDefaultShape('line', 0, 0).fillColor).toBe('#409eff')
  })

  it('renders circles with equal radii even when imported dimensions differ', () => {
    const geometry = getLocalShapeGeometry(shape({ kind: 'circle', width: 120, height: 80 }))

    expect(geometry).toEqual({
      type: 'ellipse',
      center: { x: 40, y: 40 },
      radiusX: 40,
      radiusY: 40,
    })
  })

  it('builds mirrored positive and negative parallelogram points', () => {
    expect(getParallelogramPoints(100, 40, 20)).toEqual([
      { x: 20, y: 0 },
      { x: 100, y: 0 },
      { x: 80, y: 40 },
      { x: 0, y: 40 },
    ])
    expect(getParallelogramPoints(100, 40, -20)).toEqual([
      { x: 0, y: 0 },
      { x: 80, y: 0 },
      { x: 100, y: 40 },
      { x: 20, y: 40 },
    ])
  })

  it('re-clamps the signed offset after width changes', () => {
    const normalized = normalizePlacedShape(shape({
      kind: 'parallelogram',
      width: 12,
      parallelogramOffset: -30,
    }))
    expect(normalized.parallelogramOffset).toBe(-11)
  })

  it('normalizes line length and width to two decimal places', () => {
    const normalized = normalizePlacedShape(shape({
      kind: 'line',
      width: 123.4567,
      strokeWidth: 4.5678,
    }))
    expect(normalized.width).toBe(123.46)
    expect(normalized.strokeWidth).toBe(4.57)
  })

  it('limits rounded parallelogram corners by the current shortest edge', () => {
    const rounded = shape({
      kind: 'parallelogram',
      width: 100,
      height: 30,
      parallelogramOffset: 80,
      cornerStyle: 'rounded',
      cornerSize: 50,
    })
    const geometry = getLocalShapeGeometry(rounded)

    expect(getEffectiveCornerSize(rounded)).toBe(10)
    expect(geometry.type).toBe('path')
    expect(geometry.type === 'path' && geometry.commands.some((command) => command.type === 'quadratic')).toBe(true)
  })

  it('shares the same rounded path data between SVG and Canvas adapters', () => {
    const rounded = shape({ cornerStyle: 'rounded', cornerSize: 8 })
    const svg = getShapeSvgGeometry(rounded)
    const context = {
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
    } as unknown as CanvasRenderingContext2D

    traceShapeGeometry(context, rounded)

    expect(svg.pathData).toContain('Q')
    expect(context.quadraticCurveTo).toHaveBeenCalledTimes(4)
    expect(context.closePath).toHaveBeenCalledTimes(1)
  })

  it('computes rotated visual bounds and expands them by half the stroke', () => {
    const bounds = getShapeVisualBounds(shape({ width: 100, height: 20, rotation: 90, strokeWidth: 4 }))

    expect(bounds.x).toBeCloseTo(48)
    expect(bounds.y).toBeCloseTo(-32)
    expect(bounds.width).toBeCloseTo(24)
    expect(bounds.height).toBeCloseTo(104)
  })

  it('uses the visual stroke height for line selection without changing its rotation center', () => {
    const line = shape({ kind: 'line', x: 20, y: 30, width: 120, height: 16, strokeWidth: 6 })
    expect(getShapeSelectionRect(line)).toEqual({ x: 20, y: 35, width: 120, height: 6 })
    expect(getShapeSelectionRect({ ...line, strokeWidth: 0 })).toEqual({ x: 20, y: 37.5, width: 120, height: 1 })
  })
})
