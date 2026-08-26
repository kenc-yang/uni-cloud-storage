'use strict'

const crypto = require('node:crypto')
const { StorageError, ERROR_CODES } = require('../contracts/errors')
const { redactProvider } = require('./redaction')
const { buildObjectKey } = require('./object-key-service')

const NON_TERMINAL_TASKS = Object.freeze([
  'created', 'authorized', 'uploading', 'waiting_network', 'paused', 'failed', 'completing'
])
const TERMINAL_TASKS = Object.freeze(['available', 'cancelled', 'expired'])
const FILE_DELETE_PERMISSION = 'uni-cloud-storage.file.delete'
const MAX_FALLBACK_PROVIDERS = 3
const DASHBOARD_COUNT_FIELDS = Object.freeze([
  'providerTotal', 'providerHealthy', 'providerUnhealthy', 'tasksSucceeded24h',
  'tasksFailed24h', 'activeTasks', 'pendingCleanup'
])
const ROUTE_FIELDS = Object.freeze([
  'routeType', 'matchValue', 'priority', 'providerInstanceId', 'fallbackProviderInstanceIds', 'visibility',
  'allowedMimeTypes', 'allowedExtensions', 'maxFileSize', 'simpleUploadThreshold',
  'partSize', 'maxConcurrency', 'pathTemplate', 'privateUrlTTL', 'dailyFileLimit',
  'dailyByteLimit', 'maxActiveTasks'
])
const HEALTH_CAPABILITY_FIELDS = Object.freeze([
  'upload', 'head', 'multipart', 'publicAccess', 'delete'
])
const HEALTH_ERROR_CODES = new Set([
  ERROR_CODES.CONFIG_INVALID,
  ERROR_CODES.PERMISSION_DENIED,
  ERROR_CODES.NETWORK_ERROR,
  ERROR_CODES.STORAGE_UNAVAILABLE
])
const FORCE_DISABLE_BATCH_SIZE = 100
const FORCE_DISABLE_MAX_BATCHES = 100
const MIME_FILE_CATEGORIES = Object.freeze({
  'application/pdf': 'document',
  'text/plain': 'document',
  'text/csv': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.ms-excel': 'document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'document',
  'application/vnd.ms-powerpoint': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
  'application/zip': 'archive',
  'application/x-rar-compressed': 'archive',
  'application/vnd.rar': 'archive',
  'application/x-7z-compressed': 'archive',
  'application/gzip': 'archive',
  'application/x-tar': 'archive',
  'application/octet-stream': 'other'
})
const EXTENSION_FILE_CATEGORIES = Object.freeze({
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image', heic: 'image', heif: 'image',
  mp4: 'video', mov: 'video', m4v: 'video', avi: 'video', mkv: 'video', webm: 'video', flv: 'video', wmv: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', flac: 'audio', wma: 'audio',
  pdf: 'document', txt: 'document', csv: 'document', doc: 'document', docx: 'document', xls: 'document', xlsx: 'document', ppt: 'document', pptx: 'document',
  zip: 'archive', rar: 'archive', '7z': 'archive', gz: 'archive', tar: 'archive', bin: 'other'
})

function invalid() {
  return new StorageError('CONFIG_INVALID', 'Admin operation input is invalid')
}

function denied() {
  return new StorageError('PERMISSION_DENIED', 'Admin operation is not allowed')
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function actorId(context) {
  const user = context && context.user
  const value = user && (user.uid || user.userId || user._id)
  if (!text(value)) throw denied()
  return value
}

function pagination(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined))
}

function fields(value, allowed) {
  if (!value || typeof value !== 'object') return {}
  return compact(Object.fromEntries(allowed.map((field) => [field, value[field]])))
}

function pageDto(result, mapper, requested) {
  const normalized = result && typeof result === 'object' ? result : {}
  const items = Array.isArray(normalized.items) ? normalized.items : []
  return {
    items: items.map(mapper),
    total: Number.isSafeInteger(normalized.total) && normalized.total >= 0 ? normalized.total : items.length,
    page: Number.isSafeInteger(normalized.page) && normalized.page > 0 ? normalized.page : requested.page,
    pageSize: requested.pageSize
  }
}

function safeProvider(provider) {
  return fields(redactProvider(provider), [
    'providerId', 'name', 'provider', 'bucket', 'region', 'endpoint', 'publicDomain',
    'allowHttpTestDomain', 'bucketAccessMode', 'refererWhitelist', 'allowEmptyReferer',
    'credentialHint', 'credentialKeyVersion', 'configStatus', 'enabled',
    'healthStatus', 'healthErrorCode', 'healthCheckedAt', 'configRevision',
    'createdBy', 'updatedBy', 'createdAt', 'updatedAt'
  ])
}

function safeRoute(route) {
  return fields(route, [
    'routeId', ...ROUTE_FIELDS, 'configStatus', 'configRevision', 'enabled', 'createdAt', 'updatedAt'
  ])
}

function safeFile(file, includePhysicalLocation = false) {
  const allowed = [
    'fileId', 'userId', 'grantId', 'scene', 'originalFilename', 'mimeType', 'extension',
    'size', 'providerInstanceId', 'visibility', 'checksumAlgorithm', 'checksumValue',
    'etag', 'providerVersionId', 'status', 'rejectionCode', 'createdAt', 'updatedAt',
    'claimedAt', 'completedAt', 'deletedAt'
  ]
  if (includePhysicalLocation) allowed.push('bucket', 'objectKey')
  return fields(file, allowed)
}

function safeTask(task) {
  const output = fields(task, [
    'taskId', 'fileId', 'userId', 'grantId', 'routeId', 'routeRevision',
    'providerInstanceId', 'providerInstanceIds', 'provider', 'visibility', 'uploadMode', 'partSize', 'totalParts',
    'status', 'errorCode', 'errorRetryable', 'retryCount', 'expiresAt', 'creationSource',
    'cleanupPending', 'failoverCleanupPending', 'providerFailoverCount', 'providerFailoverFrom', 'providerFailoverErrorCode',
    'createdAt', 'updatedAt', 'startedAt', 'completedAt'
  ])
  const confirmedParts = Array.isArray(task && task.confirmedParts) ? task.confirmedParts : []
  output.confirmedPartCount = confirmedParts.length
  if (task && task.uploadMode === 'multipart' && confirmedParts.every((part) =>
    part && Number.isSafeInteger(part.size) && part.size >= 0)) {
    const uploadedBytes = confirmedParts.reduce((total, part) => total + part.size, 0)
    if (Number.isSafeInteger(uploadedBytes)) output.uploadedBytes = uploadedBytes
  }
  return output
}

function stringArray(value) {
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string')
  return typeof value === 'string' && value.length > 0 ? [value] : []
}

function providerCandidates(route) {
  const ids = [route && route.providerInstanceId, ...(Array.isArray(route && route.fallbackProviderInstanceIds)
    ? route.fallbackProviderInstanceIds
    : [])]
  return [...new Set(ids.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()))]
}

function canReadPhysicalLocation(context) {
  const user = context && context.user
  if (!user || typeof user !== 'object') return false
  const roles = [...stringArray(user.role), ...stringArray(user.roles)]
  const permissions = [...stringArray(user.permission), ...stringArray(user.permissions)]
  return roles.includes('admin') || permissions.includes(FILE_DELETE_PERMISSION)
}

function safeCleanup(entry) {
  return fields(entry, [
    'id', 'cleanupType', 'action', 'targetType', 'targetId', 'providerInstanceId',
    'result', 'errorCode', 'errorMessage', 'durationMs', 'requestId', 'createdAt'
  ])
}

function safeAudit(entry) {
  return fields(entry, [
    'id', 'actorId', 'permission', 'action', 'targetType', 'targetId', 'beforeRevision',
    'afterRevision', 'beforeCredentialHint', 'afterCredentialHint', 'result',
    'errorCode', 'requestId', 'createdAt'
  ])
}

function safeHealth(result) {
  if (!result || typeof result !== 'object') return { ok: false }
  const output = { ok: result.ok === true }
  if (!output.ok) {
    const errorCode = text(result.errorCode)
    output.errorCode = HEALTH_ERROR_CODES.has(errorCode)
      ? errorCode
      : ERROR_CODES.STORAGE_UNAVAILABLE
  }
  if (result.capabilities && typeof result.capabilities === 'object') {
    output.capabilities = Object.fromEntries(
      HEALTH_CAPABILITY_FIELDS
        .filter((key) => typeof result.capabilities[key] === 'boolean')
        .map((key) => [key, result.capabilities[key]])
    )
  }
  return output
}

function failedHealth(error) {
  const errorCode = text(error && error.code)
  return {
    ok: false,
    errorCode: HEALTH_ERROR_CODES.has(errorCode)
      ? errorCode
      : ERROR_CODES.STORAGE_UNAVAILABLE,
    capabilities: Object.fromEntries(HEALTH_CAPABILITY_FIELDS.map((key) => [key, false]))
  }
}

function positiveInteger(value, allowZero = false) {
  return Number.isSafeInteger(value) && (allowZero ? value >= 0 : value > 0)
}

function mimePatternsOverlap(left, right) {
  const a = text(left).toLowerCase()
  const b = text(right).toLowerCase()
  if (a === '*/*' || b === '*/*') return true
  const [aType, aSubtype] = a.split('/')
  const [bType, bSubtype] = b.split('/')
  if (!aType || !aSubtype || !bType || !bSubtype || aType !== bType) return false
  return aSubtype === '*' || bSubtype === '*' || aSubtype === bSubtype
}

function mimeFileCategory(value) {
  const mime = text(value).toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return MIME_FILE_CATEGORIES[mime] || ''
}

function hasKnownFileRangeConflict(mimeTypes, extensions) {
  if (mimeTypes.includes('*/*') || extensions.includes('*')) return false
  const knownMimeCategories = new Set(mimeTypes.map(mimeFileCategory).filter(Boolean))
  if (mimeTypes.some((mime) => !mimeFileCategory(mime))) return false
  return extensions.some((extension) => {
    const category = EXTENSION_FILE_CATEGORIES[extension]
    return category && !knownMimeCategories.has(category)
  })
}

function generatedRouteId() {
  return `route-${crypto.randomBytes(15).toString('base64url')}`
}

function routeValue(input) {
  const route = fields(input, ROUTE_FIELDS)
  route.fallbackProviderInstanceIds = providerCandidates(route).slice(1)
  if (!['scene', 'mime', 'extension', 'global'].includes(route.routeType) ||
      !['public', 'private'].includes(route.visibility) ||
      !text(route.providerInstanceId) ||
      !positiveInteger(route.priority, true) ||
      !positiveInteger(route.maxFileSize) ||
      !positiveInteger(route.simpleUploadThreshold) ||
      !positiveInteger(route.partSize) ||
      route.simpleUploadThreshold < route.partSize ||
      !positiveInteger(route.maxConcurrency) || route.maxConcurrency > 6 ||
      !positiveInteger(route.privateUrlTTL) || route.privateUrlTTL > 3600 ||
      !positiveInteger(route.dailyFileLimit, true) ||
      !positiveInteger(route.dailyByteLimit, true) ||
      !positiveInteger(route.maxActiveTasks, true) ||
      !text(route.pathTemplate) || !route.pathTemplate.includes('{fileId}') ||
      !Array.isArray(route.allowedMimeTypes) || route.allowedMimeTypes.length === 0 ||
      !Array.isArray(route.allowedExtensions) || route.allowedExtensions.length === 0) {
    throw invalid()
  }
  if (route.routeType === 'global' ? route.matchValue !== '*' : !text(route.matchValue)) throw invalid()
  if (route.fallbackProviderInstanceIds.length > MAX_FALLBACK_PROVIDERS) throw invalid()
  if (route.fallbackProviderInstanceIds.includes(route.providerInstanceId)) throw invalid()
  if (route.routeType === 'mime' && !/^[a-z0-9.+-]+\/(?:[a-z0-9.+*-]+)$/i.test(route.matchValue)) throw invalid()
  if (route.routeType === 'extension' && !/^[a-z0-9]+$/.test(route.matchValue)) throw invalid()
  if (route.allowedMimeTypes.some((item) => typeof item !== 'string' ||
      !/^[a-z0-9.+*-]+\/[a-z0-9.+*-]+$/i.test(item))) throw invalid()
  if (route.allowedExtensions.some((item) => typeof item !== 'string' || !/^(?:\*|[a-z0-9]+)$/.test(item))) {
    throw invalid()
  }
  const allowsEveryMime = route.allowedMimeTypes.includes('*/*')
  const allowsEveryExtension = route.allowedExtensions.includes('*')
  if (allowsEveryMime !== allowsEveryExtension ||
      (allowsEveryMime && (route.allowedMimeTypes.length !== 1 || route.allowedExtensions.length !== 1)) ||
      (allowsEveryMime && !['scene', 'global'].includes(route.routeType))) throw invalid()
  if (hasKnownFileRangeConflict(route.allowedMimeTypes, route.allowedExtensions)) throw invalid()
  if (route.routeType === 'mime' &&
      !route.allowedMimeTypes.some((item) => mimePatternsOverlap(route.matchValue, item))) throw invalid()
  if (route.routeType === 'extension' &&
      !route.allowedExtensions.includes(route.matchValue)) throw invalid()
  buildObjectKey({
    template: route.pathTemplate,
    scene: 'scene',
    subjectId: 'subject',
    fileId: 'file',
    extension: 'bin',
    now: 0
  })
  return {
    ...route,
    allowedMimeTypes: [...route.allowedMimeTypes],
    allowedExtensions: [...route.allowedExtensions]
  }
}

class AdminService {
  constructor(options = {}) {
    const {
      providerRepo, routeRepo, fileRepo, taskRepo, auditRepo, queryRepo,
      configService, configMetaRepo, providerRegistry, sceneCatalog, quota, clock = Date.now
    } = options
    if (!providerRepo || typeof providerRepo.getPublished !== 'function' ||
        typeof providerRepo.list !== 'function' || typeof providerRepo.setPublishedEnabled !== 'function' ||
        !routeRepo || typeof routeRepo.list !== 'function' || typeof routeRepo.saveDraft !== 'function' ||
        typeof routeRepo.publishDraftAtomically !== 'function' || typeof routeRepo.getProvider !== 'function' ||
        !fileRepo || typeof fileRepo.get !== 'function' || typeof fileRepo.list !== 'function' ||
        typeof fileRepo.updateStatus !== 'function' ||
        !taskRepo || typeof taskRepo.get !== 'function' || typeof taskRepo.list !== 'function' ||
        typeof taskRepo.listNonTerminalByProvider !== 'function' || typeof taskRepo.updateStatus !== 'function' ||
        !auditRepo || typeof auditRepo.append !== 'function' || typeof auditRepo.list !== 'function' ||
        !queryRepo || typeof queryRepo.getDashboard !== 'function' ||
        typeof queryRepo.listCleanupLogs !== 'function' ||
        !configService || typeof configService.saveDraft !== 'function' ||
        typeof configService.publish !== 'function' ||
        !providerRegistry || typeof providerRegistry.get !== 'function' ||
        typeof clock !== 'function') {
      throw invalid()
    }
    this.providerRepo = providerRepo
    this.routeRepo = routeRepo
    this.fileRepo = fileRepo
    this.taskRepo = taskRepo
    this.auditRepo = auditRepo
    this.queryRepo = queryRepo
    this.configService = configService
    this.configMetaRepo = configMetaRepo
    this.providerRegistry = providerRegistry
    this.sceneCatalog = sceneCatalog
    this.quota = quota
    this.clock = clock
  }

  async getDashboard() {
    const dashboard = await this.queryRepo.getDashboard({ now: this.clock() })
    const output = {}
    for (const category of ['providers', 'routes', 'files', 'tasks']) {
      const counts = dashboard && dashboard[category]
      output[category] = {}
      if (counts && typeof counts === 'object') {
        for (const [status, count] of Object.entries(counts)) {
          if (/^[a-z][a-z0-9_]{0,63}$/.test(status) && Number.isSafeInteger(count) && count >= 0) {
            output[category][status] = count
          }
        }
      }
    }
    for (const field of DASHBOARD_COUNT_FIELDS) {
      const value = dashboard && dashboard[field]
      output[field] = Number.isSafeInteger(value) && value >= 0 ? value : 0
    }
    output.recentErrorCodes = {}
    const recentErrorCodes = dashboard && dashboard.recentErrorCodes
    if (recentErrorCodes && typeof recentErrorCodes === 'object' && !Array.isArray(recentErrorCodes)) {
      for (const [code, count] of Object.entries(recentErrorCodes)) {
        if (/^[A-Z][A-Z0-9_]{0,63}$/.test(code) && Number.isSafeInteger(count) && count > 0) {
          output.recentErrorCodes[code] = count
        }
      }
    }
    return output
  }

  async listProviderInstances(context, input = {}) {
    const requested = pagination(input)
    const result = await this.providerRepo.list({
      ...requested,
      configStatus: input.configStatus || input.status,
      enabled: input.enabled,
      healthStatus: input.healthStatus,
      provider: input.provider
    })
    return pageDto(result, safeProvider, requested)
  }

  async saveProviderDraft(context, input = {}) {
    const providerId = text(input.providerId || input.providerInstanceId)
    if (!providerId) throw invalid()
    const before = await this.providerRepo.getPublished(providerId)
    const saved = await this.configService.saveDraft(providerId, input, context && context.user)
    await this._audit(context, {
      action: 'provider_save_draft', targetType: 'provider', targetId: providerId,
      beforeRevision: before && before.configRevision, afterRevision: saved.configRevision,
      beforeCredentialHint: before && before.credentialHint,
      afterCredentialHint: saved.credentialHint, result: 'succeeded'
    })
    return safeProvider(saved)
  }

  async testProviderConfiguration(context, input = {}) {
    actorId(context)
    const provider = text(input.provider)
    if (!provider || !input.credentials || typeof input.credentials !== 'object' || Array.isArray(input.credentials)) {
      throw invalid()
    }
    const adapter = this.providerRegistry.get(provider)
    if (!adapter || typeof adapter.testConnection !== 'function') throw invalid()
    const config = fields(input, [
      'name', 'provider', 'bucket', 'region', 'endpoint', 'publicDomain',
      'allowHttpTestDomain', 'bucketAccessMode', 'refererWhitelist', 'allowEmptyReferer',
      'credentials'
    ])
    try {
      if (typeof adapter.validateConfig === 'function') adapter.validateConfig(config)
      return safeHealth(await adapter.testConnection({ config }))
    } catch (error) {
      return failedHealth(error)
    }
  }

  async publishProvider(context, input = {}) {
    const providerId = text(input.providerId || input.providerInstanceId)
    if (!providerId) throw invalid()
    const before = await this.providerRepo.getPublished(providerId)
    const published = await this.configService.publish(providerId, context && context.user)
    await this._audit(context, {
      action: 'provider_publish', targetType: 'provider', targetId: providerId,
      beforeRevision: before && before.configRevision, afterRevision: published.configRevision,
      beforeCredentialHint: before && before.credentialHint,
      afterCredentialHint: published.credentialHint, result: 'succeeded'
    })
    return safeProvider(published)
  }

  async setProviderEnabled(context, input = {}) {
    const providerId = text(input.providerId || input.providerInstanceId)
    if (!providerId || typeof input.enabled !== 'boolean') throw invalid()
    const current = await this.providerRepo.getPublished(providerId)
    if (!current || current.configStatus !== 'published') throw invalid()
    if (input.enabled && current.healthStatus !== 'healthy') throw invalid()
    const updated = await this.providerRepo.setPublishedEnabled(providerId, input.enabled, {
      actorId: actorId(context), now: this.clock()
    })
    if (!updated) throw invalid()
    await this._audit(context, {
      action: input.enabled ? 'provider_enable' : 'provider_disable',
      targetType: 'provider', targetId: providerId,
      beforeRevision: current.configRevision, afterRevision: updated.configRevision,
      result: 'succeeded'
    })
    return safeProvider(updated)
  }

  async forceDisableProvider(context, input = {}) {
    const providerId = text(input.providerId || input.providerInstanceId)
    if (!providerId) throw invalid()
    const current = await this.providerRepo.getPublished(providerId)
    if (!current || current.configStatus !== 'published') throw invalid()
    const now = this.clock()
    const updated = await this.providerRepo.setPublishedEnabled(providerId, false, {
      actorId: actorId(context), now
    })
    if (!updated) throw invalid()
    let cancelledTasks = 0
    let failedTasks = 0
    let batches = 0
    let limitReached = false
    while (batches < FORCE_DISABLE_MAX_BATCHES) {
      const tasks = await this.taskRepo.listNonTerminalByProvider(providerId, FORCE_DISABLE_BATCH_SIZE)
      if (tasks.length === 0) break
      batches += 1
      for (const task of tasks) {
        try {
          const cancelled = await this._cancelTask(context, task)
          if (cancelled && cancelled.status === 'cancelled') cancelledTasks += 1
        } catch (_) {
          failedTasks += 1
          const currentTask = await this.taskRepo.get(task.taskId)
          if (currentTask && currentTask.status === 'cancelled') cancelledTasks += 1
        }
      }
      if (tasks.length < FORCE_DISABLE_BATCH_SIZE) break
    }
    if (batches === FORCE_DISABLE_MAX_BATCHES) {
      limitReached = (await this.taskRepo.listNonTerminalByProvider(providerId, 1)).length > 0
    }
    await this._audit(context, {
      action: 'provider_force_disable', targetType: 'provider', targetId: providerId,
      beforeRevision: current.configRevision, afterRevision: updated.configRevision,
      result: failedTasks > 0 || limitReached ? 'failed' : 'succeeded',
      errorCode: failedTasks > 0 || limitReached ? 'STORAGE_UNAVAILABLE' : undefined
    })
    return { ...safeProvider(updated), cancelledTasks, failedTasks, batches, limitReached }
  }

  async listRoutes(context, input = {}) {
    const requested = pagination(input)
    const result = await this.routeRepo.list({
      ...requested,
      routeType: input.routeType,
      visibility: input.visibility,
      enabled: input.enabled,
      providerInstanceId: input.providerInstanceId
    })
    return pageDto(result, safeRoute, requested)
  }

  async listSceneCatalog() {
    if (!this.sceneCatalog || typeof this.sceneCatalog.describe !== 'function') {
      return { strict: false, items: [] }
    }
    return this.sceneCatalog.describe()
  }

  async saveRoute(context, input = {}) {
    let routeId = text(input.routeId)
    if (!routeId) {
      for (let attempt = 0; attempt < 5 && !routeId; attempt += 1) {
        const candidate = generatedRouteId()
        const collision = typeof this.routeRepo.get === 'function' ? await this.routeRepo.get(candidate) : null
        if (!collision) routeId = candidate
      }
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(routeId)) throw invalid()
    const route = routeValue(input)
    if (route.routeType === 'scene' && this.sceneCatalog &&
        typeof this.sceneCatalog.requireRouteScene === 'function') {
      this.sceneCatalog.requireRouteScene(route.matchValue)
    }
    const existing = typeof this.routeRepo.get === 'function' ? await this.routeRepo.get(routeId) : null
    const now = this.clock()
    const saved = await this.routeRepo.saveDraft(routeId, {
      ...route,
      configRevision: existing ? existing.configRevision : 0,
      enabled: false,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    })
    await this._audit(context, {
      action: 'route_save_draft', targetType: 'route', targetId: routeId,
      beforeRevision: existing && existing.configRevision,
      afterRevision: saved.configRevision, result: 'succeeded'
    })
    return safeRoute(saved)
  }

  async publishRoute(context, input = {}) {
    const routeId = text(input.routeId)
    if (!routeId) throw invalid()
    const draft = typeof this.routeRepo.getDraft === 'function'
      ? await this.routeRepo.getDraft(routeId)
      : (typeof this.routeRepo.get === 'function' ? await this.routeRepo.get(routeId) : null)
    if (!draft) throw invalid()
    routeValue(draft)
    if (draft.routeType === 'scene' && this.sceneCatalog &&
        typeof this.sceneCatalog.requireRouteScene === 'function') {
      this.sceneCatalog.requireRouteScene(draft.matchValue)
    }
    const candidates = providerCandidates(draft)
    const providers = await Promise.all(candidates.map((providerId) => this.routeRepo.getProvider(providerId)))
    if (providers.length === 0 || providers.some((provider) => !provider || provider.configStatus !== 'published' ||
        provider.enabled !== true || provider.healthStatus !== 'healthy')) throw invalid()
    for (const provider of providers) {
      if (draft.visibility === 'public' && !text(provider.publicDomain)) throw invalid()
      if (draft.visibility === 'public' && !['public', 'public-read'].includes(provider.bucketAccessMode)) throw invalid()
      if (draft.visibility === 'private' && ['public', 'public-read'].includes(provider.bucketAccessMode)) throw invalid()
    }
    const provider = providers[0]
    if (!Number.isSafeInteger(input.confirmRevision) || input.confirmRevision !== provider.configRevision) {
      throw invalid()
    }
    if (providers.length > 1) {
      if (!input.confirmRevisions || typeof input.confirmRevisions !== 'object' ||
          Array.isArray(input.confirmRevisions)) throw invalid()
      for (const candidate of providers) {
        const expected = input.confirmRevisions[candidate.providerId]
        if (!Number.isSafeInteger(expected) || expected !== candidate.configRevision) throw invalid()
      }
    }
    const published = await this.routeRepo.publishDraftAtomically(routeId, {
      actorId: actorId(context), now: this.clock(), configMetaRepo: this.configMetaRepo
    })
    await this._audit(context, {
      action: 'route_publish', targetType: 'route', targetId: routeId,
      beforeRevision: draft.configRevision, afterRevision: published.configRevision,
      result: 'succeeded'
    })
    return safeRoute(published)
  }

  async listFiles(context, input = {}) {
    const requested = pagination(input)
    const includePhysicalLocation = input.includePhysicalLocation === true && canReadPhysicalLocation(context)
    const result = await this.fileRepo.list({
      ...requested,
      fileId: input.fileId,
      userId: input.userId,
      providerInstanceId: input.providerInstanceId,
      scene: input.scene,
      visibility: input.visibility,
      status: input.status,
      from: input.from,
      to: input.to
    })
    return pageDto(result, (file) => safeFile(file, includePhysicalLocation), requested)
  }

  async deleteFileAsAdmin(context, input = {}) {
    const fileId = text(input.fileId)
    if (!fileId) throw invalid()
    let file = await this.fileRepo.get(fileId)
    if (!file) throw invalid()
    if (file.status === 'deleted') return safeFile(file)
    if (file.status !== 'deleting') {
      file = await this.fileRepo.updateStatus(fileId, file.status, {
        status: 'deleting', updatedAt: this.clock()
      })
      if (!file) throw invalid()
    }
    try {
      const adapter = await this._adapter(file.providerInstanceId)
      if (typeof adapter.deleteObject !== 'function') throw invalid()
      await adapter.deleteObject(await this._objectContext(file))
      const deleted = await this.fileRepo.updateStatus(fileId, 'deleting', {
        status: 'deleted', deletedAt: this.clock(), updatedAt: this.clock()
      })
      const result = deleted || await this.fileRepo.get(fileId)
      await this._audit(context, {
        action: 'file_delete', targetType: 'file', targetId: fileId, result: 'succeeded'
      })
      return safeFile(result)
    } catch (error) {
      await this._audit(context, {
        action: 'file_delete', targetType: 'file', targetId: fileId,
        result: 'failed', errorCode: text(error && error.code) || 'STORAGE_UNAVAILABLE'
      })
      if (error instanceof StorageError) throw error
      throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
    }
  }

  async listTasks(context, input = {}) {
    const requested = pagination(input)
    const result = await this.taskRepo.list({
      ...requested,
      taskId: input.taskId,
      fileId: input.fileId,
      userId: input.userId,
      providerInstanceId: input.providerInstanceId,
      routeId: input.routeId,
      status: input.status,
      from: input.from,
      to: input.to
    })
    return pageDto(result, safeTask, requested)
  }

  async cancelTaskAsAdmin(context, input = {}) {
    const taskId = text(input.taskId)
    if (!taskId) throw invalid()
    const task = await this.taskRepo.get(taskId)
    if (!task) throw invalid()
    return safeTask(await this._cancelTask(context, task))
  }

  async listCleanupLogs(context, input = {}) {
    const requested = pagination(input)
    const result = await this.queryRepo.listCleanupLogs({
      ...requested,
      cleanupType: input.cleanupType,
      targetType: input.targetType,
      result: input.result || input.status,
      providerInstanceId: input.providerInstanceId,
      targetId: input.targetId,
      from: input.from,
      to: input.to
    })
    return pageDto(result, safeCleanup, requested)
  }

  async listAuditLogs(context, input = {}) {
    const requested = pagination(input)
    const result = await this.auditRepo.list({
      ...requested,
      actorId: input.actorId || input.userId,
      permission: input.permission,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      result: input.result || input.status,
      from: input.from,
      to: input.to
    })
    return pageDto(result, safeAudit, requested)
  }

  async _cancelTask(context, task) {
    if (task.status === 'cancelled') {
      return task.cleanupPending === true ? this._cleanupCancelledTask(context, task) : task
    }
    if (TERMINAL_TASKS.includes(task.status)) return task
    if (!NON_TERMINAL_TASKS.includes(task.status)) throw invalid()
    const cancelled = await this.taskRepo.updateStatus(task.taskId, task.status, {
      status: 'cancelled', cleanupPending: true, updatedAt: this.clock(), completedAt: this.clock()
    })
    if (!cancelled) {
      const current = await this.taskRepo.get(task.taskId)
      if (current && current.status === 'cancelled' && current.cleanupPending === true) {
        return this._cleanupCancelledTask(context, current)
      }
      if (current && TERMINAL_TASKS.includes(current.status)) return current
      throw invalid()
    }
    return this._cleanupCancelledTask(context, cancelled)
  }

  async _cleanupCancelledTask(context, task) {
    let operationError
    try {
      if (task.multipartUploadId) {
        const adapter = await this._adapter(task.providerInstanceId)
        if (typeof adapter.abortMultipart === 'function') {
          await adapter.abortMultipart({
            ...await this._objectContext(task),
            taskId: task.taskId,
            fileId: task.fileId,
            uploadId: task.multipartUploadId,
            multipartUploadId: task.multipartUploadId
          })
        }
      }
    } catch (error) {
      operationError = error
    }
    try {
      await this._release(task)
    } catch (error) {
      if (!operationError) operationError = error
    }
    if (!operationError) {
      const cleared = await this.taskRepo.updateStatus(task.taskId, 'cancelled', {
        status: 'cancelled', cleanupPending: false, updatedAt: this.clock()
      })
      if (!cleared) {
        const current = await this.taskRepo.get(task.taskId)
        if (!current || current.status !== 'cancelled' || current.cleanupPending === true) throw invalid()
      }
      await this._audit(context, {
        action: 'task_cancel', targetType: 'task', targetId: task.taskId, result: 'succeeded'
      })
      return cleared || await this.taskRepo.get(task.taskId)
    }
    await this._audit(context, {
      action: 'task_cancel', targetType: 'task', targetId: task.taskId,
      result: 'failed', errorCode: text(operationError && operationError.code) || 'STORAGE_UNAVAILABLE'
    })
    if (operationError instanceof StorageError) throw operationError
    throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
  }

  async _release(task) {
    if (!this.quota || typeof this.quota.release !== 'function' ||
        !text(task.userId) || task.creationSource === 'admin') return
    const file = task.fileId ? await this.fileRepo.get(task.fileId) : null
    await this.quota.release({
      userId: task.userId,
      scene: file && text(file.scene) ? file.scene : 'unknown',
      taskId: task.taskId,
      bytes: file && positiveInteger(file.size, true) ? file.size : 0
    })
  }

  async _provider(providerInstanceId) {
    const provider = await this.providerRepo.getPublished(providerInstanceId)
    if (!provider || provider.configStatus !== 'published') throw invalid()
    return provider
  }

  async _adapter(providerInstanceId) {
    const provider = await this._provider(providerInstanceId)
    const adapter = this.providerRegistry.get(provider.provider)
    if (!adapter) throw invalid()
    return adapter
  }

  async _objectContext(resource) {
    const provider = await this._provider(resource.providerInstanceId)
    let config = provider
    if (typeof this.configService.decryptPublished === 'function') {
      config = { ...provider, credentials: await this.configService.decryptPublished(resource.providerInstanceId) }
    }
    return {
      providerInstanceId: resource.providerInstanceId,
      bucket: resource.bucket || provider.bucket,
      objectKey: resource.objectKey,
      visibility: resource.visibility,
      config
    }
  }

  async _audit(context, entry) {
    return this.auditRepo.append(compact({
      actorId: actorId(context),
      permission: context && context.permission,
      ...entry,
      requestId: context && context.requestId,
      createdAt: this.clock()
    }))
  }
}

module.exports = {
  AdminService
}
