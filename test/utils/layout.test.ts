import { describe, expect, it } from 'vitest'
import { computeCanvasWidth, computeLongImageLayout } from '../../src/utils/layout'
import { createDefaultSettings } from '../../src/utils/settings'
import type { ImageItem, ModuleItem, TemplateImage, WorkspaceSettings } from '../../src/types/workspace'

const file = new File(['x'], 'image.png', { type: 'image/png' })

function image(name: string, width: number, height: number): ImageItem {
  return {
    id: name,
    order: 1,
    name,
    relativePath: `module/${name}`,
    file,
    objectUrl: `blob:${name}`,
    width,
    height,
    size: file.size,
  }
}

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

function moduleItem(name: string, images: ImageItem[]): ModuleItem {
  return {
    id: name,
    order: 1,
    sourceName: name,
    title: name,
    images,
  }
}

function layoutSettings(): WorkspaceSettings {
  const settings = createDefaultSettings()
  settings.padding = { top: 0, right: 10, bottom: 0, left: 10 }
  settings.footerPadding = { top: 3, right: 20, bottom: 4, left: 10 }
  settings.modulePadding = { top: 5, right: 5, bottom: 5, left: 5 }
  settings.columns = 2
  settings.imageWidth = 100
  settings.imageGap = 10
  settings.titleHeight = 20
  settings.moduleGap = 30
  settings.headerModuleGap = 7
  settings.moduleFooterGap = 9
  settings.moduleBorderEnabled = true
  settings.moduleBorderWidth = 2
  settings.moduleBorderStyle = 'solid'
  return settings
}

describe('computeLongImageLayout', () => {
  it('places header, bordered modules, incomplete rows, and footer padding consistently', () => {
    const settings = layoutSettings()
    const layout = computeLongImageLayout({
      settings,
      headerImage: template('header.png', 508, 127),
      footerImage: template('footer.png', 400, 100),
      decorationImage: template('decoration.png', 20, 10),
      modules: [
        moduleItem('模块A', [image('1.png', 100, 100), image('2.png', 100, 200), image('3.png', 100, 100)]),
      ],
    })

    expect(computeCanvasWidth(settings)).toBe(244)
    expect(layout.header?.rect).toEqual({ x: 0, y: 0, width: 244, height: 61 })
    expect(layout.modules[0].rect).toEqual({ x: 10, y: 68, width: 224, height: 364 })
    expect(layout.modules[0].contentRect).toEqual({ x: 17, y: 75, width: 210, height: 350 })
    expect(layout.modules[0].rows[0].rect).toEqual({ x: 17, y: 105, width: 210, height: 100 })
    expect(layout.modules[0].rows[1].isLastIncompleteRow).toBe(true)
    expect(layout.modules[0].rows[1].imageWidth).toBe(210)
    expect(layout.footer?.rect).toEqual({ x: 10, y: 444, width: 214, height: 53.5 })
    expect(layout.footerAreaRect).toEqual({ x: 0, y: 441, width: 244, height: 60.5 })
    expect(layout.height).toBe(501.5)
    expect(layout.stats).toEqual({ moduleCount: 1, imageCount: 3, rowCount: 2 })
  })

  it('applies valid row crop ratios and ignores invalid rules', () => {
    const settings = layoutSettings()
    settings.rowCropRatios = [
      { row: 1, ratio: 8 },
      { row: 2, ratio: 0.5 },
    ]

    const layout = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: null,
      decorationImage: null,
      modules: [moduleItem('模块A', [image('1.png', 100, 100), image('2.png', 100, 100), image('3.png', 100, 300)])],
    })

    expect(layout.modules[0].rows[0].appliedCropRatio).toBeNull()
    expect(layout.modules[0].rows[0].cropHeight).toBe(100)
    expect(layout.modules[0].rows[1].appliedCropRatio).toBe(0.5)
    expect(layout.modules[0].rows[1].cropHeight).toBe(105)
  })

  it('keeps empty modules and excessive footer padding inside safe layout bounds', () => {
    const settings = layoutSettings()
    settings.footerPadding = { top: 2, right: 999, bottom: 3, left: 999 }

    const layout = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: template('footer.png', 100, 50),
      decorationImage: null,
      modules: [moduleItem('空模块', [])],
    })

    expect(layout.modules[0].rows).toHaveLength(0)
    expect(layout.modules[0].imageGridRect.height).toBe(0)
    expect(layout.footer?.rect.width).toBe(1)
    expect(layout.footer?.rect.x).toBe(243)
    expect(layout.footerAreaRect).toEqual({ x: 0, y: layout.modules[0].rect.y + layout.modules[0].rect.height + 9, width: 244, height: layout.height - (layout.modules[0].rect.y + layout.modules[0].rect.height + 9) })
    expect(layout.height).toBeCloseTo(layout.footer!.rect.y + layout.footer!.rect.height + 3)
  })

  it('uses the requested header blend height while keeping it inside the image', () => {
    const settings = layoutSettings()
    settings.headerTransitionEnabled = true
    settings.headerTransitionHeight = 40
    settings.footerTransitionEnabled = true
    settings.footerTransitionHeight = 30

    const layout = computeLongImageLayout({
      settings,
      headerImage: template('header.png', 244, 61),
      footerImage: template('footer.png', 214, 53.5),
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })

    expect(layout.header?.rect).toEqual({ x: 0, y: 0, width: 244, height: 61 })
    expect(layout.headerTransitionRect).toMatchObject({ x: 0, width: 244 })
    expect(layout.headerTransitionRect?.y).toBeCloseTo(41)
    expect(layout.headerTransitionRect?.height).toBe(20)
    expect(layout.headerTransitionTarget).toBe('module')
    expect(layout.modules[0].rect.y).toBe(68)
    expect(layout.footerTransitionRect?.y).toBe(layout.modules[0].rect.y + layout.modules[0].rect.height + 9 + 3)
    expect(layout.footer?.rect.y).toBe(layout.footerTransitionRect!.y + 30)
    expect(layout.footerAreaRect?.y).toBe(layout.footerTransitionRect!.y + layout.footerTransitionRect!.height)
    expect(layout.headerTransitionRect!.y + layout.headerTransitionRect!.height).toBe(layout.header!.rect.y + layout.header!.rect.height)
    expect(layout.modules[0].rect.y + layout.modules[0].rect.height).toBeLessThanOrEqual(layout.footerTransitionRect!.y)

    const tallHeaderLayout = computeLongImageLayout({
      settings,
      headerImage: template('tall-header.png', 244, 1000),
      footerImage: null,
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })
    expect(tallHeaderLayout.headerTransitionRect?.height).toBe(20)
    expect(tallHeaderLayout.modules[0].rect.y).toBe(1007)
  })

  it('inserts a reusable header spacer whenever a header and positive height exist', () => {
    const settings = layoutSettings()
    settings.headerModuleSpacerHeight = 40

    const layout = computeLongImageLayout({
      settings,
      headerImage: template('header.png', 244, 61),
      footerImage: null,
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })

    expect(layout.headerModuleSpacer).toEqual({ x: 0, y: 61, width: 244, height: 40 })
    expect(layout.headerTransitionTarget).toBe('headerModuleSpacer')
    expect(layout.headerTransitionRect!.y + layout.headerTransitionRect!.height).toBe(layout.headerModuleSpacer.y)
    expect(layout.modules[0].rect.y).toBe(61 + 40 + 7)
    expect(layout.templateExportRegions).toEqual([
      { type: 'header', coordinateSpace: 'header', rect: { x: 0, y: 0, width: 244, height: 101 } },
    ])

    const withoutActivityImages = computeLongImageLayout({
      settings,
      headerImage: template('header.png', 244, 61),
      footerImage: null,
      decorationImage: null,
      modules: [],
    })
    expect(withoutActivityImages.headerModuleSpacer).toEqual({ x: 0, y: 61, width: 244, height: 40 })
    expect(withoutActivityImages.headerTransitionTarget).toBe('headerModuleSpacer')
    expect(withoutActivityImages.height).toBe(101)
    expect(withoutActivityImages.templateExportRegions).toEqual([
      { type: 'header', coordinateSpace: 'header', rect: { x: 0, y: 0, width: 244, height: 101 } },
    ])

    const withoutHeader = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: null,
      decorationImage: null,
      modules: [],
    })
    expect(withoutHeader.headerModuleSpacer).toBeNull()
    expect(withoutHeader.height).toBe(0)

    settings.headerModuleSpacerHeight = 0
    const legacy = computeLongImageLayout({
      settings,
      headerImage: template('header.png', 244, 61),
      footerImage: null,
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })
    expect(legacy.headerModuleSpacer).toBeNull()
    expect(legacy.headerTransitionTarget).toBe('module')
    expect(legacy.modules[0].rect.y).toBe(68)
  })

  it('does not reserve transition space without the matching template and preserves legacy layout when disabled', () => {
    const settings = layoutSettings()
    const input = {
      settings,
      headerImage: template('header.png', 508, 127),
      footerImage: template('footer.png', 400, 100),
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    }
    const legacy = computeLongImageLayout(input)

    settings.headerTransitionEnabled = true
    settings.headerTransitionHeight = 300
    const headerOnly = computeLongImageLayout(input)
    expect(headerOnly.headerTransitionRect?.height).toBe(20)
    expect(headerOnly.footerTransitionRect).toBeNull()
    expect(headerOnly.modules[0].rect.y).toBe(legacy.modules[0].rect.y)

    const missingHeader = computeLongImageLayout({ ...input, headerImage: null })
    expect(missingHeader.headerTransitionRect).toBeNull()
  })

  it('keeps single-sided transitions valid without body modules', () => {
    const settings = layoutSettings()
    settings.headerTransitionEnabled = true
    settings.headerTransitionHeight = 24
    settings.footerTransitionEnabled = false

    const layout = computeLongImageLayout({
      settings,
      headerImage: template('header.png', 244, 61),
      footerImage: template('footer.png', 214, 53.5),
      decorationImage: null,
      modules: [],
    })

    expect(layout.headerTransitionRect?.height).toBe(20)
    expect(layout.headerTransitionRect!.y + layout.headerTransitionRect!.height).toBeCloseTo(61)
    expect(layout.footerTransitionRect).toBeNull()
    expect(layout.footer?.rect.y).toBe(61 + 3)
    expect(layout.height).toBeCloseTo(layout.footer!.rect.y + layout.footer!.rect.height + 4)
  })

  it('scales footer display dimensions by footerImageScale when image fits within available width', () => {
    const settings = layoutSettings()
    // Use a small footer image so it does not hit the fitScale clamp.
    const footerImg = template('small-footer.png', 100, 50)

    const layoutScale1 = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: footerImg,
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })
    // At scale 1 the image fits: availableWidth = 244 - 10 - 20 = 214, image=100x50
    expect(layoutScale1.footer?.rect.width).toBe(100)
    expect(layoutScale1.footer?.rect.height).toBe(50)

    settings.footerImageScale = 2
    const layoutScale2 = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: footerImg,
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })
    // Scale 2 doubles display: 200x100, still fits
    expect(layoutScale2.footer?.rect.width).toBe(200)
    expect(layoutScale2.footer?.rect.height).toBe(100)

    settings.footerImageScale = 0.5
    const layoutScaleHalf = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: footerImg,
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })
    // Scale 0.5 halves display: 50x25
    expect(layoutScaleHalf.footer?.rect.width).toBe(50)
    expect(layoutScaleHalf.footer?.rect.height).toBe(25)
  })

  it('clamps footer display width to available width regardless of footerImageScale', () => {
    const settings = layoutSettings()
    // footerPadding left=10 right=20, canvasWidth=244 => availableWidth=214
    // At scale 1: 400x100 fits to 214x53.5 (constrained by width)
    settings.footerImageScale = 1
    const layoutScale1 = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: template('footer.png', 400, 100),
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })
    expect(layoutScale1.footer?.rect.width).toBeCloseTo(214)
    expect(layoutScale1.footer?.rect.height).toBeCloseTo(53.5)

    // At scale 2: 800x200 still fits to same 214x53.5 (aspect ratio preserved)
    settings.footerImageScale = 2
    const layoutScale2 = computeLongImageLayout({
      settings,
      headerImage: null,
      footerImage: template('footer.png', 400, 100),
      decorationImage: null,
      modules: [moduleItem('模块A', [])],
    })
    expect(layoutScale2.footer?.rect.width).toBeCloseTo(214)
    expect(layoutScale2.footer?.rect.height).toBeCloseTo(53.5)
    expect(layoutScale2.footer?.rect.x).toBe(10)
  })
})
