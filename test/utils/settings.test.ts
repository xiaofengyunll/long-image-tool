import { describe, expect, it } from 'vitest'
import {
  areRenderSettingsEqual,
  areSettingsEqual,
  cloneSettings,
  createDefaultSettings,
  DEFAULT_TITLE_FONT_ID,
  DEFAULT_TITLE_FONT_NAME,
  normalizeImportedSettings,
} from '../../src/utils/settings'
import { BUILT_IN_TITLE_FONTS } from '../../src/types/workspace'

describe('settings normalization', () => {
  it('clones nested settings without sharing mutable references', () => {
    const settings = createDefaultSettings()
    settings.moduleChamferCorners = ['topLeft', 'topRight']

    const cloned = cloneSettings(settings)
    cloned.padding.left = 99
    cloned.moduleChamferCorners.push('bottomLeft')

    expect(settings.padding.left).toBe(24)
    expect(settings.moduleChamferCorners).toEqual(['topLeft', 'topRight'])
  })

  it('fills missing legacy fields and falls back unsafe values', () => {
    const normalized = normalizeImportedSettings({
      backgroundColor: '',
      padding: { top: 20, left: 12, right: -1 },
      footerPadding: { top: 4, right: 5 },
      footerBackgroundColor: '',
      columns: 2.9,
      imageWidth: -100,
      moduleBorderEnabled: true,
      moduleBorderStyle: 'double',
      titleFontId: 'bad-id',
      titleFontName: 'Papyrus',
      rowCropRatios: '1:0.75\n2=3\n3:9\nabc',
      exportFormat: 'jpg',
      jpegQuality: 0.2,
      exportPixelRatio: 9,
      targetFileSizeMb: 0,
      headerTransitionHeight: 300,
    })

    expect(normalized.backgroundColor).toBe('#f5f7fb')
    expect(normalized.padding).toEqual({ top: 0, right: 24, bottom: 0, left: 12 })
    expect(normalized.footerPadding).toEqual({ top: 4, right: 5, bottom: 0, left: 0 })
    expect(normalized.footerBackgroundColor).toBeNull()
    expect(normalizeImportedSettings({ footerBackgroundColor: '  #123456  ' }).footerBackgroundColor).toBe('#123456')
    expect(normalized.columns).toBe(2)
    expect(normalized.imageWidth).toBe(320)
    expect(normalized.moduleBorderEnabled).toBe(true)
    expect(normalized.moduleBorderStyle).toBe('solid')
    expect(normalized.titleFontId).toBe(DEFAULT_TITLE_FONT_ID)
    expect(normalized.titleFontName).toBe(DEFAULT_TITLE_FONT_NAME)
    expect(normalized.imageHeight).toBe(320)
    expect(normalized.rowCropRatios).toBeUndefined()
    expect(normalized.exportFormat).toBe('jpg')
    expect(normalized.jpegQuality).toBe(1)
    expect(normalized.exportPixelRatio).toBe(1)
    expect(normalized.targetFileSizeMb).toBe(20)
    expect(normalized.headerTransitionHeight).toBe(20)
  })

  it('defines stable built-in font IDs and migrates legacy font family names', () => {
    expect(BUILT_IN_TITLE_FONTS.map((font) => font.id)).toEqual([
      'builtin:system-sans-serif',
      'builtin:microsoft-yahei',
      'builtin:simsun',
      'builtin:simhei',
      'builtin:kaiti',
      'builtin:fangsong',
      'builtin:arial',
      'builtin:helvetica',
      'builtin:times-new-roman',
      'builtin:georgia',
      'builtin:verdana',
    ])

    expect(normalizeImportedSettings({ titleFontFamily: '  georgia  ' })).toMatchObject({
      titleFontId: 'builtin:georgia',
      titleFontName: 'Georgia',
    })
    expect(normalizeImportedSettings({ titleFontFamily: 'Unknown Font' })).toMatchObject({
      titleFontId: DEFAULT_TITLE_FONT_ID,
      titleFontName: DEFAULT_TITLE_FONT_NAME,
    })
  })

  it('normalizes font references by ID without matching unknown IDs by name', () => {
    expect(
      normalizeImportedSettings({
        titleFontId: 'builtin:arial',
        titleFontName: 'Wrong snapshot',
      }),
    ).toMatchObject({
      titleFontId: 'builtin:arial',
      titleFontName: 'Arial',
    })

    expect(
      normalizeImportedSettings({
        titleFontId: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
        titleFontName: '  Custom Font  ',
      }),
    ).toMatchObject({
      titleFontId: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
      titleFontName: 'Custom Font',
    })

    expect(
      normalizeImportedSettings({
        titleFontId: 'missing-font-id',
        titleFontName: 'Arial',
      }),
    ).toMatchObject({
      titleFontId: DEFAULT_TITLE_FONT_ID,
      titleFontName: DEFAULT_TITLE_FONT_NAME,
    })
  })

  it('covers stage 8 defaults, cloning, full comparison, and render comparison', () => {
    const defaults = createDefaultSettings()
    expect(defaults).toMatchObject({
      titleFontId: DEFAULT_TITLE_FONT_ID,
      titleFontName: DEFAULT_TITLE_FONT_NAME,
      exportScaleMode: 'auto',
      exportPixelRatio: 1,
      exportWidthEnabled: false,
      exportWidth: 750,
      jpegQuality: 1,
      targetFileSizeEnabled: true,
      targetFileSizeMb: 20,
      headerTransitionEnabled: true,
      headerTransitionHeight: 20,
      headerModuleSpacerHeight: 0,
      footerTransitionEnabled: false,
      footerTransitionHeight: 20,
      footerBackgroundColor: null,
      footerImageScale: 1,
    })

    const cloned = cloneSettings(defaults)
    expect(areSettingsEqual(defaults, cloned)).toBe(true)
    expect(areRenderSettingsEqual(defaults, cloned)).toBe(true)

    cloned.exportFileName = 'custom-export-name'
    expect(areSettingsEqual(defaults, cloned)).toBe(false)
    expect(areRenderSettingsEqual(defaults, cloned)).toBe(true)

    cloned.exportFileName = defaults.exportFileName
    cloned.targetFileSizeEnabled = false
    expect(areSettingsEqual(defaults, cloned)).toBe(false)
    expect(areRenderSettingsEqual(defaults, cloned)).toBe(true)

    cloned.targetFileSizeEnabled = true
    cloned.footerBackgroundColor = '#123456'
    expect(areSettingsEqual(defaults, cloned)).toBe(false)
    expect(areRenderSettingsEqual(defaults, cloned)).toBe(false)

    cloned.footerBackgroundColor = defaults.footerBackgroundColor
    cloned.headerTransitionEnabled = false
    expect(areSettingsEqual(defaults, cloned)).toBe(false)
    expect(areRenderSettingsEqual(defaults, cloned)).toBe(false)

    cloned.headerTransitionEnabled = defaults.headerTransitionEnabled
    cloned.headerModuleSpacerHeight = 24
    expect(areSettingsEqual(defaults, cloned)).toBe(false)
    expect(areRenderSettingsEqual(defaults, cloned)).toBe(false)
  })

  it('normalizes header module spacer height as a non-negative optional field', () => {
    expect(normalizeImportedSettings({ headerModuleSpacerHeight: 48 }).headerModuleSpacerHeight).toBe(48)
    expect(normalizeImportedSettings({ headerModuleSpacerHeight: -1 }).headerModuleSpacerHeight).toBe(0)
    expect(normalizeImportedSettings({ headerModuleSpacerHeight: Number.POSITIVE_INFINITY }).headerModuleSpacerHeight).toBe(0)
  })

  it('normalizes out-of-range footerImageScale to default', () => {
    expect(normalizeImportedSettings({ footerImageScale: -1 }).footerImageScale).toBe(1)
    expect(normalizeImportedSettings({ footerImageScale: 0 }).footerImageScale).toBe(1)
    expect(normalizeImportedSettings({ footerImageScale: 0.05 }).footerImageScale).toBe(1)
    expect(normalizeImportedSettings({ footerImageScale: 5 }).footerImageScale).toBe(1)
    expect(normalizeImportedSettings({ footerImageScale: 10 }).footerImageScale).toBe(1)
  })

  it('normalizes out-of-range exportWidth to default', () => {
    expect(normalizeImportedSettings({ exportWidthEnabled: true, exportWidth: 50 }).exportWidth).toBe(750)
    expect(normalizeImportedSettings({ exportWidthEnabled: true, exportWidth: 0 }).exportWidth).toBe(750)
    expect(normalizeImportedSettings({ exportWidthEnabled: true, exportWidth: 20000 }).exportWidth).toBe(750)
    expect(normalizeImportedSettings({ exportWidthEnabled: true, exportWidth: 101 }).exportWidth).toBe(101)
    expect(normalizeImportedSettings({ exportWidthEnabled: true, exportWidth: 9999 }).exportWidth).toBe(9999)
  })

  it('accepts valid footerImageScale values within range', () => {
    expect(normalizeImportedSettings({ footerImageScale: 0.1 }).footerImageScale).toBe(0.1)
    expect(normalizeImportedSettings({ footerImageScale: 1 }).footerImageScale).toBe(1)
    expect(normalizeImportedSettings({ footerImageScale: 2 }).footerImageScale).toBe(2)
    expect(normalizeImportedSettings({ footerImageScale: 3 }).footerImageScale).toBe(3)
  })
})
