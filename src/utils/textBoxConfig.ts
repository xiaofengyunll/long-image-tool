import type { TextBox } from '../types/textBox'
import type { ConfigTextBoxPayload, LongImageLayout, LayoutRect, TemplateExportRegion } from '../types/workspace'

const CONTAINMENT_EPSILON = 0.001

export function textBoxToConfigPayload(textBox: TextBox, layout: LongImageLayout): ConfigTextBoxPayload {
  const templatePayload = textBoxToTemplateConfigPayload(textBox, layout)
  if (templatePayload) {
    return templatePayload
  }

  return toCanvasPayload(textBox)
}

export function textBoxToTemplateConfigPayload(textBox: TextBox, layout: LongImageLayout): ConfigTextBoxPayload | null {
  const region = getContainingTemplateExportRegion(textBox, layout)
  if (!region) {
    return null
  }

  if (region.coordinateSpace === 'header' && layout.header && layout.header.scale > 0) {
    return textBoxToHeaderPayload(textBox, layout.header.rect, layout.header.scale)
  }

  if (region.coordinateSpace === 'footer') {
    return textBoxToFooterAreaPayload(textBox, region.rect)
  }

  return null
}

function textBoxToHeaderPayload(textBox: TextBox, headerRect: LayoutRect, scale: number): ConfigTextBoxPayload {
  return {
    coordinateSpace: 'header',
    text: textBox.text,
    x: (textBox.x - headerRect.x) / scale,
    y: (textBox.y - headerRect.y) / scale,
    width: textBox.width / scale,
    height: textBox.height / scale,
    style: textBox.style,
  }
}

function textBoxToFooterAreaPayload(textBox: TextBox, footerAreaRect: LayoutRect): ConfigTextBoxPayload {
  return {
    coordinateSpace: 'footer',
    text: textBox.text,
    x: textBox.x - footerAreaRect.x,
    y: textBox.y - footerAreaRect.y,
    width: textBox.width,
    height: textBox.height,
    style: textBox.style,
  }
}

export function configPayloadToTextBox(payload: ConfigTextBoxPayload, layout: LongImageLayout): Omit<TextBox, 'id'> {
  if (payload.coordinateSpace === 'header') {
    if (layout.header && layout.header.scale > 0) {
      return {
        text: payload.text,
        x: layout.header.rect.x + payload.x * layout.header.scale,
        y: layout.header.rect.y + payload.y * layout.header.scale,
        width: payload.width * layout.header.scale,
        height: payload.height * layout.header.scale,
        style: payload.style,
        anchor: {
          coordinateSpace: 'header',
          x: payload.x,
          y: payload.y,
          width: payload.width,
          height: payload.height,
        },
      }
    }
  }

  if (payload.coordinateSpace === 'footer') {
    const footerAreaRect = layout.footerAreaRect ?? layout.footer?.rect
    if (footerAreaRect) {
      return {
        text: payload.text,
        x: footerAreaRect.x + payload.x,
        y: footerAreaRect.y + payload.y,
        width: payload.width,
        height: payload.height,
        style: payload.style,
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

  return {
    text: payload.text,
    x: payload.x,
    y: payload.y,
    width: payload.width,
    height: payload.height,
    style: payload.style,
  }
}

function toCanvasPayload(textBox: TextBox): ConfigTextBoxPayload {
  return {
    coordinateSpace: 'canvas',
    text: textBox.text,
    x: textBox.x,
    y: textBox.y,
    width: textBox.width,
    height: textBox.height,
    style: textBox.style,
  }
}

function getContainingTemplateExportRegion(textBox: TextBox, layout: LongImageLayout): TemplateExportRegion | null {
  return layout.templateExportRegions.find((region) => containsTextBox(region.rect, textBox)) ?? null
}

function containsTextBox(container: LayoutRect, textBox: TextBox) {
  return containsRect(container, {
    x: textBox.x,
    y: textBox.y,
    width: textBox.width,
    height: textBox.height,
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
