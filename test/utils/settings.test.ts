import { describe, expect, it } from 'vitest'
import { cloneSettings, createDefaultSettings, normalizeImportedSettings } from '../../src/utils/settings'

describe('settings normalization', () => {
  it('clones nested settings without sharing mutable references', () => {
    const settings = createDefaultSettings()
    settings.rowCropRatios = [{ row: 1, ratio: 0.75 }]

    const cloned = cloneSettings(settings)
    cloned.padding.left = 99
    cloned.rowCropRatios[0].ratio = 0.5

    expect(settings.padding.left).toBe(24)
    expect(settings.rowCropRatios[0].ratio).toBe(0.75)
  })

  it('fills missing legacy fields and falls back unsafe values', () => {
    const normalized = normalizeImportedSettings({
      backgroundColor: '',
      padding: { top: 20, left: 12, right: -1 },
      footerPadding: { top: 4, right: 5 },
      columns: 2.9,
      imageWidth: -100,
      moduleBorderEnabled: true,
      moduleBorderStyle: 'double',
      titleFontFamily: 'Papyrus',
      rowCropRatios: '1:0.75\n2=3\n3:9\nabc',
      exportFormat: 'jpg',
      jpegQuality: 0.2,
    })

    expect(normalized.backgroundColor).toBe('#f5f7fb')
    expect(normalized.padding).toEqual({ top: 0, right: 24, bottom: 0, left: 12 })
    expect(normalized.footerPadding).toEqual({ top: 4, right: 5, bottom: 0, left: 0 })
    expect(normalized.columns).toBe(2)
    expect(normalized.imageWidth).toBe(320)
    expect(normalized.moduleBorderEnabled).toBe(true)
    expect(normalized.moduleBorderStyle).toBe('solid')
    expect(normalized.titleFontFamily).toBe('Microsoft YaHei')
    expect(normalized.rowCropRatios).toEqual([
      { row: 1, ratio: 0.75 },
      { row: 2, ratio: 3 },
    ])
    expect(normalized.exportFormat).toBe('jpg')
    expect(normalized.jpegQuality).toBe(1)
  })

  it('converts object and array row crop formats with last duplicate taking precedence', () => {
    expect(
      normalizeImportedSettings({
        rowCropRatios: {
          2: 0.5,
          1: 0.75,
        },
      }).rowCropRatios,
    ).toEqual([
      { row: 1, ratio: 0.75 },
      { row: 2, ratio: 0.5 },
    ])

    expect(
      normalizeImportedSettings({
        rowCropRatios: [
          { row: 1, ratio: 0.6 },
          { row: 1, ratio: 0.8 },
          { row: 0, ratio: 0.9 },
        ],
      }).rowCropRatios,
    ).toEqual([{ row: 1, ratio: 0.8 }])
  })
})
