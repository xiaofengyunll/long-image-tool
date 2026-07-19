// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus, { ElMessage } from 'element-plus'
import { nextTick } from 'vue'
import App from '../../src/App.vue'
import { useWorkspaceStore } from '../../src/stores/workspace'
import type { ExportOptimizationResult } from '../../src/utils/exportOptimizer'

const exportMocks = vi.hoisted(() => ({
  optimizeCanvasExport: vi.fn(),
  saveExportBlob: vi.fn(),
  selectExportBlobSaveTarget: vi.fn(),
}))

vi.mock('../../src/utils/exportOptimizer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/exportOptimizer')>()
  return {
    ...actual,
    optimizeCanvasExport: exportMocks.optimizeCanvasExport,
  }
})

vi.mock('../../src/utils/canvasExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/canvasExport')>()
  return {
    ...actual,
    saveExportBlob: exportMocks.saveExportBlob,
    selectExportBlobSaveTarget: exportMocks.selectExportBlobSaveTarget,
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

function optimizationResult(): ExportOptimizationResult {
  const blob = new Blob([new Uint8Array(1024 * 1024)], { type: 'image/jpeg' })
  return {
    blob,
    targetBytes: 1024 * 1024,
    actualBytes: blob.size,
    width: 1200,
    height: 2400,
    pixelRatio: 1.5,
    jpegQuality: 0.72,
    withinTolerance: true,
    attempts: 2,
    stopReason: 'within-tolerance',
  }
}

function makePreviewRenderable(store: ReturnType<typeof useWorkspaceStore>) {
  store.headerImage = {
    name: 'header.png',
    type: 'image/png',
    size: 1,
    width: 100,
    height: 50,
    objectUrl: 'blob:header',
  }
}

afterEach(() => {
  exportMocks.optimizeCanvasExport.mockReset()
  exportMocks.saveExportBlob.mockReset()
  exportMocks.selectExportBlobSaveTarget.mockReset()
  vi.restoreAllMocks()
})

describe('App export settings section', () => {
  it('exposes the target file size help to mouse and keyboard users', async () => {
    const { wrapper, store } = mountApp()

    expect(wrapper.text()).not.toContain('导出前预估')
    expect(wrapper.text()).not.toContain('初始倍率')

    store.settings.targetFileSizeEnabled = true
    await nextTick()

    const helpButton = wrapper.find('button[aria-label="目标文件体积说明"]')
    const tooltip = wrapper.find('#target-file-size-help')
    expect(helpButton.attributes('aria-describedby')).toBe('target-file-size-help')
    expect(tooltip.text()).toBe('该大小非精确值，实际导出图片大小会存在小幅度偏差')

    await helpButton.trigger('mouseenter')
    await helpButton.trigger('focus')
    expect(helpButton.element.tagName).toBe('BUTTON')
    expect(helpButton.attributes('tabindex')).not.toBe('-1')
  })

  it('shows optimization progress without leaving final export result details', async () => {
    const { wrapper, store } = mountApp()
    const optimization = optimizationResult()
    const successSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() }) as never)
    let resolveOptimization!: (result: ExportOptimizationResult) => void
    const pendingOptimization = new Promise<ExportOptimizationResult>((resolve) => {
      resolveOptimization = resolve
    })

    makePreviewRenderable(store)
    store.settings.exportFormat = 'jpg'
    store.settings.targetFileSizeEnabled = true
    store.applySettings()
    exportMocks.optimizeCanvasExport.mockImplementation(async (options) => {
      options.onProgress?.({
        attempt: 2,
        maxAttempts: 5,
        pixelRatio: 1.5,
        jpegQuality: 0.72,
        message: '正在逼近目标体积（2/5）',
      })
      return pendingOptimization
    })
    exportMocks.saveExportBlob.mockResolvedValue({
      fileName: 'activity.jpg',
      size: optimization.actualBytes,
      cancelled: false,
    })
    exportMocks.selectExportBlobSaveTarget.mockResolvedValue({
      fileName: 'activity.jpg',
      save: exportMocks.saveExportBlob,
    })
    await nextTick()

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('导出 JPG'))
    expect(exportButton).toBeTruthy()
    await exportButton!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('正在逼近目标体积（2/5）')
    expect(wrapper.text()).toContain('第 2 / 5 次')
    expect(wrapper.text()).toContain('JPG 质量 0.72')

    resolveOptimization(optimization)
    await flushPromises()
    await nextTick()

    expect(exportMocks.saveExportBlob).toHaveBeenCalledOnce()
    expect(store.progress.message).toBe('导出完成')
    expect(successSpy).toHaveBeenCalledWith('已导出 activity.jpg')
    expect(wrapper.find('.export-progress-detail').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('已进入目标体积容差')
    expect(wrapper.text()).not.toContain('activity.jpg')
    expect(wrapper.text()).not.toContain('1200 × 2400 px')
    expect(wrapper.text()).not.toContain('实际 1.00 MB')
    expect(wrapper.text()).not.toContain('目标 1.00 MB')
  })

  it('uses a lightweight warning when the target size cannot be reached', async () => {
    const { wrapper, store } = mountApp()
    const warningSpy = vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: vi.fn() }) as never)
    const optimization = {
      ...optimizationResult(),
      withinTolerance: false,
      stopReason: 'max-attempts' as const,
    }

    makePreviewRenderable(store)
    store.settings.exportFormat = 'jpg'
    store.settings.targetFileSizeEnabled = true
    store.applySettings()
    exportMocks.optimizeCanvasExport.mockResolvedValue(optimization)
    exportMocks.saveExportBlob.mockResolvedValue({
      fileName: 'best-result.jpg',
      size: optimization.actualBytes,
      cancelled: false,
    })
    exportMocks.selectExportBlobSaveTarget.mockResolvedValue({
      fileName: 'best-result.jpg',
      save: exportMocks.saveExportBlob,
    })
    await nextTick()

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('导出 JPG'))
    await exportButton!.trigger('click')
    await flushPromises()

    expect(warningSpy).toHaveBeenCalledWith('未进入目标体积容差，已导出当前最佳结果')
    expect(store.progress.message).toBe('导出完成')
    expect(wrapper.text()).not.toContain('best-result.jpg')
    expect(wrapper.text()).not.toContain('已达到最大尝试次数')
  })

  it('does not leave result details after consecutive PNG and JPG exports', async () => {
    const { wrapper, store } = mountApp()
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() }) as never)
    exportMocks.optimizeCanvasExport.mockResolvedValue(optimizationResult())
    exportMocks.saveExportBlob
      .mockResolvedValueOnce({ fileName: 'first.png', size: 1024, cancelled: false })
      .mockResolvedValueOnce({ fileName: 'second.jpg', size: 1024, cancelled: false })
    exportMocks.selectExportBlobSaveTarget.mockImplementation(async () => ({
      fileName: 'selected-export',
      save: exportMocks.saveExportBlob,
    }))
    makePreviewRenderable(store)
    await nextTick()

    const pngButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('导出 JPG'))
    await pngButton!.trigger('click')
    await flushPromises()

    store.settings.exportFormat = 'jpg'
    store.applySettings()
    await nextTick()
    const jpgButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('导出 JPG'))
    await jpgButton!.trigger('click')
    await flushPromises()

    expect(exportMocks.saveExportBlob).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('first.png')
    expect(wrapper.text()).not.toContain('second.jpg')
    expect(wrapper.find('.export-progress-detail').exists()).toBe(false)
  })

  it('keeps export failure feedback lightweight and does not save a file', async () => {
    const { wrapper, store } = mountApp()
    const errorSpy = vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: vi.fn() }) as never)
    exportMocks.optimizeCanvasExport.mockRejectedValue(new Error('编码失败'))
    exportMocks.selectExportBlobSaveTarget.mockResolvedValue({
      fileName: 'failed.png',
      save: exportMocks.saveExportBlob,
    })
    makePreviewRenderable(store)
    await nextTick()

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('导出 JPG'))
    await exportButton!.trigger('click')
    await flushPromises()

    expect(errorSpy).toHaveBeenCalledWith('编码失败')
    expect(exportMocks.saveExportBlob).not.toHaveBeenCalled()
    expect(wrapper.find('.export-progress-detail').exists()).toBe(false)
  })

  it('does not persist pre-export size, ratio or target details in the export panel', async () => {
    const { wrapper, store } = mountApp()

    store.settings.targetFileSizeEnabled = true
    store.settings.targetFileSizeMb = 99
    await nextTick()

    expect(wrapper.text()).not.toContain('导出前预估')
    expect(wrapper.text()).not.toContain('初始倍率')
    expect(wrapper.text()).not.toContain('目标 99 MB')
  })

  it('lets the user cancel an active export before final saving', async () => {
    const { wrapper, store } = mountApp()
    let receivedSignal: AbortSignal | undefined

    makePreviewRenderable(store)
    exportMocks.selectExportBlobSaveTarget.mockResolvedValue({
      fileName: 'pending.png',
      save: exportMocks.saveExportBlob,
    })
    exportMocks.optimizeCanvasExport.mockImplementation(
      (options) =>
        new Promise<ExportOptimizationResult>((_resolve, reject) => {
          receivedSignal = options.signal
          options.onProgress?.({
            attempt: 1,
            maxAttempts: 5,
            pixelRatio: 1,
            jpegQuality: null,
            message: '正在逼近目标体积（1/5）',
          })
          options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        }),
    )
    await nextTick()

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('导出 JPG'))
    await exportButton!.trigger('click')
    await nextTick()

    const cancelButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('取消导出'))
    expect(cancelButton).toBeTruthy()
    await cancelButton!.trigger('click')
    await flushPromises()
    await nextTick()

    expect(receivedSignal?.aborted).toBe(true)
    expect(exportMocks.saveExportBlob).not.toHaveBeenCalled()
    expect(store.progress.message).toBe('已取消导出')
    expect(wrapper.findAll('button').some((button) => button.text().includes('取消导出'))).toBe(false)
  })
})
