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

  it('places enabled transitions in the body without covering templates or modules', () => {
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
    expect(layout.headerTransitionRect).toEqual({ x: 0, y: 61, width: 244, height: 40 })
    expect(layout.modules[0].rect.y).toBe(108)
    expect(layout.footerTransitionRect?.y).toBe(layout.modules[0].rect.y + layout.modules[0].rect.height + 9 + 3)
    expect(layout.footer?.rect.y).toBe(layout.footerTransitionRect!.y + 30)
    expect(layout.footerAreaRect?.y).toBe(layout.footerTransitionRect!.y + layout.footerTransitionRect!.height)
    expect(layout.headerTransitionRect!.y + layout.headerTransitionRect!.height).toBeLessThanOrEqual(layout.modules[0].rect.y)
    expect(layout.modules[0].rect.y + layout.modules[0].rect.height).toBeLessThanOrEqual(layout.footerTransitionRect!.y)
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
    expect(headerOnly.headerTransitionRect?.height).toBe(240)
    expect(headerOnly.footerTransitionRect).toBeNull()
    expect(headerOnly.modules[0].rect.y).toBe(legacy.modules[0].rect.y + 240)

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

    expect(layout.headerTransitionRect).toEqual({ x: 0, y: 61, width: 244, height: 24 })
    expect(layout.footerTransitionRect).toBeNull()
    expect(layout.footer?.rect.y).toBe(61 + 24 + 3)
    expect(layout.height).toBeCloseTo(layout.footer!.rect.y + layout.footer!.rect.height + 4)
  })
})
