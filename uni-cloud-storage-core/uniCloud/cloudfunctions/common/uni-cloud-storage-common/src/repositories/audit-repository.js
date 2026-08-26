'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-audit-logs'

function repositoryInvalid() {
  return new StorageError('CONFIG_INVALID', 'Audit repository operation failed')
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function compact(document) {
  return Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined))
}

function fromDocument(document) {
  if (!document) return null
  return compact({
    id: document._id,
    actorId: document.actor_id,
    permission: document.permission,
    action: document.action,
    targetType: document.target_type,
    targetId: document.target_id,
    beforeRevision: document.before_revision,
    afterRevision: document.after_revision,
    beforeCredentialHint: document.before_credential_hint,
    afterCredentialHint: document.after_credential_hint,
    result: document.result,
    errorCode: document.error_code,
    requestId: document.request_id,
    createdAt: document.created_at
  })
}

function auditDocument(entry) {
  if (entry && typeof entry.providerId === 'string') {
    return {
      actor_id: 'maintenance',
      permission: 'uni-cloud-storage.provider.rotate-key',
      action: 'reencrypt_provider_credentials',
      target_type: 'provider',
      target_id: entry.providerId,
      before_credential_hint: entry.fromVersion,
      after_credential_hint: entry.toVersion,
      result: entry.result === 'skipped' ? 'failed' : entry.result,
      created_at: Date.now()
    }
  }
  return compact({
    actor_id: entry.actorId,
    permission: entry.permission,
    action: entry.action,
    target_type: entry.targetType,
    target_id: entry.targetId,
    before_revision: entry.beforeRevision,
    after_revision: entry.afterRevision,
    before_credential_hint: entry.beforeCredentialHint,
    after_credential_hint: entry.afterCredentialHint,
    result: entry.result,
    error_code: entry.errorCode,
    request_id: entry.requestId,
    created_at: entry.createdAt
  })
}

function pageInput(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function auditQuery(input) {
  const query = {}
  for (const [inputField, documentField] of [
    ['actorId', 'actor_id'],
    ['permission', 'permission'],
    ['action', 'action'],
    ['targetType', 'target_type'],
    ['targetId', 'target_id'],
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

function createAuditRepository(db) {
  if (!db || typeof db.collection !== 'function') throw repositoryInvalid()
  const collection = db.collection(COLLECTION)

  return {
    async append(entry) {
      const document = auditDocument(entry || {})
      try {
        const result = await collection.add(document)
        return fromDocument({ _id: result && result.id, ...document })
      } catch (_) {
        throw repositoryInvalid()
      }
    },
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = auditQuery(input)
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

function createMemoryAuditRepository(initialEntries = []) {
  const entries = initialEntries.map((entry, index) => fromDocument({
    _id: entry.id || `audit-${index + 1}`,
    ...auditDocument(entry)
  }))

  return {
    async append(entry) {
      const document = auditDocument(entry || {})
      const record = fromDocument({ _id: `audit-${entries.length + 1}`, ...document })
      entries.push(clone(record))
      return clone(record)
    },
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = auditQuery(input)
      const matches = entries.filter((entry) =>
        Object.entries(query).every(([field, value]) => {
          const camel = {
            actor_id: 'actorId',
            target_type: 'targetType',
            target_id: 'targetId'
          }[field] || field
          return entry[camel] === value
        }) && inTimeRange(entry.createdAt, input)
      )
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
  createAuditRepository,
  createMemoryAuditRepository
}
