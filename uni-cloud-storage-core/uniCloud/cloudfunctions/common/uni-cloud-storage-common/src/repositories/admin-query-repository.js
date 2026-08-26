'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTIONS = Object.freeze({
  providers: 'uc-storage-provider-instances',
  routes: 'uc-storage-upload-routes',
  files: 'uc-storage-files',
  tasks: 'uc-storage-upload-tasks',
  cleanup: 'uc-storage-cleanup-logs'
})

const DASHBOARD_STATUSES = Object.freeze({
  providers: Object.freeze({ field: 'config_status', values: ['draft', 'published'] }),
  routes: Object.freeze({ field: 'enabled', values: [true, false], labels: ['enabled', 'disabled'] }),
  files: Object.freeze({ field: 'status', values: ['pending', 'processing', 'available', 'deleting', 'deleted', 'missing', 'rejected'] }),
  tasks: Object.freeze({ field: 'status', values: ['created', 'authorized', 'uploading', 'waiting_network', 'paused', 'failed', 'completing', 'available', 'cancelled', 'expired'] })
})
const ACTIVE_TASK_STATUSES = Object.freeze([
  'created', 'authorized', 'uploading', 'waiting_network', 'paused', 'failed', 'completing'
])
const DAY_MS = 24 * 60 * 60 * 1000

function repositoryInvalid() {
  return new StorageError('CONFIG_INVALID', 'Admin query operation failed')
}

function pageInput(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function cleanupFromDocument(document) {
  return {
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
  }
}

function cleanupQuery(input) {
  const query = {}
  if (['expired_task', 'expired_grant', 'unclaimed_grant', 'multipart_abort', 'file_completion', 'file_deletion', 'cancelled_task_cleanup', 'failover_provider_cleanup'].includes(input && input.cleanupType)) {
    query.cleanup_type = input.cleanupType
  }
  if (['upload_task', 'upload_grant', 'file', 'multipart_upload'].includes(input && input.targetType)) {
    query.target_type = input.targetType
  }
  if (['succeeded', 'failed', 'skipped'].includes(input && input.result)) query.result = input.result
  if (typeof (input && input.providerInstanceId) === 'string' && input.providerInstanceId.length > 0) {
    query.provider_instance_id = input.providerInstanceId
  }
  if (typeof (input && input.targetId) === 'string' && input.targetId.length > 0) {
    query.target_id = input.targetId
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

function safeErrorCode(value) {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : ''
}

function createAdminQueryRepository(db) {
  if (!db || typeof db.collection !== 'function') throw repositoryInvalid()

  async function count(collectionName, query) {
    const source = db.collection(collectionName).where(query)
    if (typeof source.count !== 'function') return 0
    const result = await source.count()
    return result && typeof result.total === 'number' ? result.total : 0
  }

  async function recentErrorCodes(since) {
    const definitions = [
      { collection: COLLECTIONS.tasks, query: { status: 'failed', updated_at: timeCondition(db, { from: since }) }, order: 'updated_at' },
      { collection: COLLECTIONS.cleanup, query: { result: 'failed', created_at: timeCondition(db, { from: since }) }, order: 'created_at' }
    ]
    const counts = new Map()
    for (const definition of definitions) {
      let request = db.collection(definition.collection).where(definition.query)
      if (typeof request.orderBy === 'function') request = request.orderBy(definition.order, 'desc')
      if (typeof request.limit === 'function') request = request.limit(100)
      const result = await request.get()
      for (const document of result && Array.isArray(result.data) ? result.data : []) {
        const code = safeErrorCode(document.error_code)
        if (code) counts.set(code, (counts.get(code) || 0) + 1)
      }
    }
    return Object.fromEntries([...counts.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, 10))
  }

  return {
    async getDashboard(input = {}) {
      const dashboard = {}
      for (const [name, definition] of Object.entries(DASHBOARD_STATUSES)) {
        const result = {}
        for (let index = 0; index < definition.values.length; index += 1) {
          const value = definition.values[index]
          const label = definition.labels ? definition.labels[index] : String(value)
          result[label] = await count(COLLECTIONS[name], { [definition.field]: value })
        }
        dashboard[name] = result
      }
      const now = Number.isFinite(input.now) && input.now >= 0 ? input.now : Date.now()
      const since = Math.max(0, now - DAY_MS)
      dashboard.providerTotal = dashboard.providers.draft + dashboard.providers.published
      dashboard.providerHealthy = await count(COLLECTIONS.providers, { health_status: 'healthy' })
      dashboard.providerUnhealthy = await count(COLLECTIONS.providers, { health_status: 'unhealthy' })
      dashboard.tasksSucceeded24h = await count(COLLECTIONS.tasks, {
        status: 'available',
        completed_at: timeCondition(db, { from: since, to: now })
      })
      dashboard.tasksFailed24h = await count(COLLECTIONS.tasks, {
        status: 'failed',
        updated_at: timeCondition(db, { from: since, to: now })
      })
      dashboard.activeTasks = ACTIVE_TASK_STATUSES.reduce((total, status) => total + dashboard.tasks[status], 0)
      const cancelledTaskCleanup = await count(COLLECTIONS.tasks, { cleanup_pending: true })
      const failoverProviderCleanup = await count(COLLECTIONS.tasks, { failover_cleanup_pending: true })
      dashboard.pendingCleanup = dashboard.files.deleting + cancelledTaskCleanup + failoverProviderCleanup
      dashboard.recentErrorCodes = await recentErrorCodes(since)
      return dashboard
    },

    async listCleanupLogs(input = {}) {
      const pagination = pageInput(input)
      const query = cleanupQuery(input)
      const createdAt = timeCondition(db, input)
      if (createdAt !== undefined) query.created_at = createdAt
      const collection = db.collection(COLLECTIONS.cleanup)
      const source = Object.keys(query).length > 0 ? collection.where(query) : collection
      const countResult = typeof source.count === 'function' ? await source.count() : null
      let request = source
      if (typeof request.orderBy === 'function') request = request.orderBy('created_at', 'desc')
      if (typeof request.skip === 'function') request = request.skip((pagination.page - 1) * pagination.pageSize)
      if (typeof request.limit === 'function') request = request.limit(pagination.pageSize)
      const result = await request.get()
      const documents = result && Array.isArray(result.data) ? result.data : []
      return {
        items: documents.map(cleanupFromDocument),
        total: countResult && typeof countResult.total === 'number' ? countResult.total : documents.length,
        ...pagination
      }
    }
  }
}

module.exports = {
  createAdminQueryRepository
}
