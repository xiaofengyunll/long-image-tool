import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspaceStore } from '../../src/stores/workspace'
import type { ConfigImagePayload } from '../../src/types/workspace'

function imageFile(name: string) {
  return new File(['image'], name, { type: 'image/png' })
}

function configImage(name: string): ConfigImagePayload {
  return {
    name,
    type: 'image/png',
    size: 5,
    width: 1,
    height: 1,
    dataUrl: 'data:image/png;base64,aW1hZ2U=',
  }
}

describe('workspace render revision', () => {
  beforeEach(() => {
    let generatedObjectUrlIndex = 0

    setActivePinia(createPinia())
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({
        width: 120,
        height: 80,
        close: vi.fn(),
      })),
    )
    vi.spyOn(URL, 'createObjectURL').mockImplementation((source) => {
      if (source instanceof File) {
        return `blob:${source.name}`
      }

      generatedObjectUrlIndex += 1
      return `blob:generated-${generatedObjectUrlIndex}`
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('increments render revision for template imports and visual settings only after apply', async () => {
    const store = useWorkspaceStore()

    await store.importTemplateImage('header', [imageFile('header.png')])
    expect(store.renderRevision).toBe(1)

    store.settings.imageWidth += 20
    expect(store.hasPendingSettings).toBe(true)
    expect(store.renderRevision).toBe(1)

    store.applySettings()
    expect(store.hasPendingSettings).toBe(false)
    expect(store.renderRevision).toBe(2)
  })

  it('does not redraw preview for export-only settings after apply', () => {
    const store = useWorkspaceStore()

    store.settings.exportFileName = 'next-export-name'
    expect(store.hasPendingSettings).toBe(true)

    store.applySettings()
    expect(store.hasPendingSettings).toBe(false)
    expect(store.renderRevision).toBe(0)
    expect(store.progress).toMatchObject({
      stage: 'ready',
      percent: 100,
      message: '配置已应用',
    })
  })

  it('waits to redraw decoration image changes until settings are applied', async () => {
    const store = useWorkspaceStore()

    await store.importModuleDecorationImage([imageFile('decoration.png')])
    expect(store.hasPendingSettings).toBe(true)
    expect(store.renderRevision).toBe(0)

    store.applySettings()
    expect(store.hasPendingSettings).toBe(false)
    expect(store.renderRevision).toBe(1)
  })

  it('applies PSB template config patches directly while preserving missing fields', async () => {
    const store = useWorkspaceStore()

    store.settings.titleHeight = 88
    store.settings.configExportFileName = 'keep-config-name'
    store.applySettings()

    await store.applyPsbTemplateConfigPatch({
      settings: {
        imageWidth: 240,
        moduleGap: 18,
      },
      headerImage: null,
      footerImage: null,
      moduleHeaderDecorationImage: null,
    })

    expect(store.settings.imageWidth).toBe(240)
    expect(store.appliedSettings.imageWidth).toBe(240)
    expect(store.settings.moduleGap).toBe(18)
    expect(store.settings.titleHeight).toBe(88)
    expect(store.settings.configExportFileName).toBe('keep-config-name')
    expect(store.hasPendingSettings).toBe(false)
    expect(store.renderRevision).toBe(2)
    expect(store.progress).toMatchObject({
      stage: 'rendering',
      message: 'PSB 模板配置已应用，正在渲染 Canvas 预览',
    })
  })

  it('replaces PSB template images and releases old object URLs once', async () => {
    const store = useWorkspaceStore()

    await store.importTemplateImage('header', [imageFile('old-header.png')])
    await store.importTemplateImage('footer', [imageFile('old-footer.png')])
    await store.importModuleDecorationImage([imageFile('old-decoration.png')])
    store.applySettings()
    vi.mocked(URL.revokeObjectURL).mockClear()

    const previousRevision = store.renderRevision
    await store.applyPsbTemplateConfigPatch({
      settings: {},
      headerImage: configImage('new-header.png'),
      footerImage: configImage('new-footer.png'),
      moduleHeaderDecorationImage: configImage('new-decoration.png'),
    })

    expect(store.headerImage).toMatchObject({ name: 'new-header.png', objectUrl: 'blob:generated-1' })
    expect(store.footerImage).toMatchObject({ name: 'new-footer.png', objectUrl: 'blob:generated-2' })
    expect(store.moduleDecorationImage).toMatchObject({ name: 'new-decoration.png', objectUrl: 'blob:generated-3' })
    expect(store.appliedModuleDecorationImage).toBe(store.moduleDecorationImage)
    expect(store.imports.header?.name).toBe('new-header.png')
    expect(store.imports.footer?.name).toBe('new-footer.png')
    expect(store.hasPendingSettings).toBe(false)
    expect(store.renderRevision).toBe(previousRevision + 1)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:old-header.png')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:old-footer.png')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:old-decoration.png')
  })

  it('keeps current PSB template state when patch image conversion fails', async () => {
    const store = useWorkspaceStore()

    await store.importTemplateImage('header', [imageFile('old-header.png')])
    store.settings.imageWidth = 360
    store.applySettings()
    vi.mocked(URL.revokeObjectURL).mockClear()

    await expect(
      store.applyPsbTemplateConfigPatch({
        settings: {
          imageWidth: 240,
        },
        headerImage: configImage('new-header.png'),
        footerImage: {
          ...configImage('broken-footer.png'),
          dataUrl: 'data:image/png;base64,not-valid-base64',
        },
        moduleHeaderDecorationImage: null,
      }),
    ).rejects.toThrow('base64 数据无效')

    expect(store.settings.imageWidth).toBe(360)
    expect(store.appliedSettings.imageWidth).toBe(360)
    expect(store.headerImage).toMatchObject({ name: 'old-header.png', objectUrl: 'blob:old-header.png' })
    expect(store.hasPendingSettings).toBe(false)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:generated-1')
  })
})
