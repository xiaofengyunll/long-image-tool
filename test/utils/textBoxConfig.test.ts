import { describe, expect, it } from 'vitest'
import { configPayloadToTextBox, textBoxToConfigPayload, textBoxToTemplateConfigPayload } from '../../src/utils/textBoxConfig'
import { computeLongImageLayout } from '../../src/utils/layout'
import { createDefaultSettings } from '../../src/utils/settings'
import { createDefaultTextBoxStyle, type TextBox } from '../../src/types/textBox'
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

  return computeLongImageLayout({
    settings,
    modules: [],
    headerImage: template('header.png', 100, 50),
    footerImage: template('footer.png', 80, 40),
    decorationImage: null,
    textBoxes: [],
  })
}

function textBox(patch: Partial<TextBox>): TextBox {
  return {
    id: 'text-1',
    text: 'Hello',
    x: 0,
    y: 0,
    width: 20,
    height: 10,
    style: createDefaultTextBoxStyle(),
    ...patch,
  }
}

describe('textBoxConfig coordinate conversion', () => {
  it('exports text boxes fully inside the header in header image coordinates', () => {
    const currentLayout = layout()
    const payload = textBoxToConfigPayload(textBox({ x: 20, y: 10, width: 40, height: 20 }), currentLayout)

    expect(payload.coordinateSpace).toBe('header')
    expect(payload.x).toBe(10)
    expect(payload.y).toBe(5)
    expect(payload.width).toBe(20)
    expect(payload.height).toBe(10)
  })

  it('exports text boxes fully inside the footer in footer area coordinates', () => {
    const currentLayout = layout()
    const footer = currentLayout.footer!
    const payload = textBoxToConfigPayload(
      textBox({
        x: footer.rect.x + 20,
        y: footer.rect.y + 10,
        width: 20,
        height: 10,
      }),
      currentLayout,
    )

    expect(payload.coordinateSpace).toBe('footer')
    expect(payload.x).toBe(footer.rect.x + 20)
    expect(payload.y).toBe(footer.rect.y + 10 - currentLayout.footerAreaRect!.y)
    expect(payload.width).toBe(20)
    expect(payload.height).toBe(10)
  })

  it('exports text boxes inside the footer area even when outside the footer image', () => {
    const currentLayout = layout()
    const payload = textBoxToTemplateConfigPayload(
      textBox({
        x: currentLayout.footerAreaRect!.x + 4,
        y: currentLayout.footerAreaRect!.y + 2,
        width: 20,
        height: 6,
      }),
      currentLayout,
    )

    expect(payload).toMatchObject({
      coordinateSpace: 'footer',
      x: 4,
      y: 2,
      width: 20,
      height: 6,
    })
  })

  it('exports text boxes inside the header-module spacer in header coordinates', () => {
    const settings = createDefaultSettings()
    settings.columns = 1
    settings.imageWidth = 200
    settings.padding = { top: 0, right: 0, bottom: 0, left: 0 }
    settings.modulePadding = { top: 0, right: 0, bottom: 0, left: 0 }
    settings.headerModuleSpacerHeight = 30
    const currentLayout = computeLongImageLayout({
      settings,
      modules: [{ id: 'm1', order: 1, sourceName: 'm1', title: 'm1', images: [] }],
      headerImage: template('header.png', 100, 50),
      footerImage: null,
      decorationImage: null,
      textBoxes: [],
    })

    const payload = textBoxToTemplateConfigPayload(
      textBox({ x: 20, y: currentLayout.headerModuleSpacer!.y + 4, width: 40, height: 10 }),
      currentLayout,
    )

    expect(payload).toMatchObject({
      coordinateSpace: 'header',
      x: 10,
      y: 52,
      width: 20,
      height: 5,
    })

    const spanningPayload = textBoxToTemplateConfigPayload(
      textBox({ x: 20, y: currentLayout.header!.rect.height - 6, width: 40, height: 18 }),
      currentLayout,
    )
    expect(spanningPayload).toMatchObject({
      coordinateSpace: 'header',
      x: 10,
      y: 47,
      width: 20,
      height: 9,
    })

    const crossingIntoModules = textBoxToTemplateConfigPayload(
      textBox({ x: 20, y: currentLayout.headerModuleSpacer!.y + 20, width: 40, height: 20 }),
      currentLayout,
    )
    expect(crossingIntoModules).toBeNull()
  })

  it('keeps text boxes outside template images in canvas coordinates', () => {
    const payload = textBoxToConfigPayload(textBox({ x: 0, y: 999, width: 40, height: 20 }), layout())

    expect(payload.coordinateSpace).toBe('canvas')
    expect(payload.x).toBe(0)
    expect(payload.y).toBe(999)
  })

  it('omits text boxes outside template images for config export payloads', () => {
    const payload = textBoxToTemplateConfigPayload(textBox({ x: 0, y: 999, width: 40, height: 20 }), layout())

    expect(payload).toBeNull()
  })

  it('restores header and footer text boxes to the current canvas coordinates', () => {
    const currentLayout = layout()
    const headerTextBox = configPayloadToTextBox(
      {
        coordinateSpace: 'header',
        text: 'Header',
        x: 10,
        y: 5,
        width: 20,
        height: 10,
        style: createDefaultTextBoxStyle(),
      },
      currentLayout,
    )
    const footerTextBox = configPayloadToTextBox(
      {
        coordinateSpace: 'footer',
        text: 'Footer',
        x: 10,
        y: 5,
        width: 20,
        height: 10,
        style: createDefaultTextBoxStyle(),
      },
      currentLayout,
    )

    expect(headerTextBox).toMatchObject({ x: 20, y: 10, width: 40, height: 20 })
    expect(footerTextBox).toMatchObject({
      x: currentLayout.footerAreaRect!.x + 10,
      y: currentLayout.footerAreaRect!.y + 5,
      width: 20,
      height: 10,
      anchor: {
        coordinateSpace: 'footer',
        x: 10,
        y: 5,
        width: 20,
        height: 10,
      },
    })
  })
})
