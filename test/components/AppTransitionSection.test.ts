// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import { nextTick } from 'vue'
import App from '../../src/App.vue'
import { useWorkspaceStore } from '../../src/stores/workspace'

function mountApp() {
  const pinia = createPinia()
  const wrapper = mount(App, {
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
  return { wrapper, store: useWorkspaceStore() }
}

describe('App transition settings section', () => {
  it('enables natural header blending by default and exposes bounded controls', async () => {
    const { wrapper, store } = mountApp()

    expect(wrapper.text()).toContain('头尾过渡')
    expect(wrapper.text()).toContain('头图底部自然衔接')
    expect(wrapper.text()).toContain('尾图上方过渡')
    expect(wrapper.text()).toContain('导入头图后默认开启')
    expect(wrapper.text()).toContain('逐步融合至页面背景色')
    expect(wrapper.text()).not.toContain('Canvas filter')
    expect(wrapper.text()).not.toContain('虚化强度范围')
    expect(wrapper.text()).not.toContain('虚化强度（px）')

    store.settings.footerTransitionEnabled = true
    await nextTick()

    expect(wrapper.text()).toContain('底部处理目标高度（px）')
    expect(wrapper.text().match(/过渡高度（px）/g)).toHaveLength(1)
    const inputs = wrapper
      .findAllComponents({ name: 'ElSlider' })
      .filter((input) => input.element.closest('.transition-setting'))
    expect(inputs).toHaveLength(2)
  })

  it('binds bounded transition controls and refreshes preview after applying settings', async () => {
    const { wrapper, store } = mountApp()

    store.settings.headerTransitionEnabled = true
    store.settings.footerTransitionEnabled = true
    await nextTick()

    const inputs = wrapper
      .findAllComponents({ name: 'ElSlider' })
      .filter((input) => input.element.closest('.transition-setting'))

    expect(inputs).toHaveLength(2)
    expect(inputs.map((input) => [input.props('min'), input.props('max'), input.props('step')])).toEqual([
      [8, 20, 1],
      [10, 100, 1],
    ])

    inputs[0]!.vm.$emit('update:modelValue', 16)
    inputs[1]!.vm.$emit('update:modelValue', 64)
    await nextTick()

    expect(store.settings).toMatchObject({
      headerTransitionHeight: 16,
      footerTransitionHeight: 64,
    })
    expect(store.hasPendingSettings).toBe(true)

    const revisionBeforeApply = store.renderRevision
    store.syncSettingsToApplied()
    await nextTick()

    expect(store.appliedSettings).toMatchObject({
      headerTransitionEnabled: true,
      headerTransitionHeight: 16,
      footerTransitionEnabled: true,
      footerTransitionHeight: 64,
    })
    expect(store.renderRevision).toBe(revisionBeforeApply + 1)
    expect(store.hasPendingSettings).toBe(false)
  })
})
