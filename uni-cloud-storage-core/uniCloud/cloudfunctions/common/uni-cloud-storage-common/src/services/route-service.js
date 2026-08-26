'use strict'

const { StorageError } = require('../contracts/errors')

function storageError(code, message) {
  return new StorageError(code, message)
}

function normalizeExtension(value) {
  if (typeof value !== 'string') return ''
  return value.trim().toLowerCase().replace(/^\.+/, '')
}

function normalizeMime(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function mimeMatches(pattern, mimeType) {
  const normalized = normalizeMime(pattern)
  if (normalized === '*' || normalized === '*/*') return true
  if (normalized.endsWith('/*')) return mimeType.startsWith(normalized.slice(0, -1))
  return normalized === mimeType
}

function isCandidate(route, layer, input) {
  if (!route || route.enabled !== true || route.routeType !== layer) return false
  if (layer === 'scene') return route.matchValue === input.scene
  if (layer === 'mime') return mimeMatches(route.matchValue, input.mimeType)
  if (layer === 'extension') return normalizeExtension(route.matchValue) === input.extension
  return layer === 'global' && route.matchValue === '*'
}

function selectRoute(routes, input) {
  for (const layer of ['scene', 'mime', 'extension', 'global']) {
    const candidates = routes
      .filter((route) => isCandidate(route, layer, input))
      .sort((left, right) => {
        const priority = Number(right.priority || 0) - Number(left.priority || 0)
        if (priority !== 0) return priority
        return String(left.routeId || '').localeCompare(String(right.routeId || ''))
      })
    if (candidates.length > 0) return candidates[0]
  }
  return null
}

function providerCandidates(route) {
  const ids = [route && route.providerInstanceId, ...(Array.isArray(route && route.fallbackProviderInstanceIds)
    ? route.fallbackProviderInstanceIds
    : [])]
  return [...new Set(ids.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()))]
}

function validateType(route, mimeType, extension) {
  const mimeAllowed = Array.isArray(route.allowedMimeTypes) &&
    route.allowedMimeTypes.some((pattern) => mimeMatches(pattern, mimeType))
  const extensionAllowed = Array.isArray(route.allowedExtensions) &&
    route.allowedExtensions.map(normalizeExtension).some((allowed) => allowed === '*' || allowed === extension)
  if (!mimeAllowed || !extensionAllowed) {
    throw storageError('FILE_TYPE_NOT_ALLOWED', 'File type is not allowed')
  }
}

function validateRoute(route, provider, input) {
  if (!provider || provider.enabled !== true || provider.healthStatus !== 'healthy') {
    throw storageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
  }
  if (provider.configStatus !== undefined && provider.configStatus !== 'published') {
    throw storageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
  }
  if (route.visibility !== 'public' && route.visibility !== 'private') {
    throw storageError('CONFIG_INVALID', 'Storage route is invalid')
  }
  if (route.visibility === 'public' &&
      (typeof provider.publicDomain !== 'string' || provider.publicDomain.trim().length === 0)) {
    throw storageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
  }
  if (route.visibility === 'public' && !['public', 'public-read'].includes(provider.bucketAccessMode)) {
    throw storageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
  }
  if (route.visibility === 'private' && ['public', 'public-read'].includes(provider.bucketAccessMode)) {
    throw storageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
  }
  validateType(route, input.mimeType, input.extension)
  if (!Number.isSafeInteger(input.size) || input.size < 0) {
    throw storageError('FILE_TOO_LARGE', 'File size is invalid')
  }
  if (!Number.isSafeInteger(route.maxFileSize) || route.maxFileSize < 0 || input.size > route.maxFileSize) {
    throw storageError('FILE_TOO_LARGE', 'File is too large')
  }
}

class RouteService {
  constructor({ repo, sceneCatalog }) {
    if (!repo || typeof repo.listEnabledRoutes !== 'function' || typeof repo.getProvider !== 'function') {
      throw storageError('CONFIG_INVALID', 'Storage route repository is invalid')
    }
    this.repo = repo
    this.sceneCatalog = sceneCatalog
  }

  async resolveRoute(input) {
    const normalized = {
      scene: input && typeof input.scene === 'string' ? input.scene.trim() : '',
      mimeType: normalizeMime(input && input.mimeType),
      extension: normalizeExtension(input && input.extension),
      size: input && input.size
    }
    if (this.sceneCatalog && typeof this.sceneCatalog.requireUploadScene === 'function') {
      this.sceneCatalog.requireUploadScene(normalized.scene)
    }
    const routes = await this.repo.listEnabledRoutes()
    const route = selectRoute(routes, normalized)
    if (!route) throw storageError('ROUTE_NOT_FOUND', 'Upload route was not found')
    const candidates = providerCandidates(route)
    let provider = null
    let providerInstanceId = ''
    for (const candidateId of candidates) {
      const candidate = await this.repo.getProvider(candidateId)
      try {
        validateRoute(route, candidate, normalized)
        provider = candidate
        providerInstanceId = candidateId
        break
      } catch (error) {
        if (!['STORAGE_UNAVAILABLE'].includes(error && error.code)) throw error
      }
    }
    if (!provider) throw storageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
    return {
      ...route,
      providerInstanceId,
      providerInstanceIds: candidates,
      provider: provider.provider,
      bucket: provider.bucket,
      region: provider.region,
      endpoint: provider.endpoint,
      publicDomain: provider.publicDomain,
      bucketAccessMode: provider.bucketAccessMode,
      providerConfigRevision: provider.configRevision
    }
  }
}

module.exports = {
  RouteService,
  normalizeExtension,
  mimeMatches
}
