// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import { nextTick } from 'vue'
import App from '../../src/App.vue'
import { useWorkspaceStore } from '../../src/stores/workspace'
import type { PsbParseResult } from '../../src/types/psb'

const psbTemplateMocks = vi.hoisted(() => ({
  derivePsbTemplateConfigPatch: vi.fn(),
}))

vi.mock('../../src/utils/psbImport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/psbImport')>()
  return {
    ...actual,
    isTauriDesktopRuntime: () => true,
  }
})

vi.mock('../../src/utils/psbTemplate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/psbTemplate')>()
  return {
    ...actual,
    derivePsbTemplateConfigPatch: psbTemplateMocks.derivePsbTemplateConfigPatch,
  }
})

function mountApp() {
  const pinia = createPinia()
  const wrapper = mount(App, {
    global: {
      plugins: [pinia, ElementPlus],
      stubs: {
        ElScrollbar: {
          template: '<div><slot /></div>',
        },
        ElDialog: {
          props: ['modelValue', 'title'],
          template: '<div v-if="modelValue" class="test-dialog"><h2>{{ title }}</h2><slot /><slot name="footer" /></div>',
        },
        ElSlider: true,
        ElColorPicker: true,
        ElInputNumber: true,
        ElSelect: true,
        ElOption: true,
        ElSegmented: true,
      },
    },
  })

  return {
    wrapper,
    store: useWorkspaceStore(),
  }
}

afterEach(() => {
  psbTemplateMocks.derivePsbTemplateConfigPatch.mockReset()
})

function psbResult(): PsbParseResult {
  return {
    version: 1,
    source: {
      path: 'G:/design/sample.psb',
      fileSize: 3_145_728,
    },
    document: {
      format: 'PSB',
      width: 1200,
      height: 2400,
      depth: 8,
      colorMode: 'RGB',
    },
    layers: [
      {
        id: 'group-1',
        name: 'Hero Group',
        visible: true,
        opacity: 255,
        bbox: {
          top: 0,
          left: 0,
          bottom: 800,
          right: 1200,
        },
        sectionDivider: {
          dividerType: 'boundingSectionDivider',
          blendMode: null,
          subtype: null,
        },
        colors: {
          label: 'red',
          fill: null,
          stroke: null,
          text: null,
        },
        shape: {
          cornerRadius: null,
        },
        children: [
          {
            id: 'layer-1',
            name: 'CTA Button',
            visible: false,
            opacity: 128,
            bbox: {
              top: 320,
              left: 120,
              bottom: 420,
              right: 520,
            },
            colors: {
              label: null,
              fill: {
                colorSpace: 'RGB',
                components: [0, 0, 0],
                hex: '#111827',
              },
              stroke: null,
              text: null,
            },
            shape: {
              cornerRadius: {
                topLeft: 8,
                topRight: 8,
                bottomRight: 12,
                bottomLeft: 12,
              },
            },
            children: [],
          },
        ],
      },
    ],
    warnings: [
      {
        code: 'NON_PSB_FORMAT',
        section: 'Header',
        offset: 4,
        message: 'PSD file parsed through PSB entry',
      },
    ],
    errors: [],
  }
}

describe('App PSB section', () => {
  it('keeps PSB layer tree inside the template dialog', async () => {
    const { wrapper, store } = mountApp()
    const result = psbResult()

    store.psbImport.sourcePath = result.source.path
    store.psbImport.result = result
    store.psbImport.warnings = result.warnings
    store.psbImport.status = 'ready'
    await nextTick()

    expect(wrapper.text()).toContain('PSB 解析')
    expect(wrapper.text()).toContain('sample.psb')
    expect(wrapper.text()).not.toContain('解析 warning')
    expect(wrapper.text()).not.toContain('NON_PSB_FORMAT / Header / offset 4')
    expect(wrapper.text()).not.toContain('图层树')
    expect(wrapper.text()).not.toContain('Hero Group')

    await wrapper.find('.psb-import-card').trigger('click')
    await nextTick()

    const dialog = wrapper.find('.test-dialog')
    expect(dialog.text()).toContain('图层树')
    expect(dialog.text()).toContain('1200 × 2400')
    expect(dialog.text()).toContain('顶层 1')
    expect(dialog.text()).toContain('总图层 2')
    expect(dialog.text()).toContain('最大层级 2')
    expect(dialog.text()).toContain('Hero Group')
    expect(wrapper.text()).not.toContain('CTA Button')

    await wrapper.find('.el-tree-node__expand-icon').trigger('click')
    await nextTick()

    expect(dialog.text()).toContain('CTA Button')
    expect(dialog.text()).toContain('50%')
    expect(dialog.text()).toContain('#111827')
    expect(dialog.text()).toContain('R 8/8/12/12px')
  })

  it('opens PSB template dialog with default layer names and match summary', async () => {
    const { wrapper, store } = mountApp()
    const result = psbResult()

    store.psbImport.sourcePath = result.source.path
    store.psbImport.result = {
      ...result,
      layers: [
        {
          ...result.layers[0],
          id: 'header',
          name: '头图',
          children: [],
        },
        {
          ...result.layers[0],
          id: 'footer',
          name: '尾图',
          children: [],
        },
      ],
    }
    store.psbImport.status = 'ready'
    await nextTick()

    await wrapper.find('.psb-import-card').trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('PSB 模板配置')
    expect(wrapper.text()).toContain('头图图层名称')
    expect(wrapper.text()).toContain('尾图图层名称')
    expect(wrapper.text()).toContain('内容区/模块容器图层名称')
    expect(wrapper.text()).toContain('模块背景图层名称')
    expect(wrapper.text()).toContain('模块标题饰图图层名称')
    expect(wrapper.text()).toContain('匹配结果')
    expect(wrapper.text()).toContain('2 / 5 命中')
    expect(wrapper.text()).toContain('保留当前值')
  })

  it('copies layer name from the PSB layer context menu', async () => {
    const { wrapper, store } = mountApp()
    const result = psbResult()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText,
      },
    })

    store.psbImport.sourcePath = result.source.path
    store.psbImport.result = result
    store.psbImport.status = 'ready'
    await nextTick()

    await wrapper.find('.psb-import-card').trigger('click')
    await nextTick()
    await wrapper.find('.psb-layer-node').trigger('contextmenu', {
      clientX: 80,
      clientY: 96,
    })
    await nextTick()

    expect(wrapper.find('.psb-layer-context-menu').exists()).toBe(true)
    expect(wrapper.find('.psb-layer-context-menu').text()).toContain('复制图层名称')

    await wrapper.find('.psb-layer-context-menu__item').trigger('click')
    await Promise.resolve()
    await nextTick()

    expect(writeText).toHaveBeenCalledWith('Hero Group')
    expect(wrapper.find('.psb-layer-context-menu').exists()).toBe(false)
  })

  it('generates and applies PSB template config from the dialog', async () => {
    const { wrapper, store } = mountApp()
    const result = psbResult()
    const applyPatch = vi.spyOn(store, 'applyPsbTemplateConfigPatch').mockResolvedValue(true)
    psbTemplateMocks.derivePsbTemplateConfigPatch.mockResolvedValue({
      settings: {
        imageWidth: 240,
      },
      headerImage: null,
      footerImage: null,
      moduleHeaderDecorationImage: null,
    })

    store.psbImport.sourcePath = result.source.path
    store.psbImport.result = result
    store.psbImport.status = 'ready'
    await nextTick()

    await wrapper.find('.psb-import-card').trigger('click')
    await nextTick()
    const generateButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('生成并应用配置'))

    expect(generateButton).toBeTruthy()
    await generateButton!.trigger('click')
    await nextTick()

    expect(psbTemplateMocks.derivePsbTemplateConfigPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        sourcePath: result.source.path,
        parseResult: result,
        matches: expect.any(Array),
      }),
    )
    expect(applyPatch).toHaveBeenCalledWith({
      settings: {
        imageWidth: 240,
      },
      headerImage: null,
      footerImage: null,
      moduleHeaderDecorationImage: null,
    })
    expect(wrapper.text()).not.toContain('生成并应用配置')
  })

  it('renders structured PSB error details instead of object text', async () => {
    const { wrapper, store } = mountApp()

    store.psbImport.sourcePath = 'G:/design/broken.psb'
    store.psbImport.error = {
      code: 'INVALID_SIGNATURE',
      section: 'Header',
      offset: 0,
      message: 'Expected 8BPS signature',
    }
    store.psbImport.status = 'error'
    await nextTick()

    expect(wrapper.text()).toContain('broken.psb')
    expect(wrapper.text()).toContain('INVALID_SIGNATURE / Header / offset 0: Expected 8BPS signature')
    expect(wrapper.text()).not.toContain('[object Object]')
  })

  it('shows fatal PSB parse errors inside the template dialog', async () => {
    const { wrapper, store } = mountApp()

    store.psbImport.sourcePath = 'G:/design/broken.psb'
    store.psbImport.error = {
      code: 'INVALID_SIGNATURE',
      section: 'Header',
      offset: 0,
      message: 'Expected 8BPS signature',
    }
    store.psbImport.status = 'error'
    await nextTick()

    await wrapper.find('.psb-import-card').trigger('click')
    await nextTick()

    expect(wrapper.find('.test-dialog').text()).toContain(
      'INVALID_SIGNATURE / Header / offset 0: Expected 8BPS signature',
    )
    expect(psbTemplateMocks.derivePsbTemplateConfigPatch).not.toHaveBeenCalled()
  })
})
