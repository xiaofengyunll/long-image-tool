import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { PsbParseResult } from '../../src/types/psb'

const parsePsbMock = vi.fn()
const selectPsbFileMock = vi.fn()

vi.mock('../../src/utils/psbImport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/psbImport')>()
  return {
    ...actual,
    parsePsb: parsePsbMock,
    selectPsbFile: selectPsbFileMock,
  }
})

function parseResult(): PsbParseResult {
  return {
    version: 1,
    source: {
      path: 'G:/design/sample.psb',
      fileSize: 1024,
    },
    document: {
      format: 'PSB',
      width: 640,
      height: 480,
      depth: 8,
      colorMode: 'RGB',
    },
    layers: [],
    warnings: [
      {
        code: 'NON_PSB_FORMAT',
        section: 'Header',
        offset: 4,
        message: 'PSD file parsed in PSB entry',
      },
    ],
    errors: [],
  }
}

describe('workspace PSB import state', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    parsePsbMock.mockReset()
    selectPsbFileMock.mockReset()
  })

  it('stores PSB parse results without redrawing the long-image canvas', async () => {
    const { useWorkspaceStore } = await import('../../src/stores/workspace')
    const store = useWorkspaceStore()
    const result = parseResult()
    parsePsbMock.mockResolvedValue(result)

    await store.parseSelectedPsb('G:/design/sample.psb')

    expect(parsePsbMock).toHaveBeenCalledWith('G:/design/sample.psb')
    expect(store.psbImport).toMatchObject({
      sourcePath: 'G:/design/sample.psb',
      result,
      warnings: result.warnings,
      error: null,
      isParsing: false,
      status: 'ready',
    })
    expect(store.psbImport.parsedAt).toEqual(expect.any(String))
    expect(store.renderRevision).toBe(0)
    expect(store.modules).toEqual([])
  })

  it('leaves PSB state untouched when the dialog is cancelled', async () => {
    const { useWorkspaceStore } = await import('../../src/stores/workspace')
    const store = useWorkspaceStore()
    selectPsbFileMock.mockResolvedValue(null)

    await store.importPsbFile()

    expect(parsePsbMock).not.toHaveBeenCalled()
    expect(store.psbImport).toMatchObject({
      sourcePath: '',
      result: null,
      warnings: [],
      error: null,
      parsedAt: null,
      isParsing: false,
      status: 'idle',
    })
  })
})
