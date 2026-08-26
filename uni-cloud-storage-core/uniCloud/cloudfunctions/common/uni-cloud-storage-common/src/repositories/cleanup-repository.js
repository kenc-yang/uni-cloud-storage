'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-cleanup-logs'

function repositoryInvalid() {
  return new StorageError('CONFIG_INVALID', 'Cleanup repository operation failed')
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined))
}

function fromDocument(document) {
  if (!document) return null
  return compact({
    id: document._id,
    cleanupType: document.cleanup_type,
    targetType: document.target_type,
    targetId: document.target_id,
    providerInstanceId: document.provider_instance_id,
    result: document.result,
    errorCode: document.error_code,
    errorMessage: document.error_message,
    durationMs: document.duration_ms,
    requestId: document.request_id,
    createdAt: document.created_at
  })
}

function toDocument(entry) {
  return compact({
    cleanup_type: entry.cleanupType,
    target_type: entry.targetType,
    target_id: entry.targetId,
    provider_instance_id: entry.providerInstanceId,
    result: entry.result,
    error_code: entry.errorCode,
    error_message: entry.errorMessage,
    duration_ms: entry.durationMs,
    request_id: entry.requestId,
    created_at: entry.createdAt
  })
}

function pageInput(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function cleanupQuery(input) {
  const query = {}
  for (const [inputField, documentField] of [
    ['cleanupType', 'cleanup_type'],
    ['targetType', 'target_type'],
    ['targetId', 'target_id'],
    ['providerInstanceId', 'provider_instance_id'],
    ['result', 'result']
  ]) {
    const value = input && input[inputField]
    if (typeof value === 'string' && value.length > 0 && value.length <= 128) query[documentField] = value
  }
  return query
}

function timeRange(input) {
  const from = Number.isFinite(input && input.from) && input.from >= 0 ? input.from : undefined
  const to = Number.isFinite(input && input.to) && input.to >= 0 ? input.to : undefined
  if (from !== undefined && to !== undefined && from > to) throw repositoryInvalid()
  return { from, to }
}

function timeCondition(db, input) {
  const range = timeRange(input)
  if (range.from === undefined && range.to === undefined) return undefined
  const command = db && db.command
  if (!command || typeof command.gte !== 'function' || typeof command.lte !== 'function') {
    throw repositoryInvalid()
  }
  if (range.from === undefined) return command.lte(range.to)
  if (range.to === undefined) return command.gte(range.from)
  const lower = command.gte(range.from)
  if (!lower || typeof lower.and !== 'function') throw repositoryInvalid()
  return lower.and(command.lte(range.to))
}

function inTimeRange(value, input) {
  const range = timeRange(input)
  return (range.from === undefined || value >= range.from) &&
    (range.to === undefined || value <= range.to)
}

function createCleanupRepository(db) {
  if (!db || typeof db.collection !== 'function') throw repositoryInvalid()
  const collection = db.collection(COLLECTION)
  return {
    async append(entry) {
      const document = toDocument(entry || {})
      try {
        const result = await collection.add(document)
        return fromDocument({ _id: result && result.id, ...document })
      } catch (_) {
        throw repositoryInvalid()
      }
    },
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = cleanupQuery(input)
      const createdAt = timeCondition(db, input)
      if (createdAt !== undefined) query.created_at = createdAt
      const source = Object.keys(query).length > 0 ? collection.where(query) : collection
      const countResult = typeof source.count === 'function' ? await source.count() : null
      let request = source
      if (typeof request.orderBy === 'function') request = request.orderBy('created_at', 'desc')
      if (typeof request.skip === 'function') request = request.skip((pagination.page - 1) * pagination.pageSize)
      if (typeof request.limit === 'function') request = request.limit(pagination.pageSize)
      const result = await request.get()
      const documents = result && Array.isArray(result.data) ? result.data : []
      return {
        items: documents.map(fromDocument),
        total: countResult && typeof countResult.total === 'number' ? countResult.total : documents.length,
        ...pagination
      }
    }
  }
}

function createMemoryCleanupRepository(initialEntries = []) {
  const entries = initialEntries.map((entry, index) => ({
    id: entry.id || `cleanup-${index + 1}`,
    ...clone(entry)
  }))
  return {
    async append(entry) {
      const record = { id: `cleanup-${entries.length + 1}`, ...clone(entry) }
      entries.push(record)
      return clone(record)
    },
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = cleanupQuery(input)
      const matches = entries
        .filter((entry) =>
          Object.entries(query).every(([field, value]) => {
            const camel = {
              cleanup_type: 'cleanupType',
              target_type: 'targetType',
              target_id: 'targetId',
              provider_instance_id: 'providerInstanceId'
            }[field] || field
            return entry[camel] === value
          }) && inTimeRange(entry.createdAt, input)
        )
        .map((entry, index) => ({ entry, index }))
        .sort((left, right) => {
          const createdAt = (Number.isFinite(right.entry.createdAt) ? right.entry.createdAt : 0) -
            (Number.isFinite(left.entry.createdAt) ? left.entry.createdAt : 0)
          return createdAt || right.index - left.index
        })
        .map(({ entry }) => entry)
      const offset = (pagination.page - 1) * pagination.pageSize
      return {
        items: matches.slice(offset, offset + pagination.pageSize).map(clone),
        total: matches.length,
        ...pagination
      }
    }
  }
}

module.exports = {
  createCleanupRepository,
  createMemoryCleanupRepository
}
