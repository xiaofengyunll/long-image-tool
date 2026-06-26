// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus, { ElMessageBox } from 'element-plus'
import { defineComponent, nextTick } from 'vue'
import App from '../../src/App.vue'
import { useWorkspaceStore } from '../../src/stores/workspace'

const fontMocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  save: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  validate: vi.fn(),
  resolve: vi.fn(),
  selectDesktopFile: vi.fn(),
  isDesktop: vi.fn(),
}))

vi.mock('../../src/utils/localFontLibrary', () => ({
  LocalTitleFontLibrary: class {
    list = fontMocks.list
    create = fontMocks.create
    save = fontMocks.save
    update = fontMocks.update
    delete = fontMocks.delete
  },
}))

vi.mock('../../src/utils/fontRuntime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/fontRuntime')>()
  return {
    ...actual,
    registerLocalTitleFont: fontMocks.register,
    resolveTitleFontById: fontMocks.resolve,
    supportsCustomTitleFonts: () => true,
    unregisterLocalTitleFont: fontMocks.unregister,
    validateTitleFontFile: fontMocks.validate,
  }
})

vi.mock('../../src/utils/fontFilePicker', () => ({
  selectDesktopFontFile: fontMocks.selectDesktopFile,
}))

vi.mock('../../src/utils/psbImport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/psbImport')>()
  return {
    ...actual,
    isTauriDesktopRuntime: fontMocks.isDesktop,
  }
})

const DialogStub = defineComponent({
  props: {
    modelValue: Boolean,
  },
  template: '<div v-if="modelValue" class="dialog-stub"><slot /><slot name="footer" /></div>',
})

function localFont(id = 'local-font-id', name = 'My Custom Font') {
  return {
    id,
    name,
    normalizedName: name.toLocaleLowerCase('en-US'),
    fileName: 'custom.woff2',
    format: 'woff2' as const,
    data: new Uint8Array([1, 2, 3]).buffer,
    createdAt: '2026-06-11T00:00:00.000Z',
  }
}

function mountApp() {
  const pinia = createPinia()
  const wrapper = mount(App, {
    global: {
      plugins: [pinia, ElementPlus],
      stubs: {
        ElScrollbar: {
          template: '<div><slot /></div>',
        },
        ElDialog: DialogStub,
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

function buttonByText(wrapper: ReturnType<typeof mountApp>['wrapper'], text: string) {
  return wrapper.findAll('button').find((button) => button.text().includes(text))
}

async function chooseFontFile(wrapper: ReturnType<typeof mountApp>['wrapper'], fileName = 'custom.woff2') {
  const input = wrapper.find('.font-file-picker input')
  Object.defineProperty(input.element, 'files', {
    configurable: true,
    value: [new File([new Uint8Array([1, 2, 3])], fileName)],
  })
  await input.trigger('change')
}

beforeEach(() => {
  const record = localFont()
  fontMocks.list.mockReset().mockResolvedValue([record])
  fontMocks.create.mockReset().mockResolvedValue(record)
  fontMocks.save.mockReset().mockResolvedValue(undefined)
  fontMocks.update.mockReset().mockImplementation(async (id: string, input: { name: string }) => ({
    ...record,
    id,
    name: input.name,
    normalizedName: input.name.toLocaleLowerCase('en-US'),
  }))
  fontMocks.delete.mockReset().mockResolvedValue(undefined)
  fontMocks.register.mockReset().mockResolvedValue({
    id: record.id,
    name: record.name,
    fontFamily: `LongImageTitleFont-${record.id}`,
  })
  fontMocks.unregister.mockReset()
  fontMocks.validate.mockReset().mockResolvedValue({
    format: 'woff2',
    data: record.data,
  })
  fontMocks.resolve.mockReset().mockImplementation((id: string) => ({
    status: 'available',
    id,
    name: id,
    fontFamily: id,
    source: id.startsWith('builtin:') ? 'built-in' : 'local',
  }))
  fontMocks.selectDesktopFile.mockReset()
  fontMocks.isDesktop.mockReset().mockReturnValue(false)
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('App font settings section', () => {
  it('shows built-in and imported fonts and exposes the add-font dialog', async () => {
    const { wrapper } = mountApp()
    await flushPromises()

    await wrapper.find('.title-font-field .el-select').trigger('click')
    await nextTick()
    expect(document.body.textContent).toContain('Microsoft YaHei')
    expect(document.body.textContent).toContain('My Custom Font（自定义）')

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
    expect(wrapper.text()).toContain('支持 ttf、otf、woff、woff2 格式')
    expect(wrapper.text()).toContain('单个文件最大 32 MiB')
    expect(wrapper.find('.font-file-picker input').attributes('accept')).toContain('.woff2')
  })

  it('hides stored fonts that failed runtime registration', async () => {
    fontMocks.resolve.mockImplementation((id: string) =>
      id === 'local-font-id'
        ? { status: 'missing', id }
        : { status: 'available', id, name: id, fontFamily: id, source: 'built-in' },
    )
    const { wrapper } = mountApp()
    await flushPromises()

    await wrapper.find('.title-font-field .el-select').trigger('click')
    await nextTick()

    expect(document.body.textContent).not.toContain('My Custom Font（自定义）')
    expect(wrapper.text()).toContain('1 个本地字体加载失败，已从选择器中隐藏。')
  })

  it('opens the browser file picker through an explicit accessible button', async () => {
    const { wrapper } = mountApp()
    await flushPromises()
    await buttonByText(wrapper, '管理字体')!.trigger('click')
    const input = wrapper.find('.font-file-picker input[type="file"]')
    const click = vi.spyOn(input.element as HTMLInputElement, 'click')

    await buttonByText(wrapper, '选择字体文件')!.trigger('click')

    expect(click).toHaveBeenCalledOnce()
  })

  it('keeps the current font when the dialog is cancelled', async () => {
    const { wrapper, store } = mountApp()
    await flushPromises()
    const originalId = store.settings.titleFontId

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await wrapper.find('input[placeholder="请输入不可重复的字体名称"]').setValue('Not Added')
    await buttonByText(wrapper, '取消')!.trigger('click')
    await nextTick()

    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    expect(store.settings.titleFontId).toBe(originalId)
    expect(fontMocks.create).not.toHaveBeenCalled()
  })

  it('keeps required, format, loading, and duplicate-name errors inside the open dialog', async () => {
    const { wrapper } = mountApp()
    await flushPromises()

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await buttonByText(wrapper, '确认新增')!.trigger('click')
    expect(wrapper.text()).toContain('字体名称不能为空')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)

    await wrapper.find('input[placeholder="请输入不可重复的字体名称"]').setValue('Broken Font')
    await chooseFontFile(wrapper, 'broken.txt')
    fontMocks.validate.mockRejectedValueOnce(new Error('仅支持 ttf、otf、woff 和 woff2 字体文件'))
    await buttonByText(wrapper, '确认新增')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('仅支持 ttf、otf、woff 和 woff2 字体文件')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)

    await chooseFontFile(wrapper, 'broken.ttf')
    fontMocks.validate.mockRejectedValueOnce(new Error('字体「Broken Font」加载失败：invalid font'))
    await buttonByText(wrapper, '确认新增')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('字体「Broken Font」加载失败：invalid font')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
    expect(fontMocks.create).not.toHaveBeenCalled()

    fontMocks.create.mockRejectedValueOnce(new Error('字体名称已存在'))
    await buttonByText(wrapper, '确认新增')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('字体名称已存在')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
  })

  it('selects the newly added font by ID after successful persistence and registration', async () => {
    const { wrapper, store } = mountApp()
    await flushPromises()

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await wrapper.find('input[placeholder="请输入不可重复的字体名称"]').setValue('My Custom Font')
    await chooseFontFile(wrapper)
    await buttonByText(wrapper, '确认新增')!.trigger('click')
    await flushPromises()

    expect(fontMocks.validate).toHaveBeenCalledOnce()
    expect(fontMocks.create).toHaveBeenCalledWith({
      name: 'My Custom Font',
      fileName: 'custom.woff2',
      format: 'woff2',
      data: expect.any(ArrayBuffer),
    })
    expect(fontMocks.register).toHaveBeenCalledWith(expect.objectContaining({ id: 'local-font-id' }))
    expect(fontMocks.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'local-font-id' }))
    expect(fontMocks.list).toHaveBeenCalledOnce()
    expect(store.settings.titleFontId).toBe('local-font-id')
    expect(store.settings.titleFontName).toBe('My Custom Font')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
  })

  it('edits an imported font while keeping its stable ID', async () => {
    const { wrapper, store } = mountApp()
    await flushPromises()
    store.settings.titleFontId = 'local-font-id'
    store.settings.titleFontName = 'My Custom Font'

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await buttonByText(wrapper, '编辑')!.trigger('click')
    await wrapper.find('input[placeholder="请输入不可重复的字体名称"]').setValue('Renamed Font')
    await buttonByText(wrapper, '保存编辑')!.trigger('click')
    await flushPromises()

    expect(fontMocks.update).toHaveBeenCalledWith('local-font-id', { name: 'Renamed Font' })
    expect(fontMocks.unregister).toHaveBeenCalledWith('local-font-id')
    expect(fontMocks.register).toHaveBeenCalledWith(expect.objectContaining({ id: 'local-font-id', name: 'Renamed Font' }))
    expect(store.settings.titleFontId).toBe('local-font-id')
    expect(store.settings.titleFontName).toBe('Renamed Font')
    expect(wrapper.text()).toContain('Renamed Font')
  })

  it('deletes an imported font and resets the active selection to the default font', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm')
    const { wrapper, store } = mountApp()
    await flushPromises()
    store.settings.titleFontId = 'local-font-id'
    store.settings.titleFontName = 'My Custom Font'

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await buttonByText(wrapper, '删除')!.trigger('click')
    await flushPromises()

    expect(fontMocks.delete).toHaveBeenCalledWith('local-font-id')
    expect(fontMocks.unregister).toHaveBeenCalledWith('local-font-id')
    expect(store.settings.titleFontId).toBe('builtin:system-sans-serif')
    expect(wrapper.text()).not.toContain('My Custom Font')
  })

  it('keeps a successfully saved font registered without requiring another storage read', async () => {
    const { wrapper, store } = mountApp()
    await flushPromises()
    fontMocks.list.mockRejectedValueOnce(new Error('unexpected second read'))

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await wrapper.find('input[placeholder="请输入不可重复的字体名称"]').setValue('My Custom Font')
    await chooseFontFile(wrapper)
    await buttonByText(wrapper, '确认新增')!.trigger('click')
    await flushPromises()

    expect(fontMocks.list).toHaveBeenCalledOnce()
    expect(fontMocks.unregister).not.toHaveBeenCalled()
    expect(store.settings.titleFontId).toBe('local-font-id')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
  })

  it('rolls back runtime registration when persistence fails', async () => {
    const { wrapper, store } = mountApp()
    await flushPromises()
    const originalId = store.settings.titleFontId
    fontMocks.save.mockRejectedValueOnce(new Error('字体保存失败：quota exceeded'))

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await wrapper.find('input[placeholder="请输入不可重复的字体名称"]').setValue('My Custom Font')
    await chooseFontFile(wrapper)
    await buttonByText(wrapper, '确认新增')!.trigger('click')
    await flushPromises()

    expect(fontMocks.unregister).toHaveBeenCalledWith('local-font-id')
    expect(wrapper.text()).toContain('字体保存失败：quota exceeded')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
    expect(store.settings.titleFontId).toBe(originalId)
  })

  it('uses the native picker on desktop and continues through the existing add-font flow', async () => {
    fontMocks.isDesktop.mockReturnValue(true)
    fontMocks.selectDesktopFile.mockResolvedValue(new File([new Uint8Array([1, 2, 3])], 'desktop.otf'))
    const { wrapper, store } = mountApp()
    await flushPromises()

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    await wrapper.find('input[placeholder="请输入不可重复的字体名称"]').setValue('Desktop Font')
    expect(wrapper.find('.font-file-picker input[type="file"]').exists()).toBe(false)

    await buttonByText(wrapper, '选择字体文件')!.trigger('click')
    await flushPromises()
    expect(fontMocks.selectDesktopFile).toHaveBeenCalledOnce()
    expect(wrapper.text()).toContain('desktop.otf')

    await buttonByText(wrapper, '确认新增')!.trigger('click')
    await flushPromises()
    expect(fontMocks.validate).toHaveBeenCalledWith('Desktop Font', expect.objectContaining({ name: 'desktop.otf' }))
    expect(store.settings.titleFontId).toBe('local-font-id')
  })

  it('keeps the desktop dialog and entered font name unchanged when native selection is cancelled or fails', async () => {
    fontMocks.isDesktop.mockReturnValue(true)
    fontMocks.selectDesktopFile.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('字体文件读取失败：denied'))
    const { wrapper } = mountApp()
    await flushPromises()

    await buttonByText(wrapper, '管理字体')!.trigger('click')
    const nameInput = wrapper.find('input[placeholder="请输入不可重复的字体名称"]')
    await nameInput.setValue('Keep This Name')

    await buttonByText(wrapper, '选择字体文件')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
    expect(nameInput.element.value).toBe('Keep This Name')
    expect(wrapper.text()).toContain('尚未选择文件')
    expect(wrapper.text()).not.toContain('字体文件读取失败')

    await buttonByText(wrapper, '选择字体文件')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
    expect(nameInput.element.value).toBe('Keep This Name')
    expect(wrapper.text()).toContain('字体文件读取失败：denied')
  })
})
