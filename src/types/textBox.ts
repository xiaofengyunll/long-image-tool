export interface TextBoxStyle {
  fontFamily: string
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  textAlign: 'left' | 'center' | 'right'
}

export interface TextBox {
  id: string
  text: string
  x: number
  y: number
  width: number
  height: number
  style: TextBoxStyle
}

export function createDefaultTextBoxStyle(): TextBoxStyle {
  return {
    fontFamily: 'sans-serif',
    fontSize: 24,
    color: '#20242a',
    bold: false,
    italic: false,
    textAlign: 'left',
  }
}

export function generateTextBoxId(): string {
  return `text-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}
