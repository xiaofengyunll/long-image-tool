// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus, { ElMessage } from 'element-plus'
import { nextTick } from 'vue'
import App from '../../src/App.vue'
import { useWorkspaceStore } from '../../src/stores/workspace'

function mountApp() {
  const pinia = createPinia()
  const wrapper = mount(App, {
    attachTo: document.body,
    global: {
      plugins: [pinia, ElementPlus],
      stubs: {
        ElScrollbar: {
          template: '<div><slot /></div>',
        },
        ElDialog: true,
        ElSlider: true,
        ElColorPicker: true,
      },
    },
  })

  return {
    wrapper,
    store: useWorkspaceStore(),
  }
}

function installEyeDropper(open: () => Promise<{ sRGBHex: string }>) {
  Object.defineProperty(window, 'EyeDropper', {
    configurable: true,
    value: class {
      open = open
    },
  })
}

afterEach(() => {
  Reflect.deleteProperty(window, 'EyeDropper')
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('App selector and color picker interactions', () => {
  it('makes every select searchable without allowing new values', async () => {
    const { wrapper, store } = mountApp()
    store.settings.moduleBorderEnabled = true
    await nextTick()

    const selects = wrapper.findAllComponents({ name: 'ElSelect' })
    expect(selects).toHaveLength(3)
    for (const select of selects) {
      expect(select.props('filterable')).toBe(true)
      expect(select.props('allowCreate')).not.toBe(true)
    }
  })

  it('keeps keyboard-focusable export scale explanations outside listbox options', async () => {
    const { wrapper } = mountApp()
    const exportScaleSelect = wrapper
      .findAllComponents({ name: 'ElSelect' })
      .find((select) => select.props('modelValue') === 'auto')

    await exportScaleSelect!.trigger('click')
    await nextTick()

    const helpList = wrapper.find('.export-scale-help-list')
    const helpButtons = helpList.findAll<HTMLButtonElement>('.export-help')
    expect(helpButtons.map((button) => button.attributes('aria-label'))).toEqual([
      '自动高清说明',
      '原始尺寸说明',
      '压缩尺寸说明',
      '自定义倍率说明',
    ])
    expect(helpButtons.every((button) => button.element.tabIndex === 0)).toBe(true)
    expect(helpButtons.every((button) => button.element.closest('[role="option"]') === null)).toBe(true)

    expect(helpButtons.map((button) => button.attributes('aria-describedby'))).toEqual([
      'export-scale-help-auto',
      'export-scale-help-original',
      'export-scale-help-compressed',
      'export-scale-help-custom',
    ])

    helpButtons[0]!.element.focus()
    await flushPromises()
    await nextTick()
    expect(document.activeElement).toBe(helpButtons[0]!.element)
    const selectPopper = Array.from(document.body.querySelectorAll<HTMLElement>('.el-select__popper')).find((popper) =>
      popper.textContent?.includes('自动高清'),
    )
    expect(selectPopper?.style.display).toBe('none')
    expect(findVisibleTooltip('在可导出范围内自动选择较高清晰度')).toBeTruthy()

    helpButtons[0]!.element.blur()
    await flushPromises()
    await nextTick()
    expect(findVisibleTooltip('在可导出范围内自动选择较高清晰度')).toBeUndefined()
  })

  it('shows color picking for every color field and preserves the current alpha', async () => {
    installEyeDropper(vi.fn().mockResolvedValue({ sRGBHex: '#336699' }))
    const { wrapper, store } = mountApp()
    store.settings.moduleBorderEnabled = true
    store.settings.backgroundColor = 'rgba(255, 255, 255, 0.4)'
    await nextTick()

    const pickButtons = wrapper
      .findAll('button')
      .filter((button) => button.attributes('aria-label')?.startsWith('吸取'))
    expect(pickButtons.map((button) => button.attributes('aria-label'))).toEqual([
      '吸取页面背景色',
      '吸取模块背景色',
      '吸取模块边框颜色',
      '吸取尾图区域背景色',
      '吸取标题颜色',
      '吸取标题背景色',
    ])

    await pickButtons[0]!.trigger('click')
    await flushPromises()

    expect(store.settings.backgroundColor).toBe('rgba(51, 102, 153, 0.4)')
  })

  it('hides unsupported color picking, ignores cancellation, and reports real failures', async () => {
    const unsupported = mountApp()
    expect(unsupported.wrapper.find('button[aria-label^="吸取"]').exists()).toBe(false)
    unsupported.wrapper.unmount()

    installEyeDropper(vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError')))
    const cancelled = mountApp()
    const originalColor = cancelled.store.settings.backgroundColor
    await cancelled.wrapper.find('button[aria-label="吸取页面背景色"]').trigger('click')
    await flushPromises()
    expect(cancelled.store.settings.backgroundColor).toBe(originalColor)
    cancelled.wrapper.unmount()

    installEyeDropper(vi.fn().mockRejectedValue(new Error('unavailable')))
    const errorSpy = vi.spyOn(ElMessage, 'error').mockImplementation(() => undefined as never)
    const failed = mountApp()
    await failed.wrapper.find('button[aria-label="吸取页面背景色"]').trigger('click')
    await flushPromises()
    expect(errorSpy).toHaveBeenCalledWith('颜色吸取失败，请重试')
  })
})

function findVisibleTooltip(content: string) {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="tooltip"]')).find(
    (tooltip) => tooltip.textContent?.includes(content) && tooltip.style.display !== 'none',
  )
}
