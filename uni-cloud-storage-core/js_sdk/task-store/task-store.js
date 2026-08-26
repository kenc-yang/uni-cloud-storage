import { ERROR_CODES, StorageClientError } from '../errors.js'

const SAFE_RECORD_FIELDS = Object.freeze([
  'taskId',
  'fileId',
  'scene',
  'source',
  'fileName',
  'mimeType',
  'extension',
  'size',
  'lastModified',
  'sampleFingerprint',
  'networkPolicy',
  'status',
  'uploadMode',
  'partSize',
  'maxConcurrency',
  'totalParts',
  'completedPartNumbers',
  'errorCode',
  'errorRetryable',
  'retryCount',
  'expiresAt',
  'createdAt',
  'updatedAt'
])

function invalid(message) {
  return new StorageClientError(ERROR_CODES.CONFIG_INVALID, message)
}

function localSource(value) {
  if (typeof value !== 'string' || value.length === 0) return undefined
  if (/^https?:\/\//i.test(value)) return undefined
  return value.slice(0, 4096)
}

function safePartNumbers(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item) =>
    Number.isSafeInteger(item) && item >= 1 && item <= 10000
  ))].sort((a, b) => a - b)
}

const ERROR_CODE_VALUES = new Set(Object.values(ERROR_CODES))

export function sanitizeTaskRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      typeof record.taskId !== 'string' || record.taskId.length === 0) {
    throw invalid('Local upload task record is invalid')
  }
  const safe = {}
  for (const field of SAFE_RECORD_FIELDS) {
    if (record[field] !== undefined) safe[field] = record[field]
  }
  safe.taskId = record.taskId
  const source = localSource(record.source)
  if (source === undefined) delete safe.source
  else safe.source = source
  safe.completedPartNumbers = safePartNumbers(record.completedPartNumbers)
  if (safe.networkPolicy !== 'wifi-only') safe.networkPolicy = 'any'
  if (!ERROR_CODE_VALUES.has(safe.errorCode)) delete safe.errorCode
  if (typeof safe.errorRetryable !== 'boolean') delete safe.errorRetryable
  if (!Number.isSafeInteger(safe.maxConcurrency) ||
      safe.maxConcurrency < 1 || safe.maxConcurrency > 32) {
    delete safe.maxConcurrency
  }
  for (const field of [
    'size',
    'lastModified',
    'partSize',
    'maxConcurrency',
    'totalParts',
    'retryCount',
    'expiresAt',
    'createdAt',
    'updatedAt'
  ]) {
    if (safe[field] !== undefined && !Number.isFinite(safe[field])) delete safe[field]
  }
  return safe
}

export function assertTaskStore(taskStore) {
  if (!taskStore ||
      typeof taskStore.getTask !== 'function' ||
      typeof taskStore.updateTask !== 'function' ||
      typeof taskStore.deleteTask !== 'function' ||
      typeof taskStore.listTasks !== 'function') {
    throw invalid('Upload task store is invalid')
  }
  return taskStore
}

export class MemoryTaskStore {
  constructor(records = []) {
    this._records = new Map()
    for (const record of records) {
      const safe = sanitizeTaskRecord(record)
      this._records.set(safe.taskId, safe)
    }
  }

  async getTask(taskId) {
    const record = this._records.get(taskId)
    return record ? structuredClone(record) : null
  }

  async updateTask(record) {
    const existing = this._records.get(record.taskId) || {}
    const safe = sanitizeTaskRecord({ ...existing, ...record })
    this._records.set(safe.taskId, safe)
    return structuredClone(safe)
  }

  async deleteTask(taskId) {
    this._records.delete(taskId)
  }

  async listTasks(filter = {}) {
    return [...this._records.values()]
      .filter((record) => !filter.status || record.status === filter.status)
      .filter((record) => !filter.scene || record.scene === filter.scene)
      .map((record) => structuredClone(record))
  }
}

export { SAFE_RECORD_FIELDS }
