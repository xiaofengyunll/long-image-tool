import { describe, expect, it } from 'vitest'
import type { LocalTitleFontRecord } from '../../src/types/workspace'
import { BUILT_IN_TITLE_FONTS } from '../../src/types/workspace'
import {
  IndexedDbLocalTitleFontStorage,
  LocalTitleFontLibrary,
  normalizeTitleFontDisplayName,
  normalizeTitleFontName,
  type LocalTitleFontStorage,
} from '../../src/utils/localFontLibrary'

class MemoryFontStorage implements LocalTitleFontStorage {
  records = new Map<string, LocalTitleFontRecord>()
  failure: Error | undefined

  async add(record: LocalTitleFontRecord) {
    if (this.failure) {
      throw this.failure
    }
    if (this.records.has(record.id)) {
      throw new Error('字体 ID 已存在')
    }
    if (Array.from(this.records.values()).some((item) => item.normalizedName === record.normalizedName)) {
      throw new Error('字体名称已存在')
    }
    this.records.set(record.id, cloneRecord(record))
  }

  async update(record: LocalTitleFontRecord) {
    if (this.failure) {
      throw this.failure
    }
    if (!this.records.has(record.id)) {
      throw new Error('字体不存在')
    }
    if (Array.from(this.records.values()).some((item) => item.id !== record.id && item.normalizedName === record.normalizedName)) {
      throw new Error('字体名称已存在')
    }
    this.records.set(record.id, cloneRecord(record))
  }

  async delete(id: string) {
    if (this.failure) {
      throw this.failure
    }
    this.records.delete(id)
  }

  async getById(id: string) {
    const record = this.records.get(id)
    return record ? cloneRecord(record) : undefined
  }

  async list() {
    return Array.from(this.records.values(), cloneRecord)
  }
}

const fontData = () => new Uint8Array([1, 2, 3]).buffer

function cloneRecord(record: LocalTitleFontRecord): LocalTitleFontRecord {
  return { ...record, data: record.data.slice(0) }
}

function library(storage = new MemoryFontStorage(), ids = ['font-1']) {
  let index = 0
  return new LocalTitleFontLibrary(storage, {
    createId: () => ids[index++] ?? `font-${index}`,
    now: () => '2026-06-11T00:00:00.000Z',
  })
}

describe('local font library', () => {
  it('keeps stable built-in font IDs', () => {
    expect(BUILT_IN_TITLE_FONTS.map((font) => font.id)).toEqual([
      'builtin:system-sans-serif',
      'builtin:microsoft-yahei',
      'builtin:simsun',
      'builtin:simhei',
      'builtin:kaiti',
      'builtin:fangsong',
      'builtin:arial',
      'builtin:helvetica',
      'builtin:times-new-roman',
      'builtin:georgia',
      'builtin:verdana',
    ])
  })

  it('normalizes names and rejects empty names', () => {
    expect(normalizeTitleFontDisplayName('  My Font  ')).toBe('My Font')
    expect(normalizeTitleFontName('  My Font  ')).toBe('my font')
    expect(() => normalizeTitleFontDisplayName('   ')).toThrow('字体名称不能为空')
  })

  it('creates unique IDs and preserves immutable stored IDs', async () => {
    const storage = new MemoryFontStorage()
    const fonts = library(storage, ['font-1', 'font-2'])

    const first = await fonts.add({ name: 'First', fileName: 'first.ttf', format: 'ttf', data: fontData() })
    const second = await fonts.add({ name: 'Second', fileName: 'second.otf', format: 'otf', data: fontData() })
    ;(first as { id: string }).id = 'changed'

    expect(second.id).toBe('font-2')
    expect((await fonts.getById('font-1'))?.id).toBe('font-1')
    await expect(fonts.getById('changed')).resolves.toBeUndefined()
  })

  it('rejects duplicate built-in and local names ignoring case and surrounding spaces', async () => {
    const fonts = library(new MemoryFontStorage(), ['font-1', 'font-2'])

    await expect(
      fonts.add({ name: '  ARIAL ', fileName: 'arial.ttf', format: 'ttf', data: fontData() }),
    ).rejects.toThrow('字体名称已存在')

    await fonts.add({ name: 'My Font', fileName: 'my-font.woff', format: 'woff', data: fontData() })
    await expect(
      fonts.add({ name: ' my FONT ', fileName: 'other.woff2', format: 'woff2', data: fontData() }),
    ).rejects.toThrow('字体名称已存在')
  })

  it('lists and reads complete cloned font records by ID', async () => {
    const fonts = library()
    const added = await fonts.add({ name: '  My Font  ', fileName: 'my-font.woff2', format: 'woff2', data: fontData() })
    new Uint8Array(added.data)[0] = 9

    expect(await fonts.getById('font-1')).toEqual({
      id: 'font-1',
      name: 'My Font',
      normalizedName: 'my font',
      fileName: 'my-font.woff2',
      format: 'woff2',
      data: fontData(),
      createdAt: '2026-06-11T00:00:00.000Z',
    })
    await expect(fonts.list()).resolves.toHaveLength(1)
  })

  it('does not report success when storage fails or an ID is reused', async () => {
    const failingStorage = new MemoryFontStorage()
    failingStorage.failure = new Error('quota exceeded')
    await expect(
      library(failingStorage).add({ name: 'My Font', fileName: 'my.ttf', format: 'ttf', data: fontData() }),
    ).rejects.toThrow('字体保存失败：quota exceeded')

    const storage = new MemoryFontStorage()
    const fonts = library(storage, ['same-id', 'same-id'])
    await fonts.add({ name: 'First', fileName: 'first.ttf', format: 'ttf', data: fontData() })
    await expect(
      fonts.add({ name: 'Second', fileName: 'second.ttf', format: 'ttf', data: fontData() }),
    ).rejects.toThrow('字体保存失败：字体 ID 已存在')
  })

  it('can prepare a font record without persisting it until save succeeds', async () => {
    const storage = new MemoryFontStorage()
    const fonts = library(storage)

    const prepared = await fonts.create({ name: 'Prepared', fileName: 'prepared.ttf', format: 'ttf', data: fontData() })
    expect(await fonts.list()).toEqual([])

    await fonts.save(prepared)
    expect(await fonts.getById(prepared.id)).toMatchObject({ id: prepared.id, name: 'Prepared' })
  })

  it('updates a font without changing its stable ID and supports deletion', async () => {
    const fonts = library()
    const added = await fonts.add({ name: 'Before', fileName: 'before.ttf', format: 'ttf', data: fontData() })

    const updated = await fonts.update(added.id, { name: 'After' })
    expect(updated).toMatchObject({ id: added.id, name: 'After', fileName: 'before.ttf', format: 'ttf' })

    await fonts.delete(added.id)
    await expect(fonts.getById(added.id)).resolves.toBeUndefined()
  })

  it('rejects duplicate names and reports storage failures while updating or deleting', async () => {
    const storage = new MemoryFontStorage()
    const fonts = library(storage, ['font-1', 'font-2'])
    const first = await fonts.add({ name: 'First', fileName: 'first.ttf', format: 'ttf', data: fontData() })
    await fonts.add({ name: 'Second', fileName: 'second.ttf', format: 'ttf', data: fontData() })

    await expect(fonts.update(first.id, { name: ' second ' })).rejects.toThrow('字体名称已存在')
    storage.failure = new Error('quota exceeded')
    await expect(fonts.update(first.id, { name: 'Changed' })).rejects.toThrow('字体更新失败：quota exceeded')
    await expect(fonts.delete(first.id)).rejects.toThrow('字体删除失败：quota exceeded')
  })

  it('reports an explicit error when IndexedDB is unavailable', async () => {
    const storage = new IndexedDbLocalTitleFontStorage(undefined)
    await expect(storage.list()).rejects.toThrow('当前环境不支持 IndexedDB')
  })
})
