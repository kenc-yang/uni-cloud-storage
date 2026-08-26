'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-upload-tasks'

function repositoryInvalid() {
  return new StorageError('CONFIG_INVALID', 'Task repository operation failed')
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function firstDocument(result) {
  return result && Array.isArray(result.data) ? result.data[0] : null
}

function compact(document) {
  return Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined))
}

function partFromDocument(part) {
  return compact({
    partNumber: part.part_number,
    etag: part.etag,
    size: part.size,
    checksum: part.checksum
  })
}

function partDocument(part) {
  return compact({
    part_number: part.partNumber,
    etag: part.etag,
    size: part.size,
    checksum: part.checksum
  })
}

function failoverCleanupItemFromDocument(item) {
  return compact({
    providerInstanceId: item.provider_instance_id,
    provider: item.provider,
    bucket: item.bucket,
    region: item.region,
    objectKey: item.object_key,
    visibility: item.visibility,
    uploadMode: item.upload_mode,
    multipartUploadId: item.multipart_upload_id
  })
}

function failoverCleanupItemDocument(item) {
  return compact({
    provider_instance_id: item.providerInstanceId,
    provider: item.provider,
    bucket: item.bucket,
    region: item.region,
    object_key: item.objectKey,
    visibility: item.visibility,
    upload_mode: item.uploadMode,
    multipart_upload_id: item.multipartUploadId
  })
}

function fromDocument(document) {
  if (!document) return null
  return compact({
    id: document._id,
    taskId: document.task_id,
    fileId: document.file_id,
    userId: document.user_id,
    grantId: document.grant_id,
    routeId: document.route_id,
    routeRevision: document.route_revision,
    providerInstanceId: document.provider_instance_id,
    providerInstanceIds: Array.isArray(document.provider_instance_ids) ? document.provider_instance_ids : [],
    provider: document.provider,
    bucket: document.bucket,
    region: document.region,
    objectKey: document.object_key,
    visibility: document.visibility,
    uploadMode: document.upload_mode,
    multipartUploadId: document.multipart_upload_id,
    partSize: document.part_size,
    maxConcurrency: document.max_concurrency,
    totalParts: document.total_parts,
    confirmedParts: Array.isArray(document.confirmed_parts)
      ? document.confirmed_parts.map(partFromDocument)
      : [],
    status: document.status,
    errorCode: document.error_code,
    errorMessage: document.error_message,
    errorRetryable: document.error_retryable,
    retryCount: document.retry_count,
    providerFailoverCount: document.provider_failover_count,
    providerFailoverFrom: document.provider_failover_from,
    providerFailoverErrorCode: document.provider_failover_error_code,
    failoverCleanupPending: document.failover_cleanup_pending === true,
    failoverCleanupItems: Array.isArray(document.failover_cleanup_items)
      ? document.failover_cleanup_items.map(failoverCleanupItemFromDocument)
      : [],
    cleanupPending: document.cleanup_pending === true,
    expiresAt: document.expires_at,
    idempotencyKey: document.idempotency_key,
    creationSource: document.creation_source,
    createdAt: document.created_at,
    updatedAt: document.updated_at,
    startedAt: document.started_at,
    completedAt: document.completed_at
  })
}

function createDocument(task) {
  return compact({
    task_id: task.taskId,
    file_id: task.fileId,
    user_id: task.userId,
    grant_id: task.grantId,
    route_id: task.routeId,
    route_revision: task.routeRevision,
    provider_instance_id: task.providerInstanceId,
    provider_instance_ids: Array.isArray(task.providerInstanceIds) ? task.providerInstanceIds : undefined,
    provider: task.provider,
    bucket: task.bucket,
    region: task.region,
    object_key: task.objectKey,
    visibility: task.visibility,
    upload_mode: task.uploadMode,
    multipart_upload_id: task.multipartUploadId,
    part_size: task.partSize,
    max_concurrency: task.maxConcurrency,
    total_parts: task.totalParts,
    confirmed_parts: Array.isArray(task.confirmedParts) ? task.confirmedParts.map(partDocument) : [],
    status: task.status,
    error_code: task.errorCode,
    error_message: task.errorMessage,
    error_retryable: task.errorRetryable,
    retry_count: task.retryCount,
    provider_failover_count: task.providerFailoverCount,
    provider_failover_from: task.providerFailoverFrom,
    provider_failover_error_code: task.providerFailoverErrorCode,
    failover_cleanup_pending: task.failoverCleanupPending === true,
    failover_cleanup_items: Array.isArray(task.failoverCleanupItems)
      ? task.failoverCleanupItems.map(failoverCleanupItemDocument)
      : [],
    cleanup_pending: task.cleanupPending === true,
    expires_at: task.expiresAt,
    idempotency_key: task.idempotencyKey,
    creation_source: task.creationSource,
    created_at: task.createdAt,
    updated_at: task.updatedAt,
    started_at: task.startedAt,
    completed_at: task.completedAt
  })
}

function updateDocument(patch) {
  return compact({
    provider_instance_id: patch.providerInstanceId,
    provider: patch.provider,
    bucket: patch.bucket,
    region: patch.region,
    provider_failover_count: patch.providerFailoverCount,
    provider_failover_from: patch.providerFailoverFrom,
    provider_failover_error_code: patch.providerFailoverErrorCode,
    failover_cleanup_pending: typeof patch.failoverCleanupPending === 'boolean'
      ? patch.failoverCleanupPending
      : undefined,
    failover_cleanup_items: Array.isArray(patch.failoverCleanupItems)
      ? patch.failoverCleanupItems.map(failoverCleanupItemDocument)
      : undefined,
    multipart_upload_id: patch.multipartUploadId,
    confirmed_parts: Array.isArray(patch.confirmedParts) ? patch.confirmedParts.map(partDocument) : undefined,
    status: patch.status,
    error_code: patch.errorCode,
    error_message: patch.errorMessage,
    error_retryable: patch.errorRetryable,
    retry_count: patch.retryCount,
    cleanup_pending: typeof patch.cleanupPending === 'boolean' ? patch.cleanupPending : undefined,
    expires_at: patch.expiresAt,
    updated_at: patch.updatedAt,
    started_at: patch.startedAt,
    completed_at: patch.completedAt
  })
}

function ownerQuery(input) {
  if (!input || typeof input.idempotencyKey !== 'string' || input.idempotencyKey.length === 0) {
    throw repositoryInvalid()
  }
  const hasUser = typeof input.userId === 'string' && input.userId.length > 0
  const hasGrant = typeof input.grantId === 'string' && input.grantId.length > 0
  if (hasUser === hasGrant) throw repositoryInvalid()
  return hasUser
    ? { idempotency_key: input.idempotencyKey, user_id: input.userId }
    : { idempotency_key: input.idempotencyKey, grant_id: input.grantId }
}

function ownerKey(input) {
  const query = ownerQuery(input)
  return query.user_id
    ? `user:${query.user_id}\u0000${query.idempotency_key}`
    : `grant:${query.grant_id}\u0000${query.idempotency_key}`
}

function expectedStatuses(value) {
  const statuses = Array.isArray(value) ? value : [value]
  if (statuses.length === 0 || statuses.some((status) => typeof status !== 'string')) {
    throw repositoryInvalid()
  }
  return statuses
}

function updateCount(result) {
  if (!result) return undefined
  for (const field of ['updated', 'affectedDocs', 'modifiedCount']) {
    if (typeof result[field] === 'number') return result[field]
  }
  return undefined
}

const NON_TERMINAL_STATUSES = [
  'created', 'authorized', 'uploading', 'waiting_network', 'paused', 'failed', 'completing'
]

function pageInput(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function listQuery(input) {
  const query = {}
  if (typeof (input && input.taskId) === 'string' && input.taskId.length > 0) query.task_id = input.taskId
  if (typeof (input && input.fileId) === 'string' && input.fileId.length > 0) query.file_id = input.fileId
  if (typeof (input && input.userId) === 'string' && input.userId.length > 0) query.user_id = input.userId
  if (typeof (input && input.providerInstanceId) === 'string' && input.providerInstanceId.length > 0) {
    query.provider_instance_id = input.providerInstanceId
  }
  if (typeof (input && input.routeId) === 'string' && input.routeId.length > 0) query.route_id = input.routeId
  if (NON_TERMINAL_STATUSES.concat(['available', 'cancelled', 'expired']).includes(input && input.status)) {
    query.status = input.status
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

function createTaskRepository(db) {
  if (!db || typeof db.collection !== 'function') throw repositoryInvalid()
  const collection = db.collection(COLLECTION)

  async function get(taskId) {
    const result = await collection.where({ task_id: taskId }).limit(1).get()
    return fromDocument(firstDocument(result))
  }

  async function getById(id) {
    const result = await collection.doc(id).get()
    return fromDocument(firstDocument(result))
  }

  async function getByIdempotencyKey(input) {
    const result = await collection.where(ownerQuery(input)).limit(1).get()
    return fromDocument(firstDocument(result))
  }

  async function update(taskId, patch) {
    const document = updateDocument(patch || {})
    if (Object.keys(document).length === 0) return get(taskId)
    const result = await collection.where({ task_id: taskId }).update(document)
    if (updateCount(result) === 0) return null
    return get(taskId)
  }

  return {
    async create(task) {
      const existingByKey = await getByIdempotencyKey(task)
      if (existingByKey) return existingByKey
      const existingById = await get(task.taskId)
      if (existingById) return existingById
      const document = createDocument(task)
      try {
        const result = await collection.add(document)
        return fromDocument({ _id: result && result.id, ...document })
      } catch (_) {
        try {
          const concurrent = await getByIdempotencyKey(task) || await get(task.taskId)
          if (concurrent) return concurrent
        } catch (_) {
          // Return only the repository's safe error below.
        }
        throw repositoryInvalid()
      }
    },

    get,
    getById,
    getByIdempotencyKey,
    update,

    async list(input = {}) {
      const pagination = pageInput(input)
      const query = listQuery(input)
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
    },

    async listNonTerminalByProvider(providerInstanceId, limit = 100) {
      if (typeof providerInstanceId !== 'string' || providerInstanceId.length === 0) throw repositoryInvalid()
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 100
      const result = await collection.where({ provider_instance_id: providerInstanceId }).limit(bounded).get()
      return (result && Array.isArray(result.data) ? result.data : [])
        .map(fromDocument)
        .filter((task) => NON_TERMINAL_STATUSES.includes(task.status))
    },

    async listMaintenanceCandidates({ now, limit = 50 } = {}) {
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      const candidates = []
      const seen = new Set()
      const append = (tasks) => {
        for (const task of tasks) {
          if (!task || seen.has(task.taskId) || candidates.length >= bounded) continue
          seen.add(task.taskId)
          candidates.push(task)
        }
      }
      const failoverCleanupResult = await collection.where({ failover_cleanup_pending: true }).limit(bounded).get()
      append((failoverCleanupResult && Array.isArray(failoverCleanupResult.data)
        ? failoverCleanupResult.data
        : []).map(fromDocument))
      const cleanupResult = await collection.where({ cleanup_pending: true }).limit(bounded).get()
      append((cleanupResult && Array.isArray(cleanupResult.data) ? cleanupResult.data : []).map(fromDocument))
      const statuses = NON_TERMINAL_STATUSES.filter((status) => status !== 'completing')
      for (const status of statuses) {
        if (candidates.length >= bounded) break
        const result = await collection.where({ status }).limit(bounded - candidates.length).get()
        const tasks = (result && Array.isArray(result.data) ? result.data : [])
          .map(fromDocument)
          .filter((task) => Number.isFinite(task.expiresAt) && task.expiresAt <= now)
        append(tasks)
      }
      if (candidates.length < bounded) {
        const result = await collection.where({ status: 'completing' }).limit(bounded - candidates.length).get()
        append((result && Array.isArray(result.data) ? result.data : []).map(fromDocument))
      }
      return candidates.slice(0, bounded)
    },

    async updateStatus(taskId, expected, patch) {
      const current = await get(taskId)
      if (!current || !expectedStatuses(expected).includes(current.status)) return null
      const document = updateDocument(patch || {})
      if (typeof document.status !== 'string') throw repositoryInvalid()
      const result = await collection
        .where({ task_id: taskId, status: current.status })
        .update(document)
      if (updateCount(result) === 0) return null
      return get(taskId)
    }
  }
}

function createMemoryTaskRepository(initialTasks = []) {
  const records = new Map()
  const ids = new Map()
  const idempotencyKeys = new Map()

  function store(task) {
    const document = createDocument(task)
    const record = fromDocument({ _id: task.id || task.taskId, ...document })
    const key = ownerKey(record)
    records.set(record.taskId, record)
    ids.set(record.id, record.taskId)
    idempotencyKeys.set(key, record.taskId)
    return clone(record)
  }

  for (const task of initialTasks) store(task)

  async function get(taskId) {
    return clone(records.get(taskId) || null)
  }

  async function getById(id) {
    const taskId = ids.get(id)
    return taskId ? get(taskId) : null
  }

  async function getByIdempotencyKey(input) {
    const taskId = idempotencyKeys.get(ownerKey(input))
    return taskId ? get(taskId) : null
  }

  async function update(taskId, patch) {
    const current = records.get(taskId)
    if (!current) return null
    const safePatch = fromDocument({ _id: current.id, ...createDocument(current), ...updateDocument(patch || {}) })
    return store({ ...current, ...safePatch, id: current.id, taskId: current.taskId })
  }

  return {
    async create(task) {
      return await getByIdempotencyKey(task) || await get(task.taskId) || store(task)
    },
    get,
    getById,
    getByIdempotencyKey,
    update,
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = listQuery(input)
      const matches = [...records.values()].filter((task) =>
        Object.entries(query).every(([field, value]) => {
          const camel = {
            task_id: 'taskId',
            file_id: 'fileId',
            user_id: 'userId',
            provider_instance_id: 'providerInstanceId',
            route_id: 'routeId'
          }[field] || field
          return task[camel] === value
        }) && inTimeRange(task.createdAt, input)
      )
      const offset = (pagination.page - 1) * pagination.pageSize
      return {
        items: matches.slice(offset, offset + pagination.pageSize).map(clone),
        total: matches.length,
        ...pagination
      }
    },
    async listNonTerminalByProvider(providerInstanceId, limit = 100) {
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 100
      return [...records.values()]
        .filter((task) => task.providerInstanceId === providerInstanceId && NON_TERMINAL_STATUSES.includes(task.status))
        .slice(0, bounded)
        .map(clone)
    },
    async listMaintenanceCandidates({ now, limit = 50 } = {}) {
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      return [...records.values()]
        .filter((task) => task.failoverCleanupPending === true || task.cleanupPending === true ||
          task.status === 'completing' ||
          (NON_TERMINAL_STATUSES.includes(task.status) &&
            Number.isFinite(task.expiresAt) && task.expiresAt <= now))
        .slice(0, bounded)
        .map(clone)
    },
    async updateStatus(taskId, expected, patch) {
      const current = records.get(taskId)
      if (!current || !expectedStatuses(expected).includes(current.status)) return null
      if (!patch || typeof patch.status !== 'string') throw repositoryInvalid()
      return update(taskId, patch)
    }
  }
}

module.exports = {
  createTaskRepository,
  createMemoryTaskRepository
}
