'use strict'

const { StorageError } = require('../contracts/errors')

const ROUTE_COLLECTION = 'uc-storage-upload-routes'
const PROVIDER_COLLECTION = 'uc-storage-provider-instances'

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Storage configuration is invalid')
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function firstDocument(result) {
  if (!result || !result.data) return null
  return Array.isArray(result.data) ? result.data[0] : result.data
}

function routeFromDocument(document) {
  if (!document) return null
  const documentId = String(document._id || '')
  return {
    routeId: document._id,
    routeType: document.route_type,
    matchValue: document.match_value,
    priority: document.priority,
    providerInstanceId: document.provider_instance_id,
    fallbackProviderInstanceIds: Array.isArray(document.fallback_provider_instance_ids)
      ? document.fallback_provider_instance_ids
      : [],
    visibility: document.visibility,
    allowedMimeTypes: document.allowed_mime_types,
    allowedExtensions: document.allowed_extensions,
    maxFileSize: document.max_file_size,
    simpleUploadThreshold: document.simple_upload_threshold,
    partSize: document.part_size,
    maxConcurrency: document.max_concurrency,
    pathTemplate: document.path_template,
    privateUrlTTL: document.private_url_ttl,
    dailyFileLimit: document.daily_file_limit,
    dailyByteLimit: document.daily_byte_limit,
    maxActiveTasks: document.max_active_tasks,
    configStatus: document.config_status || (documentId.endsWith(':draft') ? 'draft' : 'published'),
    configRevision: document.config_revision,
    enabled: document.enabled,
    createdAt: document.created_at,
    updatedAt: document.updated_at
  }
}

function routeDocument(route) {
  return Object.fromEntries(Object.entries({
    route_type: route.routeType,
    match_value: route.matchValue,
    priority: route.priority,
    provider_instance_id: route.providerInstanceId,
    fallback_provider_instance_ids: Array.isArray(route.fallbackProviderInstanceIds)
      ? route.fallbackProviderInstanceIds
      : undefined,
    visibility: route.visibility,
    allowed_mime_types: route.allowedMimeTypes,
    allowed_extensions: route.allowedExtensions,
    max_file_size: route.maxFileSize,
    simple_upload_threshold: route.simpleUploadThreshold,
    part_size: route.partSize,
    max_concurrency: route.maxConcurrency,
    path_template: route.pathTemplate,
    private_url_ttl: route.privateUrlTTL,
    daily_file_limit: route.dailyFileLimit,
    daily_byte_limit: route.dailyByteLimit,
    max_active_tasks: route.maxActiveTasks,
    config_status: route.configStatus,
    config_revision: route.configRevision,
    enabled: route.enabled,
    created_at: route.createdAt,
    updated_at: route.updatedAt
  }).filter(([, value]) => value !== undefined))
}

function providerFromDocument(document, providerId) {
  if (!document) return null
  return {
    providerId,
    provider: document.provider,
    bucket: document.bucket,
    region: document.region,
    endpoint: document.endpoint,
    publicDomain: document.public_domain,
    bucketAccessMode: document.bucket_access_mode,
    configStatus: document.config_status,
    enabled: document.enabled,
    healthStatus: document.health_status,
    configRevision: document.config_revision
  }
}

function draftId(routeId) {
  return `${routeId}:draft`
}

function pageInput(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function routeQuery(input) {
  const query = {}
  if (['scene', 'mime', 'extension', 'global'].includes(input && input.routeType)) query.route_type = input.routeType
  if (['public', 'private'].includes(input && input.visibility)) query.visibility = input.visibility
  if (typeof (input && input.enabled) === 'boolean') query.enabled = input.enabled
  if (typeof (input && input.providerInstanceId) === 'string' && input.providerInstanceId.length > 0) {
    query.provider_instance_id = input.providerInstanceId
  }
  return query
}

function createRouteRepository(db) {
  if (!db || typeof db.collection !== 'function' || typeof db.startTransaction !== 'function') {
    throw configInvalid()
  }

  async function getRouteFrom(source, id) {
    const result = await source.collection(ROUTE_COLLECTION).doc(id).get()
    return routeFromDocument(firstDocument(result))
  }

  return {
    async listEnabledRoutes() {
      const result = await db.collection(ROUTE_COLLECTION).where({ enabled: true }).get()
      return (result && Array.isArray(result.data) ? result.data : []).map(routeFromDocument)
    },
    async getProvider(providerId) {
      const result = await db.collection(PROVIDER_COLLECTION).doc(providerId).get()
      return providerFromDocument(firstDocument(result), providerId)
    },
    async get(routeId) {
      return getRouteFrom(db, routeId)
    },
    async getDraft(routeId) {
      const route = await getRouteFrom(db, draftId(routeId))
      return route ? { ...route, routeId } : null
    },
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = routeQuery(input)
      const collection = db.collection(ROUTE_COLLECTION)
      const source = Object.keys(query).length > 0 ? collection.where(query) : collection
      const countResult = typeof source.count === 'function' ? await source.count() : null
      let request = source
      if (typeof request.orderBy === 'function') request = request.orderBy('updated_at', 'desc')
      if (typeof request.skip === 'function') request = request.skip((pagination.page - 1) * pagination.pageSize)
      if (typeof request.limit === 'function') request = request.limit(pagination.pageSize)
      const result = await request.get()
      const documents = result && Array.isArray(result.data) ? result.data : []
      return {
        items: documents.map(routeFromDocument).map((route) => ({
          ...route,
          routeId: String(route.routeId || '').replace(/:draft$/, '')
        })),
        total: countResult && typeof countResult.total === 'number' ? countResult.total : documents.length,
        ...pagination
      }
    },
    async saveDraft(routeId, route) {
      const draft = { ...route, routeId, configStatus: 'draft', enabled: false }
      await db.collection(ROUTE_COLLECTION).doc(draftId(routeId)).set(routeDocument(draft))
      return clone(draft)
    },
    async publishDraftAtomically(routeId, options = {}) {
      if (!options.configMetaRepo || typeof options.configMetaRepo.increment !== 'function') {
        throw configInvalid()
      }
      const transaction = await db.startTransaction()
      try {
        const storedDraft = await getRouteFrom(transaction, draftId(routeId))
        if (!storedDraft) throw configInvalid()
        const draft = { ...storedDraft, routeId }
        const published = await getRouteFrom(transaction, routeId)
        const next = {
          ...draft,
          routeId,
          configStatus: 'published',
          enabled: true,
          configRevision: Number(published && published.configRevision || 0) + 1,
          createdAt: published ? published.createdAt : draft.createdAt,
          updatedAt: options.now
        }
        await transaction.collection(ROUTE_COLLECTION).doc(draftId(routeId)).remove()
        await transaction.collection(ROUTE_COLLECTION).doc(routeId).set(routeDocument(next))
        await options.configMetaRepo.increment({
          transaction,
          actorId: options.actorId,
          now: options.now
        })
        await transaction.commit()
        return clone(next)
      } catch (error) {
        try {
          await transaction.rollback()
        } catch (_) {
          // Preserve the original safe failure.
        }
        if (error instanceof StorageError && error.code === 'CONFIG_INVALID') throw error
        throw configInvalid()
      }
    }
  }
}

function createMemoryRouteRepository({ routes = [], providers = [] } = {}) {
  const storedRoutes = new Map(routes.map((route) => [
    route.routeId,
    { ...clone(route), configStatus: route.configStatus || 'published' }
  ]))
  const drafts = new Map()
  const storedProviders = new Map(providers.map((provider) => [provider.providerId, clone(provider)]))
  return {
    async listEnabledRoutes() {
      return [...storedRoutes.values()].filter((route) => route.enabled === true).map(clone)
    },
    async getProvider(providerId) {
      return clone(storedProviders.get(providerId) || null)
    },
    async get(routeId) {
      return clone(storedRoutes.get(routeId) || null)
    },
    async getDraft(routeId) {
      return clone(drafts.get(routeId) || null)
    },
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = routeQuery(input)
      const matches = [...storedRoutes.values(), ...drafts.values()].filter((route) =>
        Object.entries(query).every(([field, value]) => {
          const camel = {
            route_type: 'routeType',
            provider_instance_id: 'providerInstanceId'
          }[field] || field
          return route[camel] === value
        })
      )
      const offset = (pagination.page - 1) * pagination.pageSize
      return {
        items: matches.slice(offset, offset + pagination.pageSize).map(clone),
        total: matches.length,
        ...pagination
      }
    },
    async saveDraft(routeId, route) {
      const draft = { ...clone(route), routeId, configStatus: 'draft', enabled: false }
      drafts.set(routeId, draft)
      return clone(draft)
    },
    async publishDraftAtomically(routeId, options = {}) {
      const draft = drafts.get(routeId)
      if (!draft) throw configInvalid()
      const published = storedRoutes.get(routeId)
      const next = {
        ...clone(draft),
        routeId,
        configStatus: 'published',
        enabled: true,
        configRevision: Number(published && published.configRevision || 0) + 1,
        createdAt: published ? published.createdAt : draft.createdAt,
        updatedAt: options.now
      }
      storedRoutes.set(routeId, clone(next))
      drafts.delete(routeId)
      if (options.configMetaRepo && typeof options.configMetaRepo.increment === 'function') {
        await options.configMetaRepo.increment({ actorId: options.actorId, now: options.now })
      }
      return clone(next)
    }
  }
}

module.exports = {
  createRouteRepository,
  createMemoryRouteRepository
}
