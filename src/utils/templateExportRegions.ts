import type { LayoutRect, LongImageLayout, TemplateExportRegion } from '../types/workspace'
import type { PlacedShapeElement } from '../types/shape'
import { getShapeVisualBounds } from './shapeGeometry'

const CONTAINMENT_EPSILON = 0.001

export function getContainingTemplateExportRegion(
  layout: LongImageLayout,
  rect: LayoutRect,
): TemplateExportRegion | null {
  return layout.templateExportRegions.find((region) => containsRect(region.rect, rect)) ?? null
}

export function isInsideTemplateExportRegion(layout: LongImageLayout, rect: LayoutRect) {
  return getContainingTemplateExportRegion(layout, rect) !== null
}

export function isShapeInsideTemplateExportRegion(layout: LongImageLayout, shape: PlacedShapeElement) {
  return getContainingTemplateExportRegion(layout, getShapeVisualBounds(shape)) !== null
}

export function containsRect(container: LayoutRect, child: LayoutRect) {
  return (
    child.x >= container.x - CONTAINMENT_EPSILON &&
    child.y >= container.y - CONTAINMENT_EPSILON &&
    child.x + child.width <= container.x + container.width + CONTAINMENT_EPSILON &&
    child.y + child.height <= container.y + container.height + CONTAINMENT_EPSILON
  )
}
