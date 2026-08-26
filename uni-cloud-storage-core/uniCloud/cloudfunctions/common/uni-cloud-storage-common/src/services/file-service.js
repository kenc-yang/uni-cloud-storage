'use strict'

const { StorageError } = require('../contracts/errors')
const { safeFile } = require('./upload-service')
const { publicFileSubject } = require('./rate-limit-service')
const { normalizeImageStyle } = require('../providers/image-style')

function invalid() { return new StorageError('CONFIG_INVALID', 'File service configuration is invalid') }
function denied() { return new StorageError('PERMISSION_DENIED', 'File access is denied') }
function text(value) { return typeof value === 'string' ? value.trim() : '' }
function roles(user) {
  const value = user && (user.role || user.roles)
  return Array.isArray(value) ? value : (typeof value === 'string' ? [value] : [])
}
function uid(user) { return user && (user.uid || user.userId || user._id) }

const deletionFlights = new Map()
const MAX_BATCH_ACCESS_URLS = 50

function singleFlight(key, operation) {
  const current = deletionFlights.get(key)
  if (current) return current
  const flight = Promise.resolve().then(operation)
  deletionFlights.set(key, flight)
  return flight.finally(() => {
    if (deletionFlights.get(key) === flight) deletionFlights.delete(key)
  })
}

class FileService {
  constructor({ auth, fileRepo, providerRegistry, providerRepo, configService, privateAccessAuthorizer, rateLimit, clock = Date.now } = {}) {
    if (!auth || typeof auth.requireUser !== 'function' || !fileRepo || typeof fileRepo.get !== 'function' ||
        !providerRegistry || typeof providerRegistry.get !== 'function' || typeof clock !== 'function') throw invalid()
    this.auth = auth
    this.fileRepo = fileRepo
    this.providerRegistry = providerRegistry
    this.providerRepo = providerRepo
    this.configService = configService
    this.privateAccessAuthorizer = privateAccessAuthorizer
    this.rateLimit = rateLimit
    this.clock = clock
  }

  async getFile(context, input) {
    const file = await this._file(input)
    if (file.status !== 'available') await this._authorize(context, file)
    else if (file.visibility !== 'public') await this._authorize(context, file)
    return safeFile(file)
  }

  async getAccessUrl(context, input) {
    const file = await this._file(input)
    if (file.status !== 'available') throw denied()
    if (file.visibility !== 'public') await this._authorize(context, file)
    if (this.rateLimit) {
      let subject
      if (file.visibility === 'public') {
        subject = publicFileSubject({
          clientIP: text(context && context.clientIP),
          fileId: file.fileId
        })
      } else {
        try { subject = text(uid(await this.auth.requireUser(context))) || subject } catch (_) {}
      }
      if (subject) await this.rateLimit.consumeRateLimit(subject, 'getPrivateUrl')
    }
    const expiresIn = input && input.expiresIn
    if (expiresIn !== undefined && (!Number.isSafeInteger(expiresIn) || expiresIn <= 0 || expiresIn > 3600)) throw invalid()
    const imageStyle = normalizeImageStyle(input && input.imageStyle)
    const adapter = this.providerRegistry.get(await this._providerCode(file))
    if (!adapter || typeof adapter.getAccessUrl !== 'function') throw invalid()
    const result = await adapter.getAccessUrl(await this._objectContext(file), { expiresIn, imageStyle })
    if (!result || typeof result.url !== 'string') throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
    return { url: result.url, expiresAt: result.expiresAt }
  }

  async getAccessUrls(context, input) {
    const list = input && input.fileIds
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_BATCH_ACCESS_URLS ||
        list.some((value) => !text(value))) throw invalid()
    const expiresIn = input && input.expiresIn
    if (expiresIn !== undefined &&
        (!Number.isSafeInteger(expiresIn) || expiresIn <= 0 || expiresIn > 3600)) throw invalid()
    const imageStyle = normalizeImageStyle(input && input.imageStyle)

    let user = null
    try { user = await this.auth.requireUser(context) } catch (_) {}
    if (this.rateLimit) {
      const subject = text(uid(user)) ||
        (text(context && context.clientIP) ? `${text(context.clientIP)}:batch-access` : '')
      if (subject) await this.rateLimit.consumeRateLimit(subject, 'getPrivateUrl')
    }

    const providerCache = new Map()
    const items = []
    for (const rawFileId of list) {
      const fileId = text(rawFileId)
      try {
        const file = await this.fileRepo.get(fileId)
        if (!file || file.status !== 'available') throw denied()
        if (file.visibility !== 'public') await this._authorizeResolved(user, context, file)
        const shared = await this._sharedProvider(providerCache, file)
        const result = await shared.adapter.getAccessUrl({
          fileId: file.fileId,
          providerInstanceId: file.providerInstanceId,
          bucket: file.bucket,
          objectKey: file.objectKey,
          visibility: file.visibility,
          config: shared.config
        }, { expiresIn, imageStyle })
        if (!result || typeof result.url !== 'string') {
          throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
        }
        items.push({ fileId: file.fileId, url: result.url, expiresAt: result.expiresAt })
      } catch (error) {
        items.push({
          fileId,
          errorCode: error instanceof StorageError ? error.code : 'STORAGE_UNAVAILABLE'
        })
      }
    }
    return { items }
  }

  async _sharedProvider(cache, file) {
    const key = text(file.providerInstanceId)
    if (cache.has(key)) return cache.get(key)
    const provider = await this._provider(file)
    const code = provider && provider.provider
    if (!text(code)) throw invalid()
    const adapter = this.providerRegistry.get(code)
    if (!adapter || typeof adapter.getAccessUrl !== 'function') throw invalid()
    let config = provider
    if (provider && this.configService &&
        typeof this.configService.decryptPublished === 'function') {
      config = {
        ...provider,
        credentials: await this.configService.decryptPublished(file.providerInstanceId)
      }
    }
    const value = { adapter, config }
    cache.set(key, value)
    return value
  }

  async deleteFile(context, input) {
    const file = await this._file(input)
    const user = await this.auth.requireUser(context)
    const ownerId = uid(user)
    if (!file.userId || ownerId !== file.userId) throw denied()
    return singleFlight(file.fileId, () => this._deleteOwnedFile(file.fileId, ownerId))
  }

  async _deleteOwnedFile(fileId, ownerId) {
    let file = await this.fileRepo.get(fileId)
    if (!file || !file.userId || ownerId !== file.userId) throw denied()
    if (file.status === 'deleted') return safeFile(file)
    if (this.rateLimit) await this.rateLimit.consumeRateLimit(ownerId, 'deleteFile')
    if (file.status !== 'deleting') {
      const deleting = await this.fileRepo.updateStatus(file.fileId, file.status, {
        status: 'deleting', updatedAt: this.clock()
      })
      if (deleting) {
        file = deleting
      } else {
        file = await this.fileRepo.get(file.fileId)
        if (!file || !file.userId || ownerId !== file.userId) throw denied()
        if (file.status === 'deleted') return safeFile(file)
        if (file.status !== 'deleting') {
          throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
        }
      }
    }
    const adapter = this.providerRegistry.get(await this._providerCode(file))
    if (!adapter || typeof adapter.deleteObject !== 'function') throw invalid()
    await adapter.deleteObject(await this._objectContext(file))
    let deleted = await this.fileRepo.updateStatus(file.fileId, 'deleting', {
      status: 'deleted', deletedAt: this.clock(), updatedAt: this.clock()
    })
    if (!deleted) deleted = await this.fileRepo.get(file.fileId)
    if (!deleted || deleted.status !== 'deleted') {
      throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
    }
    return safeFile(deleted)
  }

  async _file(input) {
    const fileId = text(input && input.fileId)
    if (!fileId) throw invalid()
    const file = await this.fileRepo.get(fileId)
    if (!file) throw denied()
    return file
  }

  async _authorize(context, file) {
    let user
    try { user = await this.auth.requireUser(context) } catch (_) { user = null }
    return this._authorizeResolved(user, context, file)
  }

  async _authorizeResolved(user, context, file) {
    if (user && (uid(user) === file.userId || roles(user).includes('admin'))) return true
    if (typeof this.privateAccessAuthorizer === 'function') {
      const allowed = this.privateAccessAuthorizer.length >= 2
        ? await this.privateAccessAuthorizer(context, safeFile(file), user)
        : await this.privateAccessAuthorizer({ context, file: safeFile(file), user })
      if (allowed) return true
    }
    throw denied()
  }

  async _provider(file) {
    if (!this.providerRepo || typeof this.providerRepo.getPublished !== 'function') return null
    return this.providerRepo.getPublished(file.providerInstanceId)
  }

  async _providerCode(file) {
    const provider = await this._provider(file)
    const code = provider && provider.provider
    if (!text(code)) throw invalid()
    return code
  }

  async _objectContext(file) {
    let config = await this._provider(file)
    if (config && this.configService && typeof this.configService.decryptPublished === 'function') {
      config = { ...config, credentials: await this.configService.decryptPublished(file.providerInstanceId) }
    }
    return {
      fileId: file.fileId,
      providerInstanceId: file.providerInstanceId,
      bucket: file.bucket,
      objectKey: file.objectKey,
      visibility: file.visibility,
      ...(config ? { config } : {})
    }
  }
}

module.exports = { FileService }
