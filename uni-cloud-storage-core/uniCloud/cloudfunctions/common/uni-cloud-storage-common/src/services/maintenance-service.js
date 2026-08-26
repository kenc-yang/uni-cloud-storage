'use strict'

const { StorageError } = require('../contracts/errors')

const EXPIRABLE_TASK_STATUSES = [
  'created', 'authorized', 'uploading', 'waiting_network', 'paused', 'failed'
]

function configInvalid(message = 'Maintenance service dependencies are invalid') {
  return new StorageError('CONFIG_INVALID', message)
}

function boundedBatchSize(value) {
  if (value === undefined) return 50
  if (!Number.isSafeInteger(value) || value < 1) throw configInvalid('Maintenance batch size is invalid')
  return Math.min(value, 100)
}

function text(value) {
  return typeof value === 'string' ? value : ''
}

function remoteSize(remote) {
  for (const field of ['size', 'contentLength', 'content_length']) {
    if (Number.isSafeInteger(remote && remote[field])) return remote[field]
  }
  return undefined
}

function remoteContentType(remote) {
  return text(remote && (remote.contentType || remote.content_type || remote.mimeType))
    .split(';', 1)[0]
    .trim()
    .toLowerCase()
}

function safeErrorCode(error) {
  return text(error && error.code) || 'STORAGE_UNAVAILABLE'
}

class MaintenanceService {
  constructor({
    taskRepo,
    fileRepo,
    grantRepo,
    cleanupRepo,
    quota,
    providerRepo,
    auditRepo,
    providerRegistry,
    credentialCrypto,
    clock = Date.now
  } = {}) {
    if (!taskRepo || typeof taskRepo.listMaintenanceCandidates !== 'function' ||
        !fileRepo || typeof fileRepo.listDeleting !== 'function' ||
        !grantRepo || typeof grantRepo.listExpirable !== 'function' ||
        !cleanupRepo || typeof cleanupRepo.append !== 'function' ||
        !quota || typeof quota.release !== 'function' || typeof quota.commit !== 'function' ||
        !providerRegistry || typeof providerRegistry.get !== 'function' ||
        typeof clock !== 'function') {
      throw configInvalid()
    }
    this.taskRepo = taskRepo
    this.fileRepo = fileRepo
    this.grantRepo = grantRepo
    this.cleanupRepo = cleanupRepo
    this.quota = quota
    this.providerRepo = providerRepo
    this.auditRepo = auditRepo
    this.providerRegistry = providerRegistry
    this.credentialCrypto = credentialCrypto
    this.clock = clock
  }

  async run(input = {}) {
    const batchSize = boundedBatchSize(input.batchSize)
    const now = input.now === undefined ? this.clock() : input.now
    if (!Number.isFinite(now)) throw configInvalid('Maintenance time is invalid')
    const requestId = text(input.requestId) || `maintenance-${now}`
    const summary = {
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      expiredTasks: 0,
      cleanedTasks: 0,
      expiredGrants: 0,
      completedFiles: 0,
      deletedFiles: 0
    }

    const tasks = await this.taskRepo.listMaintenanceCandidates({ now, limit: batchSize })
    for (const task of tasks.slice(0, batchSize)) {
      if (task.failoverCleanupPending === true) {
        const failoverCleanupItems = Array.isArray(task.failoverCleanupItems) ? task.failoverCleanupItems : []
        await this._execute(summary, {
          cleanupType: 'failover_provider_cleanup',
          targetType: 'upload_task',
          targetId: task.taskId,
          providerInstanceId: failoverCleanupItems.length === 1
            ? failoverCleanupItems[0].providerInstanceId
            : undefined,
          requestId,
          onSuccess: 'cleanedTasks'
        }, () => this._cleanupFailoverProviders(task, now))
      } else if (task.cleanupPending === true) {
        await this._execute(summary, {
          cleanupType: 'cancelled_task_cleanup',
          targetType: 'upload_task',
          targetId: task.taskId,
          providerInstanceId: task.providerInstanceId,
          requestId,
          onSuccess: 'cleanedTasks'
        }, () => this._cleanupCancelledTask(task, now))
      } else if (task.status === 'completing') {
        await this._execute(summary, {
          cleanupType: 'file_completion',
          targetType: 'upload_task',
          targetId: task.taskId,
          providerInstanceId: task.providerInstanceId,
          requestId,
          onSuccess: 'completedFiles'
        }, () => this._completeTask(task, now))
      } else {
        await this._execute(summary, {
          cleanupType: task.multipartUploadId ? 'multipart_abort' : 'expired_task',
          targetType: task.multipartUploadId ? 'multipart_upload' : 'upload_task',
          targetId: task.multipartUploadId || task.taskId,
          providerInstanceId: task.providerInstanceId,
          requestId,
          onSuccess: 'expiredTasks'
        }, () => this._expireTask(task, now))
      }
    }

    let remaining = batchSize - summary.processed
    if (remaining > 0) {
      const grants = await this.grantRepo.listExpirable({ now, limit: remaining })
      for (const grant of grants.slice(0, remaining)) {
        await this._execute(summary, {
          cleanupType: grant.status === 'used' ? 'unclaimed_grant' : 'expired_grant',
          targetType: 'upload_grant',
          targetId: grant.grantId,
          requestId,
          onSuccess: 'expiredGrants'
        }, () => this._expireGrant(grant, now))
      }
    }

    remaining = batchSize - summary.processed
    if (remaining > 0) {
      const files = await this.fileRepo.listDeleting(remaining)
      for (const file of files.slice(0, remaining)) {
        await this._execute(summary, {
          cleanupType: 'file_deletion',
          targetType: 'file',
          targetId: file.fileId,
          providerInstanceId: file.providerInstanceId,
          requestId,
          onSuccess: 'deletedFiles'
        }, () => this._deleteFile(file, now))
      }
    }
    return summary
  }

  async runMaintenance(input = {}) {
    return this.run(input)
  }

  async reencryptProviderCredentials(input = {}) {
    const { fromVersion, toVersion } = input
    const batchSize = boundedBatchSize(input.batchSize)
    if (!text(fromVersion) || !text(toVersion) || fromVersion === toVersion ||
        !this.providerRepo || typeof this.providerRepo.listByCredentialKeyVersion !== 'function' ||
        typeof this.providerRepo.updateCredentialsConditionally !== 'function' ||
        !this.credentialCrypto || typeof this.credentialCrypto.decrypt !== 'function' ||
        typeof this.credentialCrypto.encrypt !== 'function' ||
        !this.auditRepo || typeof this.auditRepo.append !== 'function') {
      throw configInvalid('Credential rotation dependencies are invalid')
    }
    const providers = await this.providerRepo.listByCredentialKeyVersion(fromVersion, batchSize)
    const summary = { processed: 0, succeeded: 0, failed: 0, skipped: 0 }
    for (const provider of providers.slice(0, batchSize)) {
      summary.processed += 1
      let result = 'failed'
      try {
        if (!provider.credentialsCiphertext ||
            provider.credentialsCiphertext.keyVersion !== fromVersion) {
          summary.skipped += 1
          result = 'skipped'
          continue
        }
        const plaintext = this.credentialCrypto.decrypt(provider.credentialsCiphertext)
        const sealed = this.credentialCrypto.encrypt(plaintext)
        if (sealed.keyVersion !== toVersion) {
          throw configInvalid('Credential crypto current version does not match target version')
        }
        const changed = await this.providerRepo.updateCredentialsConditionally(
          provider.providerId,
          fromVersion,
          sealed,
          { now: this.clock() }
        )
        if (!changed) {
          summary.skipped += 1
          result = 'skipped'
        } else {
          summary.succeeded += 1
          result = 'succeeded'
        }
      } catch (_) {
        summary.failed += 1
      } finally {
        await this.auditRepo.append({
          providerId: provider.providerId,
          fromVersion,
          toVersion,
          result
        })
      }
    }
    return summary
  }

  async _execute(summary, logContext, operation) {
    const startedAt = this.clock()
    summary.processed += 1
    let result = 'failed'
    let errorCode
    try {
      const changed = await operation()
      result = changed === false ? 'skipped' : 'succeeded'
      summary[result] += 1
      if (result === 'succeeded') summary[logContext.onSuccess] += 1
    } catch (error) {
      summary.failed += 1
      errorCode = safeErrorCode(error)
    }
    try {
      await this.cleanupRepo.append({
        cleanupType: logContext.cleanupType,
        targetType: logContext.targetType,
        targetId: logContext.targetId,
        providerInstanceId: logContext.providerInstanceId,
        result,
        errorCode,
        ...(errorCode ? { errorMessage: 'Maintenance item failed' } : {}),
        durationMs: Math.max(0, Math.trunc(this.clock() - startedAt)),
        requestId: logContext.requestId,
        createdAt: this.clock()
      })
    } catch (_) {
      // A log write must not roll back or stop the bounded maintenance batch.
    }
  }

  async _expireTask(task, now) {
    if (!EXPIRABLE_TASK_STATUSES.includes(task.status) ||
        !Number.isFinite(task.expiresAt) || task.expiresAt > now) return false
    const file = task.fileId ? await this.fileRepo.get(task.fileId) : null
    if (task.multipartUploadId) {
      const adapter = await this._adapter(task)
      if (!adapter || typeof adapter.abortMultipart !== 'function') throw configInvalid()
      await adapter.abortMultipart({
        ...await this._objectContext(task, file),
        uploadId: task.multipartUploadId,
        multipartUploadId: task.multipartUploadId
      })
    }
    const expired = await this.taskRepo.updateStatus(task.taskId, task.status, {
      status: 'expired',
      updatedAt: now
    })
    if (!expired) return false
    if (task.userId && task.creationSource !== 'admin' && file && text(file.scene)) {
      await this.quota.release({
        userId: task.userId,
        scene: file.scene,
        taskId: task.taskId,
        bytes: file.size
      })
    }
    return true
  }

  async _cleanupCancelledTask(task, now) {
    if (task.status !== 'cancelled' || task.cleanupPending !== true) return false
    const file = task.fileId ? await this.fileRepo.get(task.fileId) : null
    if (task.multipartUploadId) {
      const adapter = await this._adapter(task)
      if (!adapter || typeof adapter.abortMultipart !== 'function') throw configInvalid()
      await adapter.abortMultipart({
        ...await this._objectContext(task, file),
        uploadId: task.multipartUploadId,
        multipartUploadId: task.multipartUploadId
      })
    }
    if (task.userId && task.creationSource !== 'admin' && file && text(file.scene)) {
      await this.quota.release({
        userId: task.userId,
        scene: file.scene,
        taskId: task.taskId,
        bytes: file.size
      })
    }
    return Boolean(await this.taskRepo.updateStatus(task.taskId, 'cancelled', {
      status: 'cancelled',
      cleanupPending: false,
      updatedAt: now
    }))
  }

  async _cleanupFailoverProviders(task, now) {
    if (typeof this.taskRepo.update !== 'function') throw configInvalid()
    const items = Array.isArray(task.failoverCleanupItems) ? task.failoverCleanupItems : []
    if (task.failoverCleanupPending !== true || items.length === 0) {
      if (task.failoverCleanupPending === true) {
        await this.taskRepo.update(task.taskId, {
          failoverCleanupPending: false,
          failoverCleanupItems: [],
          updatedAt: now
        })
      }
      return false
    }
    const file = task.fileId ? await this.fileRepo.get(task.fileId) : null
    let remaining = [...items]
    for (const item of items) {
      const adapter = await this._adapter(item)
      const context = await this._objectContext({
        ...item,
        taskId: task.taskId,
        fileId: task.fileId,
        userId: task.userId,
        grantId: task.grantId
      }, file)
      if (text(item.multipartUploadId)) {
        if (!adapter || typeof adapter.abortMultipart !== 'function') throw configInvalid()
        await adapter.abortMultipart({
          ...context,
          uploadId: item.multipartUploadId,
          multipartUploadId: item.multipartUploadId
        })
      } else {
        if (!adapter || typeof adapter.deleteObject !== 'function') throw configInvalid()
        await adapter.deleteObject(context)
      }
      remaining = remaining.slice(1)
      const checkpoint = await this.taskRepo.update(task.taskId, {
        failoverCleanupPending: remaining.length > 0,
        failoverCleanupItems: remaining,
        updatedAt: now
      })
      if (!checkpoint) throw configInvalid()
    }
    return true
  }

  async _expireGrant(grant, now) {
    if (!['issued', 'used'].includes(grant.status) ||
        !Number.isFinite(grant.expiresAt) || grant.expiresAt > now) return false
    if (grant.status === 'used' && typeof this.fileRepo.listUnclaimedByGrant === 'function') {
      const files = await this.fileRepo.listUnclaimedByGrant(grant.grantId, 100)
      for (const file of files) {
        let deleting = file
        if (file.status !== 'deleting') {
          deleting = await this.fileRepo.updateStatus(file.fileId, file.status, {
            status: 'deleting',
            updatedAt: now
          })
        }
        if (deleting) await this._deleteFile(deleting, now)
      }
    }
    return Boolean(await this.grantRepo.updateStatus(grant.grantId, grant.status, {
      status: 'expired',
      updatedAt: now
    }))
  }

  async _completeTask(task, now) {
    const file = await this.fileRepo.get(task.fileId)
    if (!file) throw new StorageError('UPLOAD_VERIFY_FAILED', 'Upload verification failed')
    const adapter = await this._adapter(task)
    if (!adapter || typeof adapter.headObject !== 'function') throw configInvalid()
    const remote = await adapter.headObject(await this._objectContext(task, file))
    const size = remoteSize(remote)
    const contentType = remoteContentType(remote)
    if (size !== file.size ||
        (contentType && text(file.mimeType).toLowerCase() !== contentType)) {
      throw new StorageError('UPLOAD_VERIFY_FAILED', 'Upload verification failed')
    }
    let availableFile = file
    if (file.status !== 'available') {
      availableFile = await this.fileRepo.updateStatus(file.fileId, ['pending', 'processing'], {
        status: 'available',
        etag: text(remote && remote.etag) || file.etag,
        providerVersionId: text(remote && (remote.versionId || remote.providerVersionId)) || file.providerVersionId,
        completedAt: now,
        updatedAt: now
      })
      if (!availableFile) return false
    }
    if (task.userId && task.creationSource !== 'admin') {
      await this.quota.commit({
        userId: task.userId,
        scene: availableFile.scene,
        taskId: task.taskId,
        bytes: availableFile.size
      })
    }
    return Boolean(await this.taskRepo.updateStatus(task.taskId, 'completing', {
      status: 'available',
      completedAt: now,
      updatedAt: now
    }))
  }

  async _deleteFile(file, now) {
    const adapter = await this._adapter(file)
    if (!adapter || typeof adapter.deleteObject !== 'function') throw configInvalid()
    await adapter.deleteObject(await this._objectContext(file, file))
    return Boolean(await this.fileRepo.updateStatus(file.fileId, 'deleting', {
      status: 'deleted',
      deletedAt: now,
      updatedAt: now
    }))
  }

  async _adapter(resource) {
    let providerCode = resource.provider
    if (!providerCode && this.providerRepo && resource.providerInstanceId) {
      const provider = await this.providerRepo.getPublished(resource.providerInstanceId)
      providerCode = provider && provider.provider
    }
    const adapter = this.providerRegistry.get(providerCode)
    if (!adapter) throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
    return adapter
  }

  async _objectContext(resource, file) {
    let config
    if (this.providerRepo && resource.providerInstanceId &&
        typeof this.providerRepo.getPublished === 'function') {
      config = await this.providerRepo.getPublished(resource.providerInstanceId)
      if (config && this.credentialCrypto && config.credentialsCiphertext) {
        config = {
          ...config,
          credentials: this.credentialCrypto.decrypt(config.credentialsCiphertext)
        }
      }
    }
    return {
      taskId: resource.taskId,
      fileId: resource.fileId || (file && file.fileId),
      userId: resource.userId,
      grantId: resource.grantId,
      providerInstanceId: resource.providerInstanceId,
      provider: resource.provider || (config && config.provider),
      bucket: resource.bucket || (config && config.bucket),
      region: resource.region || (config && config.region),
      objectKey: resource.objectKey || (file && file.objectKey),
      visibility: resource.visibility || (file && file.visibility),
      contentType: file && file.mimeType,
      size: file && file.size,
      ...(config ? { config } : {})
    }
  }
}

module.exports = {
  MaintenanceService,
  boundedBatchSize
}
