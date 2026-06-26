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

/**
 * Check if text content is visually empty (empty string or whitespace-only).
 * @param text - The text content to check
 * @returns true if the text is empty or only whitespace
 */
export function isContentEmpty(text: string): boolean {
  return text.trim().length === 0
}
