import { describe, expect, it } from 'vitest'
import { computeLongImageLayout } from '../../src/utils/layout'
import { configPayloadToShape, shapeToConfigPayload, shapeToTemplateConfigPayload } from '../../src/utils/shapeConfig'
import { createDefaultSettings } from '../../src/utils/settings'
import type { PlacedShapeElement } from '../../src/types/shape'
import type { LongImageLayout, TemplateImage } from '../../src/types/workspace'

function template(name: string, width: number, height: number): TemplateImage {
  return {
    name,
    type: 'image/png',
    size: 1,
    width,
    height,
    objectUrl: `blob:${name}`,
  }
}

function layout(): LongImageLayout {
  const settings = createDefaultSettings()
  settings.columns = 1
  settings.imageWidth = 200
  settings.padding = { top: 0, right: 0, bottom: 0, left: 0 }
  settings.modulePadding = { top: 0, right: 0, bottom: 0, left: 0 }
  settings.footerPadding = { top: 10, right: 20, bottom: 0, left: 20 }
  settings.footerImageScale = 2
  settings.headerModuleSpacerHeight = 40

  return computeLongImageLayout({
    settings,
    modules: [{ id: 'm1', order: 1, sourceName: 'm1', title: 'm1', images: [] }],
    headerImage: template('header.png', 100, 50),
    footerImage: template('footer.png', 80, 40),
    decorationImage: null,
    textBoxes: [],
    placedShapes: [],
  })
}

function shape(patch: Partial<PlacedShapeElement>): PlacedShapeElement {
  return {
    id: 'shape-1',
    kind: 'rect',
    x: 0,
    y: 0,
    width: 20,
    height: 10,
    rotation: 0,
    opacity: 1,
    fillColor: '#ffffff',
    strokeColor: '#111111',
    strokeWidth: 2,
    cornerStyle: 'square',
    cornerSize: 4,
    parallelogramOffset: 0,
    ...patch,
  }
}

describe('shapeConfig coordinate conversion', () => {
  it('exports shapes inside the spacer in header image coordinates', () => {
    const currentLayout = layout()
    const payload = shapeToTemplateConfigPayload(
      shape({ kind: 'ellipse', x: 20, y: currentLayout.headerModuleSpacer!.y + 10, width: 40, height: 20 }),
      currentLayout,
    )

    expect(payload).toMatchObject({
      coordinateSpace: 'header',
      kind: 'ellipse',
      x: 10,
      y: 55,
      width: 20,
      height: 10,
    })
  })

  it('omits shapes outside template export regions but can still emit canvas payloads', () => {
    const currentLayout = layout()
    const outside = shape({ x: 0, y: currentLayout.modules[0].rect.y + 2, width: 40, height: 20 })

    expect(shapeToTemplateConfigPayload(outside, currentLayout)).toBeNull()
    expect(shapeToConfigPayload(outside, currentLayout)).toMatchObject({
      coordinateSpace: 'canvas',
      x: outside.x,
      y: outside.y,
    })
  })

  it('exports a shape spanning the header and its adjacent spacer as one header region', () => {
    const currentLayout = layout()
    const payload = shapeToTemplateConfigPayload(shape({
      x: 20,
      y: currentLayout.header!.rect.height - 8,
      width: 40,
      height: 20,
      strokeWidth: 2,
    }), currentLayout)

    expect(payload).toMatchObject({
      coordinateSpace: 'header',
      x: 10,
      y: 46,
      width: 20,
      height: 10,
    })
  })

  it('uses the rotated visual bounds including stroke when assigning export regions', () => {
    const currentLayout = layout()
    const headerBottom = currentLayout.headerModuleSpacer!.y + currentLayout.headerModuleSpacer!.height
    const inside = shape({ x: 60, y: headerBottom - 30, width: 30, height: 20, rotation: 25, strokeWidth: 2 })
    const outsideAfterRotation = shape({
      x: 60,
      y: headerBottom - 20,
      width: 30,
      height: 18,
      rotation: 45,
      strokeWidth: 4,
    })

    expect(shapeToTemplateConfigPayload(inside, currentLayout)?.coordinateSpace).toBe('header')
    expect(shapeToTemplateConfigPayload(outsideAfterRotation, currentLayout)).toBeNull()
  })

  it('restores header and footer shape payloads to canvas coordinates', () => {
    const currentLayout = layout()
    const headerShape = configPayloadToShape({
      coordinateSpace: 'header',
      kind: 'triangle',
      x: 10,
      y: 55,
      width: 20,
      height: 10,
      rotation: 30,
      opacity: 0.5,
      fillColor: '#fff',
      strokeColor: '#111',
      strokeWidth: 1,
      cornerStyle: 'square',
      cornerSize: 0,
      parallelogramOffset: 0,
    }, currentLayout)
    const footerShape = configPayloadToShape({
      coordinateSpace: 'footer',
      kind: 'line',
      x: 10,
      y: 5,
      width: 20,
      height: 10,
      rotation: 0,
      opacity: 1,
      fillColor: 'transparent',
      strokeColor: '#111',
      strokeWidth: 2,
      cornerStyle: 'square',
      cornerSize: 0,
      parallelogramOffset: 0,
    }, currentLayout)

    expect(headerShape).toMatchObject({ x: 20, y: 110, width: 40, height: 20 })
    expect(footerShape).toMatchObject({
      x: currentLayout.footerAreaRect!.x + 10,
      y: currentLayout.footerAreaRect!.y + 5,
      width: 20,
      height: 10,
    })
  })
})
