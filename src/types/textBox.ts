export interface TextBoxStyle {
  fontFamily: string
  fontSize: number
  lineHeight: number
  color: string
  bold: boolean
  italic: boolean
  textAlign: 'left' | 'center' | 'right'
}

export interface TextBoxAnchor {
  coordinateSpace: 'header' | 'footer'
  x: number
  y: number
  width: number
  height: number
}

export interface TextBox {
  id: string
  text: string
  x: number
  y: number
  width: number
  height: number
  style: TextBoxStyle
  anchor?: TextBoxAnchor
}

export function createDefaultTextBoxStyle(): TextBoxStyle {
  return {
    fontFamily: 'sans-serif',
    fontSize: 14,
    lineHeight: 1,
    color: '#20242a',
    bold: false,
    italic: false,
    textAlign: 'left',
  }
}

export function normalizeTextBoxStyle(style: Partial<TextBoxStyle> | undefined): TextBoxStyle {
  const defaultStyle = createDefaultTextBoxStyle()
  return {
    ...defaultStyle,
    ...style,
    fontSize: Number.isFinite(style?.fontSize) ? Math.max(4, Number(style!.fontSize)) : defaultStyle.fontSize,
    lineHeight: Number.isFinite(style?.lineHeight)
      ? Math.max(0.8, Math.min(3, Number(style!.lineHeight)))
      : defaultStyle.lineHeight,
    bold: Boolean(style?.bold),
    italic: Boolean(style?.italic),
    textAlign: style?.textAlign === 'center' || style?.textAlign === 'right' ? style.textAlign : 'left',
  }
}

export function generateTextBoxId(): string {
  return `text-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}
