/**
 * Convert screen coordinates to canvas coordinates, accounting for CSS transform scale.
 * @param screenX - Mouse X relative to the viewport
 * @param screenY - Mouse Y relative to the viewport
 * @param canvasRect - The canvas element's bounding rect (from getBoundingClientRect())
 * @param scale - The current preview scale factor (e.g. 0.58)
 * @returns Canvas-space coordinates { x, y }
 */
export function screenToCanvas(
  screenX: number,
  screenY: number,
  canvasRect: DOMRect,
  scale: number
): { x: number; y: number } {
  return {
    x: (screenX - canvasRect.left) / scale,
    y: (screenY - canvasRect.top) / scale,
  }
}

import type { TextBox } from '../types/textBox'
import type { PlacedShapeElement } from '../types/shape'

type TextBoxRect = Pick<TextBox, 'id' | 'x' | 'y' | 'width' | 'height'>

/**
 * Find the top-most text box at the given canvas coordinates.
 * Iterates from the END of the array (top-most / last drawn wins).
 * @param x - Canvas-space X coordinate
 * @param y - Canvas-space Y coordinate
 * @param textBoxes - Array of text box rects (from store.textBoxes)
 * @returns The matching TextBoxRect or null
 */
export function hitTestTextBox(
  x: number,
  y: number,
  textBoxes: TextBoxRect[]
): TextBoxRect | null {
  for (let i = textBoxes.length - 1; i >= 0; i--) {
    const tb = textBoxes[i]
    if (x >= tb.x && x <= tb.x + tb.width && y >= tb.y && y <= tb.y + tb.height) {
      return tb
    }
  }
  return null
}

export function hitTestShape(
  x: number,
  y: number,
  shapes: PlacedShapeElement[],
): PlacedShapeElement | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i]!
    const local = toShapeLocalPoint(x, y, shape)
    const hotZone = shape.kind === 'line' ? Math.max(8, shape.strokeWidth + 6) : 0
    if (
      local.x >= -hotZone &&
      local.x <= shape.width + hotZone &&
      local.y >= -hotZone &&
      local.y <= shape.height + hotZone
    ) {
      return shape
    }
  }
  return null
}

function toShapeLocalPoint(x: number, y: number, shape: PlacedShapeElement) {
  const centerX = shape.x + shape.width / 2
  const centerY = shape.y + shape.height / 2
  const radians = (-shape.rotation * Math.PI) / 180
  const dx = x - centerX
  const dy = y - centerY
  return {
    x: dx * Math.cos(radians) - dy * Math.sin(radians) + shape.width / 2,
    y: dx * Math.sin(radians) + dy * Math.cos(radians) + shape.height / 2,
  }
}

/**
 * Check if text content is visually empty (empty string or whitespace-only).
 * @param text - The text content to check
 * @returns true if the text is empty or only whitespace
 */
export function isContentEmpty(text: string): boolean {
  return text.trim().length === 0
}
