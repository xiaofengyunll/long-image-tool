import { describe, expect, it } from 'vitest'
import type { PsbLayerNode } from '../../src/types/psb'
import { DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG } from '../../src/types/psb'
import {
  derivePsbTemplateConfigPatch,
  flattenPsbLayerTree,
  matchPsbTemplateLayer,
  matchPsbTemplateLayers,
} from '../../src/utils/psbTemplate'

function layer(
  id: string,
  name: string,
  visible = true,
  children: PsbLayerNode[] = [],
  overrides: Partial<Omit<PsbLayerNode, 'id' | 'name' | 'visible' | 'children'>> = {},
): PsbLayerNode {
  return {
    id,
    name,
    visible,
    opacity: 255,
    bbox: {
      top: 0,
      left: 0,
      bottom: 10,
      right: 10,
    },
    colors: {
      label: null,
      fill: null,
      stroke: null,
      text: null,
    },
    shape: {
      cornerRadius: null,
    },
    children,
    ...overrides,
  }
}

describe('psbTemplate layer matching', () => {
  it('flattens nested PSB layers in traversal order', () => {
    const layers = [
      layer('group-a', 'Group A', true, [layer('child-a1', 'Child A1'), layer('child-a2', 'Child A2')]),
      layer('group-b', 'Group B', true, [layer('child-b1', 'Child B1', true, [layer('grand-b1', 'Grand B1')])]),
    ]

    expect(flattenPsbLayerTree(layers).map((item) => item.id)).toEqual([
      'group-a',
      'child-a1',
      'child-a2',
      'group-b',
      'child-b1',
      'grand-b1',
    ])
  })

  it('uses case-insensitive exact matching after trimming names', () => {
    const matchedLayer = matchPsbTemplateLayer([layer('header-1', '  头图  ')], 'header', '头图')

    expect(matchedLayer).toEqual({
      role: 'header',
      configuredName: '头图',
      layerId: 'header-1',
      layerName: '  头图  ',
      matched: true,
    })

    expect(matchPsbTemplateLayer([layer('footer-1', 'Footer')], 'footer', ' footer ').layerId).toBe('footer-1')
    expect(matchPsbTemplateLayer([layer('header-bg', '头图背景')], 'header', '头图').matched).toBe(false)
  })

  it('prefers visible layers and then traversal order for duplicate names', () => {
    const layers = [
      layer('hidden-first', '模块背景', false),
      layer('visible-first', '模块背景', true),
      layer('visible-second', '模块背景', true),
    ]

    expect(matchPsbTemplateLayer(layers, 'moduleBackground', '模块背景')).toMatchObject({
      layerId: 'visible-first',
      matched: true,
    })
  })

  it('uses the first hidden layer when duplicate matches are all hidden', () => {
    const layers = [layer('hidden-first', '尾图', false), layer('hidden-second', '尾图', false)]

    expect(matchPsbTemplateLayer(layers, 'footer', '尾图')).toMatchObject({
      layerId: 'hidden-first',
      matched: true,
    })
  })

  it('returns explainable unmatched results without throwing', () => {
    expect(matchPsbTemplateLayer([layer('header-1', '头图')], 'footer', '尾图')).toEqual({
      role: 'footer',
      configuredName: '尾图',
      layerId: null,
      layerName: null,
      matched: false,
    })
    expect(matchPsbTemplateLayer([layer('header-1', '头图')], 'header', '   ')).toMatchObject({
      role: 'header',
      configuredName: '   ',
      matched: false,
    })
  })

  it('matches all default template roles without including divider config', () => {
    const layers = [
      layer('header', '头图'),
      layer('footer', '尾图'),
      layer('container', '内容区/模块容器'),
      layer('module-bg', '模块背景'),
      layer('decoration', '模块标题饰图'),
      layer('divider', '分割线'),
    ]

    const matches = matchPsbTemplateLayers(layers)

    expect(matches).toHaveLength(5)
    expect(matches.map((match) => match.role)).toEqual([
      'header',
      'footer',
      'contentContainer',
      'moduleBackground',
      'moduleTitleDecoration',
    ])
    expect(matches.every((match) => match.matched)).toBe(true)
    expect(Object.values(DEFAULT_PSB_TEMPLATE_LAYER_NAME_CONFIG)).not.toContain('分割线')
  })
})

describe('psbTemplate config derivation', () => {
  it('derives a conservative settings patch from matched PSB metadata and exported images', async () => {
    const layers = [
      layer('document-bg', '背景', true, [], {
        bbox: { top: 0, left: 0, bottom: 900, right: 500 },
        colors: {
          label: null,
          fill: { colorSpace: 'RGB', components: [250, 250, 250], hex: '#FAFAFA' },
          stroke: null,
          text: null,
        },
      }),
      layer('header', '头图', true, [], {
        bbox: { top: 0, left: 0, bottom: 120, right: 500 },
      }),
      layer(
        'container-1',
        '内容区/模块容器',
        true,
        [
          layer('module-bg', '模块背景', true, [], {
            bbox: { top: 140, left: 24, bottom: 420, right: 476 },
            colors: {
              label: null,
              fill: { colorSpace: 'RGB', components: [255, 255, 255], hex: '#FFFFFF' },
              stroke: { colorSpace: 'RGB', components: [17, 24, 39], hex: '#111827' },
              text: null,
            },
            shape: {
              cornerRadius: 12.4,
            },
          }),
          layer('decoration', '模块标题饰图', true, [], {
            bbox: { top: 156, left: 44, bottom: 220, right: 456 },
            colors: {
              label: null,
              fill: { colorSpace: 'RGB', components: [231, 241, 255], hex: '#E7F1FF' },
              stroke: null,
              text: null,
            },
            shape: {
              cornerRadius: { topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
            },
          }),
          layer('title-text', '标题文字', true, [], {
            bbox: { top: 174, left: 180, bottom: 204, right: 320 },
            colors: {
              label: null,
              fill: null,
              stroke: null,
              text: { colorSpace: 'RGB', components: [34, 34, 34], hex: '#222222' },
            },
          }),
          layer('image-1', '活动图占位 1', true, [], {
            bbox: { top: 236, left: 44, bottom: 296, right: 174 },
            shape: { cornerRadius: 6 },
          }),
          layer('image-2', '活动图占位 2', true, [], {
            bbox: { top: 236, left: 186, bottom: 296, right: 316 },
            shape: { cornerRadius: 6 },
          }),
          layer('image-3', '活动图占位 3', true, [], {
            bbox: { top: 236, left: 328, bottom: 296, right: 458 },
            shape: { cornerRadius: 6 },
          }),
          layer('image-4', '活动图占位 4', true, [], {
            bbox: { top: 336, left: 44, bottom: 396, right: 174 },
            shape: { cornerRadius: 6 },
          }),
        ],
        {
          bbox: { top: 140, left: 24, bottom: 420, right: 476 },
        },
      ),
      layer('container-2', '内容区/模块容器', true, [], {
        bbox: { top: 452, left: 24, bottom: 732, right: 476 },
      }),
      layer('footer', '尾图', true, [], {
        bbox: { top: 760, left: 0, bottom: 880, right: 500 },
      }),
    ]
    const matches = matchPsbTemplateLayers(layers)
    const exportedLayerIds: string[] = []

    const patch = await derivePsbTemplateConfigPatch({
      sourcePath: 'template.psb',
      parseResult: {
        version: 1,
        source: { path: 'template.psb', fileSize: 100 },
        document: { format: 'PSB', width: 500, height: 900, depth: 8, colorMode: 'RGB' },
        layers,
        warnings: [],
        errors: [],
      },
      matches,
      exportLayerImage: async (_path, layerId) => {
        exportedLayerIds.push(layerId)
        return {
          name: `${layerId}.png`,
          mimeType: 'image/png',
          width: 20,
          height: 10,
          byteLength: 88,
          dataUrl: `data:image/png;base64,${layerId}`,
        }
      },
    })

    expect(patch.settings).toMatchObject({
      backgroundColor: '#FAFAFA',
      padding: { top: 0, right: 24, bottom: 0, left: 24 },
      headerModuleGap: 20,
      moduleFooterGap: 28,
      footerPadding: { top: 0, right: 0, bottom: 20, left: 0 },
      moduleGap: 32,
      modulePadding: { top: 16, right: 18, bottom: 24, left: 20 },
      titleHeight: 64,
      moduleBackgroundColor: '#FFFFFF',
      moduleBorderEnabled: true,
      moduleBorderColor: '#111827',
      moduleBorderStyle: 'solid',
      moduleRadius: 12,
      titleColor: '#222222',
      titleBackgroundColor: '#E7F1FF',
      titleRadius: 8,
      columns: 3,
      imageWidth: 130,
      imageGap: 12,
      imageRadius: 6,
    })
    expect(patch.settings).not.toHaveProperty('moduleBorderWidth')
    expect(patch.settings).not.toHaveProperty('titleFontFamily')
    expect(patch.settings).not.toHaveProperty('titleFontSize')
    expect(patch.headerImage).toMatchObject({ name: 'header.png', type: 'image/png', size: 88 })
    expect(patch.footerImage).toMatchObject({ name: 'footer.png', type: 'image/png', size: 88 })
    expect(patch.moduleHeaderDecorationImage).toMatchObject({
      name: 'decoration.png',
      type: 'image/png',
      size: 88,
    })
    expect(exportedLayerIds).toEqual(['header', 'footer', 'decoration'])
  })

  it('keeps uncertain fields empty and ignores image export failures', async () => {
    const layers = [
      layer('header', '头图', true, [], {
        bbox: { top: 50, left: 0, bottom: 120, right: 500 },
      }),
      layer('container', '内容区/模块容器', true, [], {
        bbox: { top: 100, left: -10, bottom: 420, right: 480 },
      }),
      layer(
        'safe-container',
        '安全容器',
        true,
        [
          layer('safe-bg', '安全模块背景', true, [], {
            bbox: { top: 120, left: 24, bottom: 420, right: 476 },
          }),
          layer('safe-decoration', '安全模块标题饰图', true, [], {
            bbox: { top: 136, left: 44, bottom: 196, right: 456 },
          }),
          layer('ornament', '底部装饰', true, [], {
            bbox: { top: 212, left: 44, bottom: 226, right: 220 },
          }),
          layer('button-bg', '按钮背景', true, [], {
            bbox: { top: 240, left: 44, bottom: 280, right: 180 },
          }),
          layer('shadow-slice', '阴影切片', true, [], {
            bbox: { top: 310, left: 380, bottom: 330, right: 456 },
          }),
        ],
        {
          bbox: { top: 120, left: 24, bottom: 420, right: 476 },
        },
      ),
      layer('footer', '尾图', true, [], {
        bbox: { top: 410, left: 0, bottom: 500, right: 500 },
      }),
    ]
    const matches = matchPsbTemplateLayers(layers, {
      header: '头图',
      footer: '尾图',
      contentContainer: '安全容器',
      moduleBackground: '安全模块背景',
      moduleTitleDecoration: '安全模块标题饰图',
    })

    const patch = await derivePsbTemplateConfigPatch({
      sourcePath: 'template.psb',
      parseResult: {
        version: 1,
        source: { path: 'template.psb', fileSize: 100 },
        document: { format: 'PSB', width: 500, height: 600, depth: 8, colorMode: 'RGB' },
        layers,
        warnings: [],
        errors: [],
      },
      matches,
      exportLayerImage: async () => {
        throw new Error('unsupported layer')
      },
    })

    expect(patch.settings).toEqual({
      padding: { top: 0, right: 24, bottom: 0, left: 24 },
      headerModuleGap: 0,
      footerPadding: { top: 0, right: 0, bottom: 100, left: 0 },
      titleHeight: 60,
    })
    expect(patch.settings).not.toHaveProperty('columns')
    expect(patch.settings).not.toHaveProperty('imageWidth')
    expect(patch.settings).not.toHaveProperty('imageGap')
    expect(patch.settings).not.toHaveProperty('imageRadius')
    expect(patch.settings).not.toHaveProperty('modulePadding')
    expect(patch.headerImage).toBeNull()
    expect(patch.footerImage).toBeNull()
    expect(patch.moduleHeaderDecorationImage).toBeNull()
  })
})
