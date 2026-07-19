import { isPlacedShapeKind, normalizePlacedShape, type PlacedShapeElement } from '../types/shape'
import type { ConfigShapePayload, LongImageLayout, LayoutRect, TemplateExportRegion } from '../types/workspace'

const CONTAINMENT_EPSILON = 0.001

export function shapeToConfigPayload(shape: PlacedShapeElement, layout: LongImageLayout): ConfigShapePayload {
  const templatePayload = shapeToTemplateConfigPayload(shape, layout)
  if (templatePayload) {
    return templatePayload
  }

  return toCanvasPayload(shape)
}

export function shapeToTemplateConfigPayload(shape: PlacedShapeElement, layout: LongImageLayout): ConfigShapePayload | null {
  const region = getContainingTemplateExportRegion(shape, layout)
  if (!region) {
    return null
  }

  if (region.coordinateSpace === 'header' && layout.header && layout.header.scale > 0) {
    return shapeToHeaderPayload(shape, layout.header.rect, layout.header.scale)
  }

  if (region.coordinateSpace === 'footer') {
    return shapeToFooterAreaPayload(shape, region.rect)
  }

  return null
}

export function configPayloadToShape(payload: ConfigShapePayload, layout: LongImageLayout): Omit<PlacedShapeElement, 'id'> {
  const base = normalizePlacedShape({
    id: 'shape-config-preview',
    kind: payload.kind,
    x: payload.x,
    y: payload.y,
    width: payload.width,
    height: payload.height,
    rotation: payload.rotation,
    opacity: payload.opacity,
    fillColor: payload.fillColor,
    strokeColor: payload.strokeColor,
    strokeWidth: payload.strokeWidth,
    radius: payload.radius,
    bevel: payload.bevel,
  })

  if (payload.coordinateSpace === 'header' && layout.header && layout.header.scale > 0) {
    return {
      ...withoutRuntimeId(base),
      x: layout.header.rect.x + payload.x * layout.header.scale,
      y: layout.header.rect.y + payload.y * layout.header.scale,
      width: payload.width * layout.header.scale,
      height: payload.height * layout.header.scale,
      anchor: {
        coordinateSpace: 'header',
        x: payload.x,
        y: payload.y,
        width: payload.width,
        height: payload.height,
      },
    }
  }

  if (payload.coordinateSpace === 'footer') {
    const footerAreaRect = layout.footerAreaRect ?? layout.footer?.rect
    if (footerAreaRect) {
      return {
        ...withoutRuntimeId(base),
        x: footerAreaRect.x + payload.x,
        y: footerAreaRect.y + payload.y,
        anchor: {
          coordinateSpace: 'footer',
          x: payload.x,
          y: payload.y,
          width: payload.width,
          height: payload.height,
        },
      }
    }
  }

  return withoutRuntimeId(base)
}

function shapeToHeaderPayload(shape: PlacedShapeElement, headerRect: LayoutRect, scale: number): ConfigShapePayload {
  return {
    ...shapeStylePayload(shape),
    coordinateSpace: 'header',
    x: (shape.x - headerRect.x) / scale,
    y: (shape.y - headerRect.y) / scale,
    width: shape.width / scale,
    height: shape.height / scale,
  }
}

function shapeToFooterAreaPayload(shape: PlacedShapeElement, footerAreaRect: LayoutRect): ConfigShapePayload {
  return {
    ...shapeStylePayload(shape),
    coordinateSpace: 'footer',
    x: shape.x - footerAreaRect.x,
    y: shape.y - footerAreaRect.y,
    width: shape.width,
    height: shape.height,
  }
}

function toCanvasPayload(shape: PlacedShapeElement): ConfigShapePayload {
  return {
    ...shapeStylePayload(shape),
    coordinateSpace: 'canvas',
    x: shape.x,
    y: shape.y,
    width: shape.width,
    height: shape.height,
  }
}

function shapeStylePayload(shape: PlacedShapeElement) {
  const normalizedShape = normalizePlacedShape(shape)
  return {
    kind: isPlacedShapeKind(normalizedShape.kind) ? normalizedShape.kind : 'rect',
    rotation: normalizedShape.rotation,
    opacity: normalizedShape.opacity,
    fillColor: normalizedShape.fillColor,
    strokeColor: normalizedShape.strokeColor,
    strokeWidth: normalizedShape.strokeWidth,
    radius: normalizedShape.radius,
    bevel: normalizedShape.bevel,
  }
}

function withoutRuntimeId(shape: PlacedShapeElement): Omit<PlacedShapeElement, 'id'> {
  const { id: _id, ...rest } = shape
  return rest
}

function getContainingTemplateExportRegion(shape: PlacedShapeElement, layout: LongImageLayout): TemplateExportRegion | null {
  return layout.templateExportRegions.find((region) => containsShape(region.rect, shape)) ?? null
}

function containsShape(container: LayoutRect, shape: PlacedShapeElement) {
  return containsRect(container, {
    x: shape.x,
    y: shape.y,
    width: shape.width,
    height: shape.height,
  })
}

function containsRect(container: LayoutRect, child: LayoutRect) {
  return (
    child.x >= container.x - CONTAINMENT_EPSILON &&
    child.y >= container.y - CONTAINMENT_EPSILON &&
    child.x + child.width <= container.x + container.width + CONTAINMENT_EPSILON &&
    child.y + child.height <= container.y + container.height + CONTAINMENT_EPSILON
  )
}
