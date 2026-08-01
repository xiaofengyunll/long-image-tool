import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspaceStore } from '../../src/stores/workspace'
import { createDefaultSettings } from '../../src/utils/settings'
import type { ConfigImagePayload } from '../../src/types/workspace'

function imageFile(name: string) {
  return new File(['image'], name, { type: 'image/png' })
}

function assetFolderImageFile(name: string, relativePath: string) {
  const file = imageFile(name)
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
  })
  return file
}

async function assetArchiveFile(name: string) {
  const zip = new JSZip()
  zip.file('素材/模块B/image-2.png', 'image')
  const blob = await zip.generateAsync({ type: 'blob' })
  return new File([blob], name, { type: 'application/zip' })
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

function workspaceConfigFile(settings = createDefaultSettings(), footerImage: ConfigImagePayload | null = configImage('footer.png')) {
  return new File(
    [
      JSON.stringify({
        version: 1,
        exportedAt: '2026-06-11T00:00:00.000Z',
        headerImage: configImage('header.png'),
        footerImage,
        moduleHeaderDecorationImage: null,
        settings,
      }),
    ],
    'workspace.json',
    { type: 'application/json' },
  )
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

  it('keeps continuous shape updates off the Canvas revision path and commits one boundary refresh', () => {
    const store = useWorkspaceStore()
    store.addShape('parallelogram', 10, 20)
    const shapeId = store.placedShapes[0]!.id
    const revisionBeforeDrag = store.renderRevision

    store.pushUndoSnapshot()
    store.updateShape(shapeId, { x: 25 }, { recordUndo: false, refreshPreview: false })
    store.updateShape(shapeId, { x: 40 }, { recordUndo: false, refreshPreview: false })

    expect(store.placedShapes[0]!.x).toBe(40)
    expect(store.renderRevision).toBe(revisionBeforeDrag)

    store.requestPreviewRefresh()
    expect(store.renderRevision).toBe(revisionBeforeDrag + 1)
    expect(store.undo()).toBe(true)
    expect(store.placedShapes[0]!.x).toBe(10)
  })

  it('keeps continuous text-box movement and resizing off the Canvas revision path', () => {
    const store = useWorkspaceStore()
    store.addTextBox(10, 20, 200, 30)
    const textBoxId = store.textBoxes[0]!.id
    const revisionBeforeDrag = store.renderRevision

    store.pushUndoSnapshot()
    store.updateTextBox(textBoxId, { x: 25.25, y: 35.5 }, { recordUndo: false, refreshPreview: false })
    store.updateTextBox(textBoxId, { x: 30.75, width: 240.25 }, { recordUndo: false, refreshPreview: false })

    expect(store.textBoxes[0]).toMatchObject({ x: 30.75, y: 35.5, width: 240.25 })
    expect(store.renderRevision).toBe(revisionBeforeDrag)
    expect(store.undo()).toBe(true)
    expect(store.textBoxes[0]).toMatchObject({ x: 10, y: 20, width: 200 })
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

  it('restores imported asset card state when undoing an asset import', async () => {
    const store = useWorkspaceStore()

    await store.importAssetFolder([
      assetFolderImageFile('image-1.png', '素材/模块A/image-1.png'),
    ])

    expect(store.imports.assetsFolder?.name).toBe('image-1.png')
    expect(store.modules).toHaveLength(1)
    expect(store.assetStats?.sourceName).toBe('image-1.png')

    expect(store.undo()).toBe(true)

    expect(store.imports.assetsFolder).toBeNull()
    expect(store.modules).toHaveLength(0)
    expect(store.assetStats).toBeNull()
  })

  it('keeps folder and archive asset import cards mutually exclusive', async () => {
    const store = useWorkspaceStore()

    await store.importAssetFolder([
      assetFolderImageFile('image-1.png', '素材/模块A/image-1.png'),
    ])
    await store.importAssetArchive([await assetArchiveFile('素材包.zip')])

    expect(store.imports.assetsFolder).toBeNull()
    expect(store.imports.assetsArchive?.name).toBe('素材包.zip')
    expect(store.modules[0]?.title).toBe('模块B')
  })

  it('resets the complete workspace state including imports, files, text boxes, and PSB state', async () => {
    const store = useWorkspaceStore()

    await store.importWorkspaceConfig([workspaceConfigFile()])
    await store.importAssetFolder([
      assetFolderImageFile('image-1.png', '素材/模块A/image-1.png'),
    ])
    await store.importModuleDecorationImage([imageFile('decoration.png')])
    store.addTextBox(10, 20, 100, 40)
    store.psbImport.sourcePath = 'G:/design/template.psb'
    store.psbImport.error = {
      code: 'PSB_PARSE_FAILED',
      section: 'Frontend',
      offset: 0,
      message: '解析失败',
    }
    store.psbImport.status = 'error'

    expect(store.headerImage).not.toBeNull()
    expect(store.footerImage).not.toBeNull()
    expect(store.imports.config).not.toBeNull()
    expect(store.modules).toHaveLength(1)
    expect(store.textBoxes).toHaveLength(1)
    expect(store.canUndo()).toBe(true)

    vi.mocked(URL.revokeObjectURL).mockClear()
    store.resetSettings()

    expect(store.headerImage).toBeNull()
    expect(store.footerImage).toBeNull()
    expect(store.moduleDecorationImage).toBeNull()
    expect(store.appliedModuleDecorationImage).toBeNull()
    expect(store.modules).toHaveLength(0)
    expect(store.appliedModules).toHaveLength(0)
    expect(store.textBoxes).toHaveLength(0)
    expect(store.assetStats).toBeNull()
    expect(store.errors).toEqual([])
    expect(store.imports).toEqual({
      header: null,
      footer: null,
      assetsFolder: null,
      assetsArchive: null,
      config: null,
    })
    expect(store.psbImport).toMatchObject({
      sourcePath: '',
      result: null,
      warnings: [],
      error: null,
      parsedAt: null,
      isParsing: false,
      status: 'idle',
    })
    expect(store.settings).toEqual(createDefaultSettings())
    expect(store.appliedSettings).toEqual(createDefaultSettings())
    expect(store.canUndo()).toBe(false)
    expect(store.progress).toMatchObject({
      stage: 'idle',
      percent: 0,
      message: '已重置工作区',
    })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:generated-1')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:generated-2')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:image-1.png')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:decoration.png')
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

  it('falls missing imported fonts back to the default reference and reports the original name', async () => {
    const store = useWorkspaceStore()
    const settings = createDefaultSettings()
    settings.titleFontId = '6ba7b810-9dad-41d1-80b4-00c04fd430c8'
    settings.titleFontName = 'Missing Custom Font'

    await store.importWorkspaceConfig([workspaceConfigFile(settings)])

    expect(store.settings.titleFontId).toBe('builtin:system-sans-serif')
    expect(store.settings.titleFontName).toBe('System Sans')
    expect(store.appliedSettings.titleFontId).toBe('builtin:system-sans-serif')
    expect(store.errors).toEqual(['当前环境中缺少字体「Missing Custom Font」，已切换为默认字体「System Sans」'])
    expect(store.progress.message).toBe('历史配置已导入，缺失字体已回退，正在刷新预览')
  })

  it('imports workspace configs without a footer image', async () => {
    const store = useWorkspaceStore()

    await store.importWorkspaceConfig([workspaceConfigFile(createDefaultSettings(), null)])

    expect(store.headerImage).toMatchObject({ name: 'header.png' })
    expect(store.footerImage).toBeNull()
    expect(store.imports.header?.name).toBe('header.png')
    expect(store.imports.footer).toBeNull()
    expect(store.errors).toEqual([])
    expect(store.progress.message).toBe('历史配置已导入，正在刷新预览')
  })
  it('restores module image order when undoing image reorder', async () => {
    const store = useWorkspaceStore()

    await store.importAssetFolder([
      assetFolderImageFile('image-1.png', 'assets/ModuleA/image-1.png'),
      assetFolderImageFile('image-2.png', 'assets/ModuleA/image-2.png'),
      assetFolderImageFile('image-3.png', 'assets/ModuleA/image-3.png'),
    ])
    const moduleId = store.modules[0]!.id

    expect(store.modules[0]!.images.map((image) => image.name)).toEqual(['image-1.png', 'image-2.png', 'image-3.png'])
    expect(store.reorderModuleImages(moduleId, 0, 2)).toBe(true)
    expect(store.modules[0]!.images.map((image) => image.name)).toEqual(['image-2.png', 'image-3.png', 'image-1.png'])

    expect(store.undo()).toBe(true)
    expect(store.modules[0]!.images.map((image) => image.name)).toEqual(['image-1.png', 'image-2.png', 'image-3.png'])
    expect(store.modules[0]!.images.map((image) => image.order)).toEqual([1, 2, 3])
  })

  it('restores deleted module images when undoing image removal', async () => {
    const store = useWorkspaceStore()

    await store.importAssetFolder([
      assetFolderImageFile('image-1.png', 'assets/ModuleA/image-1.png'),
      assetFolderImageFile('image-2.png', 'assets/ModuleA/image-2.png'),
    ])
    const moduleId = store.modules[0]!.id
    const removedImageId = store.modules[0]!.images[0]!.id

    expect(store.removeModuleImage(moduleId, removedImageId)).toBe(true)
    expect(store.modules[0]!.images.map((image) => image.name)).toEqual(['image-2.png'])

    expect(store.undo()).toBe(true)
    expect(store.modules[0]!.images.map((image) => image.name)).toEqual(['image-1.png', 'image-2.png'])
    expect(store.modules[0]!.images.map((image) => image.order)).toEqual([1, 2])
  })
  it('adds and removes modules with undo support', () => {
    const store = useWorkspaceStore()

    const moduleId = store.addModule('Custom Module')
    expect(store.modules).toHaveLength(1)
    expect(store.modules[0]).toMatchObject({ id: moduleId, order: 1, title: 'Custom Module', sourceName: 'Custom Module', images: [] })
    expect(store.moduleCount).toBe(1)

    expect(store.removeModule(moduleId)).toBe(true)
    expect(store.modules).toHaveLength(0)
    expect(store.moduleCount).toBe(0)

    expect(store.undo()).toBe(true)
    expect(store.modules).toHaveLength(1)
    expect(store.modules[0]).toMatchObject({ id: moduleId, order: 1, title: 'Custom Module' })
  })
})
