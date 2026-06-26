import { BUILT_IN_TITLE_FONTS } from '../types/workspace'
import type { LocalTitleFontRecord, TitleFontFormat } from '../types/workspace'

const DATABASE_NAME = 'long-image-tool'
const DATABASE_VERSION = 1
const FONT_STORE_NAME = 'local-title-fonts'
const FONT_NAME_INDEX = 'normalizedName'
const SUPPORTED_FONT_FORMATS: readonly TitleFontFormat[] = ['ttf', 'otf', 'woff', 'woff2']

export interface AddLocalTitleFontInput {
  name: string
  fileName: string
  format: TitleFontFormat
  data: ArrayBuffer
}

export interface UpdateLocalTitleFontInput {
  name: string
  fileName?: string
  format?: TitleFontFormat
  data?: ArrayBuffer
}

export interface LocalTitleFontStorage {
  add(record: LocalTitleFontRecord): Promise<void>
  update(record: LocalTitleFontRecord): Promise<void>
  delete(id: string): Promise<void>
  getById(id: string): Promise<LocalTitleFontRecord | undefined>
  list(): Promise<LocalTitleFontRecord[]>
}

export interface LocalTitleFontLibraryOptions {
  createId?: () => string
  now?: () => string
}

export class LocalTitleFontLibrary {
  private readonly createId: () => string
  private readonly now: () => string

  constructor(
    private readonly storage: LocalTitleFontStorage = new IndexedDbLocalTitleFontStorage(),
    options: LocalTitleFontLibraryOptions = {},
  ) {
    this.createId = options.createId ?? (() => crypto.randomUUID())
    this.now = options.now ?? (() => new Date().toISOString())
  }

  async add(input: AddLocalTitleFontInput): Promise<LocalTitleFontRecord> {
    const record = await this.create(input)
    await this.save(record)
    return cloneLocalTitleFontRecord(record)
  }

  async create(input: AddLocalTitleFontInput): Promise<LocalTitleFontRecord> {
    const name = normalizeTitleFontDisplayName(input.name)
    const normalizedName = normalizeTitleFontName(name)
    validateFontNameIsAvailable(normalizedName, await this.storage.list())

    return {
      id: this.createId(),
      name,
      normalizedName,
      fileName: input.fileName,
      format: validateFontFormat(input.format),
      data: input.data.slice(0),
      createdAt: this.now(),
    }
  }

  async save(record: LocalTitleFontRecord): Promise<void> {
    validateFontNameIsAvailable(record.normalizedName, await this.storage.list())
    try {
      await this.storage.add(cloneLocalTitleFontRecord(record))
    } catch (error) {
      throw new Error(`字体保存失败：${errorMessage(error)}`, { cause: error })
    }
  }

  async update(id: string, input: UpdateLocalTitleFontInput): Promise<LocalTitleFontRecord> {
    const existing = await this.storage.getById(id)
    if (!existing) {
      throw new Error('字体不存在或已被删除')
    }

    const name = normalizeTitleFontDisplayName(input.name)
    const normalizedName = normalizeTitleFontName(name)
    validateFontNameIsAvailable(normalizedName, await this.storage.list(), id)
    const record: LocalTitleFontRecord = {
      ...existing,
      name,
      normalizedName,
      fileName: input.fileName ?? existing.fileName,
      format: input.format ? validateFontFormat(input.format) : existing.format,
      data: input.data?.slice(0) ?? existing.data.slice(0),
    }

    try {
      await this.storage.update(cloneLocalTitleFontRecord(record))
    } catch (error) {
      throw new Error(`字体更新失败：${errorMessage(error)}`, { cause: error })
    }
    return cloneLocalTitleFontRecord(record)
  }

  async delete(id: string): Promise<void> {
    try {
      await this.storage.delete(id)
    } catch (error) {
      throw new Error(`字体删除失败：${errorMessage(error)}`, { cause: error })
    }
  }

  async getById(id: string): Promise<LocalTitleFontRecord | undefined> {
    const record = await this.storage.getById(id)
    return record ? cloneLocalTitleFontRecord(record) : undefined
  }

  async list(): Promise<LocalTitleFontRecord[]> {
    const records = await this.storage.list()
    return records.map(cloneLocalTitleFontRecord).sort((first, second) => first.createdAt.localeCompare(second.createdAt))
  }
}

export class IndexedDbLocalTitleFontStorage implements LocalTitleFontStorage {
  constructor(private readonly indexedDb: IDBFactory | undefined = globalThis.indexedDB) {}

  async add(record: LocalTitleFontRecord): Promise<void> {
    const database = await this.openDatabase()
    try {
      const transaction = database.transaction(FONT_STORE_NAME, 'readwrite')
      const completed = waitForTransaction(transaction)
      transaction.objectStore(FONT_STORE_NAME).add(cloneLocalTitleFontRecord(record))
      await completed
    } finally {
      database.close()
    }
  }

  async update(record: LocalTitleFontRecord): Promise<void> {
    const database = await this.openDatabase()
    try {
      const transaction = database.transaction(FONT_STORE_NAME, 'readwrite')
      const completed = waitForTransaction(transaction)
      transaction.objectStore(FONT_STORE_NAME).put(cloneLocalTitleFontRecord(record))
      await completed
    } finally {
      database.close()
    }
  }

  async delete(id: string): Promise<void> {
    const database = await this.openDatabase()
    try {
      const transaction = database.transaction(FONT_STORE_NAME, 'readwrite')
      const completed = waitForTransaction(transaction)
      transaction.objectStore(FONT_STORE_NAME).delete(id)
      await completed
    } finally {
      database.close()
    }
  }

  async getById(id: string): Promise<LocalTitleFontRecord | undefined> {
    const database = await this.openDatabase()
    try {
      const transaction = database.transaction(FONT_STORE_NAME, 'readonly')
      const completed = waitForTransaction(transaction)
      const request = transaction.objectStore(FONT_STORE_NAME).get(id)
      const [record] = await Promise.all([waitForRequest<LocalTitleFontRecord | undefined>(request), completed])
      return record ? cloneLocalTitleFontRecord(record) : undefined
    } finally {
      database.close()
    }
  }

  async list(): Promise<LocalTitleFontRecord[]> {
    const database = await this.openDatabase()
    try {
      const transaction = database.transaction(FONT_STORE_NAME, 'readonly')
      const completed = waitForTransaction(transaction)
      const request = transaction.objectStore(FONT_STORE_NAME).getAll()
      const [records] = await Promise.all([waitForRequest<LocalTitleFontRecord[]>(request), completed])
      return records.map(cloneLocalTitleFontRecord)
    } finally {
      database.close()
    }
  }

  private async openDatabase() {
    if (!this.indexedDb) {
      throw new Error('当前环境不支持 IndexedDB')
    }

    const request = this.indexedDb.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(FONT_STORE_NAME)) {
        const store = database.createObjectStore(FONT_STORE_NAME, { keyPath: 'id' })
        store.createIndex(FONT_NAME_INDEX, FONT_NAME_INDEX, { unique: true })
      }
    }
    return waitForRequest<IDBDatabase>(request)
  }
}

export function normalizeTitleFontDisplayName(name: string) {
  const normalized = name.trim()
  if (!normalized) {
    throw new Error('字体名称不能为空')
  }
  return normalized
}

export function normalizeTitleFontName(name: string) {
  return normalizeTitleFontDisplayName(name).toLocaleLowerCase('en-US')
}

export function cloneLocalTitleFontRecord(record: LocalTitleFontRecord): LocalTitleFontRecord {
  return {
    id: record.id,
    name: record.name,
    normalizedName: record.normalizedName,
    fileName: record.fileName,
    format: record.format,
    data: record.data.slice(0),
    createdAt: record.createdAt,
  }
}

function validateFontNameIsAvailable(normalizedName: string, localFonts: LocalTitleFontRecord[], excludedId?: string) {
  const matchesBuiltIn = BUILT_IN_TITLE_FONTS.some((font) => normalizeTitleFontName(font.name) === normalizedName)
  const matchesLocal = localFonts.some((font) => font.id !== excludedId && font.normalizedName === normalizedName)
  if (matchesBuiltIn || matchesLocal) {
    throw new Error('字体名称已存在')
  }
}

function validateFontFormat(format: TitleFontFormat) {
  if (!SUPPORTED_FONT_FORMATS.includes(format)) {
    throw new Error('字体格式不受支持')
  }
  return format
}

function waitForRequest<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 请求失败'))
  })
}

function waitForTransaction(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB 事务失败'))
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB 事务已中止'))
  })
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '未知错误'
}
