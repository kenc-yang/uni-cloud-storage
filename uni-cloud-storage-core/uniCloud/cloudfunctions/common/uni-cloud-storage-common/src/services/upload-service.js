'use strict'

const crypto = require('node:crypto')
const path = require('node:path')
const { StorageError } = require('../contracts/errors')
const { buildObjectKey } = require('./object-key-service')
const { transitionTask } = require('./task-state-machine')
const { FileVerificationService } = require('./file-verification-service')

const MAX_PARTS_PER_PLAN = 20
const DEFAULT_MAX_CONCURRENCY = 1
const ADMIN_UPLOAD_PERMISSION = 'uni-cloud-storage.content.upload'
const completionFlights = new Map()

function singleFlight(flights, key, operation) {
  const current = flights.get(key)
  if (current) return current
  const flight = Promise.resolve().then(operation)
  flights.set(key, flight)
  return flight.finally(() => {
    if (flights.get(key) === flight) flights.delete(key)
  })
}

function invalid(message = 'Upload service configuration is invalid') {
  return new StorageError('CONFIG_INVALID', message)
}

function denied() {
  return new StorageError('PERMISSION_DENIED', 'Upload task access is denied')
}

function stateInvalid() {
  return new StorageError('TASK_STATE_INVALID', 'Task transition is not allowed')
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function extension(value) {
  return text(value).toLowerCase().replace(/^\.+/, '')
}

function safeFilename(value) {
  const base = path.basename(text(value).replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '')
  return (base || 'upload').slice(0, 255)
}

function digestId(namespace, values) {
  const digest = crypto.createHash('sha256').update(values.join('\u0000')).digest('base64url')
  return `${namespace}-${digest.slice(0, 32)}`
}

function randomId(namespace, randomBytes) {
  return `${namespace}-${Buffer.from(randomBytes(18)).toString('base64url')}`
}

function userId(user) {
  const value = user && (user.uid || user.userId || user._id)
  if (!text(value)) throw new StorageError('AUTH_REQUIRED', 'Authentication is required')
  return value
}

function maxConcurrency(value, fallback = DEFAULT_MAX_CONCURRENCY) {
  return Number.isSafeInteger(value) && value >= 1 && value <= 32
    ? value
    : fallback
}

function safeTask(task) {
  if (!task) return null
  const fields = [
    'taskId', 'fileId', 'status', 'uploadMode', 'partSize', 'maxConcurrency', 'totalParts',
    'errorCode', 'errorMessage', 'errorRetryable', 'retryCount', 'expiresAt',
    'createdAt', 'updatedAt'
  ]
  const safe = Object.fromEntries(
    fields.filter((field) => task[field] !== undefined).map((field) => [field, task[field]])
  )
  safe.confirmedPartNumbers = [...new Set((Array.isArray(task.confirmedParts) ? task.confirmedParts : [])
    .map((part) => part && part.partNumber)
    .filter((partNumber) => Number.isSafeInteger(partNumber) && partNumber > 0))]
  safe.maxConcurrency = maxConcurrency(task.maxConcurrency)
  return safe
}

function safeFile(file) {
  if (!file) return null
  const fields = [
    'fileId', 'scene', 'originalFilename', 'mimeType', 'extension', 'size',
    'visibility', 'status', 'createdAt', 'completedAt'
  ]
  return Object.fromEntries(fields.filter((field) => file[field] !== undefined).map((field) => [field, file[field]]))
}

function requestFields(request) {
  const allowed = [
    'requestId', 'partNumber', 'offset', 'length', 'method', 'url', 'headers', 'bodyMode',
    'formFields', 'fileFieldName', 'expiresAt'
  ]
  return Object.fromEntries(allowed.map((field) => [field, request[field]]))
}

function planDto(task, plan, mode, partSize) {
  return {
    taskId: task.taskId,
    fileId: task.fileId,
    mode,
    partSize: mode === 'multipart' ? partSize : null,
    maxConcurrency: maxConcurrency(task.maxConcurrency),
    requests: Array.isArray(plan && plan.requests) ? plan.requests.map(requestFields) : [],
    hasMore: Boolean(plan && plan.hasMore),
    expiresAt: plan && plan.expiresAt
  }
}

function providerCode(provider) {
  return provider && (provider.provider || provider.code)
}

class UploadService {
  constructor(options = {}) {
    const {
      auth, routeService, quota, quotaService, rateLimit, taskRepo, fileRepo,
      providerRegistry, providerRepo, grantRepo, auditRepo, configService, clock = Date.now,
      randomBytes = crypto.randomBytes, postUploadHooks = []
    } = options
    if (!auth || typeof auth.requireUser !== 'function' ||
        !routeService || typeof routeService.resolveRoute !== 'function' ||
        !taskRepo || typeof taskRepo.get !== 'function' || typeof taskRepo.create !== 'function' ||
        !fileRepo || typeof fileRepo.get !== 'function' || typeof fileRepo.create !== 'function' ||
        !providerRegistry || typeof providerRegistry.get !== 'function' ||
        typeof clock !== 'function' || typeof randomBytes !== 'function') {
      throw invalid()
    }
    this.auth = auth
    this.routeService = routeService
    this.quota = quota || quotaService
    this.rateLimit = rateLimit
    this.taskRepo = taskRepo
    this.fileRepo = fileRepo
    this.providerRegistry = providerRegistry
    this.providerRepo = providerRepo
    this.grantRepo = grantRepo
    this.auditRepo = auditRepo
    this.configService = configService
    this.clock = clock
    this.randomBytes = randomBytes
    this.postUploadHooks = Array.isArray(postUploadHooks)
      ? postUploadHooks.filter((hook) => typeof hook === 'function')
      : (typeof postUploadHooks === 'function' ? [postUploadHooks] : [])
  }

  async createUploadTask(context, input) {
    const user = await this.auth.requireUser(context)
    const ownerId = userId(user)
    if (this.rateLimit) await this.rateLimit.consumeRateLimit(ownerId, 'createUploadTask')
    return this._createTask({ ownerType: 'user', ownerId, input })
  }

  async createAdminUploadTask(context, input) {
    if (typeof this.auth.requirePermission !== 'function' ||
        !this.auditRepo || typeof this.auditRepo.append !== 'function') {
      throw invalid('Admin upload dependencies are invalid')
    }
    const user = await this.auth.requirePermission(context, ADMIN_UPLOAD_PERMISSION)
    const ownerId = userId(user)
    if (this.rateLimit) await this.rateLimit.consumeRateLimit(ownerId, 'createAdminUploadTask')
    const result = await this._createTask({
      ownerType: 'user',
      ownerId,
      input,
      creationSource: 'admin',
      quotaExempt: true,
      idempotencyNamespace: 'admin'
    })
    await this.auditRepo.append({
      actorId: ownerId,
      permission: ADMIN_UPLOAD_PERMISSION,
      action: 'admin_upload_task_create',
      targetType: 'upload_task',
      targetId: result.task.taskId,
      result: 'succeeded',
      requestId: text(context && context.requestId) || undefined,
      createdAt: this.clock()
    })
    return result
  }

  async createGrantUploadTask(grant, input) {
    if (!grant || !text(grant.grantId)) throw new StorageError('UPLOAD_GRANT_INVALID', 'Upload grant is invalid')
    return this._createTask({ ownerType: 'grant', ownerId: grant.grantId, grant, input })
  }

  async _createTask({
    ownerType,
    ownerId,
    grant,
    input,
    creationSource = ownerType === 'user' ? 'authenticated' : 'grant',
    quotaExempt = false,
    idempotencyNamespace = ''
  }) {
    const normalized = this._normalizeFileInput(input)
    const requestedIdempotencyKey = text(normalized.idempotencyKey) || (ownerType === 'grant' ? ownerId : '')
    if (!requestedIdempotencyKey) throw invalid('Idempotency key is required')
    const idempotencyKey = idempotencyNamespace
      ? `${idempotencyNamespace}:${requestedIdempotencyKey}`
      : requestedIdempotencyKey
    const ownerLookup = ownerType === 'user'
      ? { userId: ownerId, idempotencyKey }
      : { grantId: ownerId, idempotencyKey }
    const existing = await this.taskRepo.getByIdempotencyKey(ownerLookup)
    if (existing) return this._taskResult(existing, await this.fileRepo.get(existing.fileId))

    const route = await this.routeService.resolveRoute(normalized)
    if (maxConcurrency(route.maxConcurrency, 0) === 0) {
      throw invalid('Route max concurrency is invalid')
    }
    const provider = await this._resolveProvider(route)
    const taskId = digestId('task', [ownerType, ownerId, idempotencyKey])
    const fileId = digestId('file', [ownerType, ownerId, idempotencyKey])
    const now = this.clock()
    const objectKey = ownerType === 'grant'
      ? this._grantObjectKey(grant, fileId, normalized.extension)
      : buildObjectKey({
          template: route.pathTemplate,
          scene: normalized.scene,
          subjectId: ownerId,
          fileId,
          extension: normalized.extension,
          now
        })
    const mode = normalized.size <= route.simpleUploadThreshold ? 'simple' : 'multipart'
    const totalParts = mode === 'multipart' ? Math.ceil(normalized.size / route.partSize) : 1
    const common = {
      fileId,
      ...(ownerType === 'user' ? { userId: ownerId } : { grantId: ownerId }),
      scene: normalized.scene,
      providerInstanceId: route.providerInstanceId,
      providerInstanceIds: Array.isArray(route.providerInstanceIds) && route.providerInstanceIds.length > 0
        ? route.providerInstanceIds
        : [route.providerInstanceId],
      bucket: provider.bucket,
      objectKey,
      visibility: route.visibility,
      createdAt: now,
      updatedAt: now
    }
    const file = {
      ...common,
      originalFilename: normalized.filename,
      mimeType: normalized.mimeType,
      extension: normalized.extension,
      size: normalized.size,
      status: 'pending'
    }
    const task = {
      ...common,
      taskId,
      routeId: route.routeId,
      routeRevision: route.configRevision,
      provider: providerCode(provider),
      region: provider.region,
      uploadMode: mode,
      partSize: mode === 'multipart' ? route.partSize : undefined,
      maxConcurrency: route.maxConcurrency,
      totalParts,
      confirmedParts: [],
      status: 'authorized',
      retryCount: 0,
      providerFailoverCount: 0,
      expiresAt: now + 24 * 60 * 60 * 1000,
      idempotencyKey,
      creationSource
    }

    let reserved = false
    try {
      if (ownerType === 'user' && !quotaExempt && this.quota) {
        await this.quota.reserve({
          userId: ownerId,
          scene: normalized.scene,
          taskId,
          bytes: normalized.size,
          limitBytes: route.dailyByteLimit,
          limitFiles: route.dailyFileLimit,
          maxActiveTasks: route.maxActiveTasks
        })
        reserved = true
      }
      const storedFile = await this.fileRepo.create(file)
      const storedTask = await this.taskRepo.create(task)
      return this._taskResult(storedTask, storedFile)
    } catch (error) {
      if (reserved) await this._release(task)
      throw error
    }
  }

  async getUploadPlan(context, input) {
    const task = await this._ownedTask(context, input)
    // grant 任务没有 userId,限流按任务所有者(用户或 grant)消费,不得整体绕过
    const planRateOwner = task.userId || task.grantId
    if (this.rateLimit && planRateOwner) {
      const action = task.creationSource === 'admin' ? 'getAdminUploadPlan' : 'getUploadPlan'
      await this.rateLimit.consumeRateLimit(planRateOwner, action)
    }
    let current = task
    if (current.status === 'authorized') {
      current = await this._transition(current, 'start', { startedAt: this.clock() })
    } else if (['paused', 'waiting_network', 'failed'].includes(current.status)) {
      current = await this._transition(current, current.status === 'failed' ? 'retry' : 'resume', {
        retryCount: current.status === 'failed' ? Number(current.retryCount || 0) + 1 : current.retryCount
      })
    } else if (current.status !== 'uploading') {
      throw stateInvalid()
    }

    let file = await this.fileRepo.get(current.fileId)
    file = await this._syncFileProvider(current, file)
    if (input && input.providerFailureCode === 'STORAGE_UNAVAILABLE') {
      const candidates = Array.isArray(current.providerInstanceIds) && current.providerInstanceIds.length > 0
        ? current.providerInstanceIds
        : [current.providerInstanceId]
      const index = candidates.indexOf(current.providerInstanceId)
      if (index >= 0 && index < candidates.length - 1) {
        const cause = new StorageError(
          'STORAGE_UNAVAILABLE',
          'Storage provider returned a server error',
          true
        )
        const switched = await this._switchToNextProvider(current, file, candidates, index + 1, cause)
        current = switched.task
        file = switched.file
        input = { ...(input || {}), completedPartNumbers: [] }
      }
    }
    return this._createPlanWithFailover(current, file, input)
  }

  async completeUpload(context, input) {
    const owned = await this._ownedTask(context, input)
    return singleFlight(completionFlights, owned.taskId, () => this._completeUpload(owned.taskId))
  }

  async _completeUpload(taskId) {
    let task = await this.taskRepo.get(taskId)
    if (!task) throw denied()
    if (task.status === 'available') return this._taskResult(task, await this.fileRepo.get(task.fileId))
    if (task.status !== 'uploading' && task.status !== 'completing') throw stateInvalid()
    const completeRateOwner = task.userId || task.grantId
    if (this.rateLimit && completeRateOwner) {
      const action = task.creationSource === 'admin' ? 'completeAdminUpload' : 'completeUpload'
      await this.rateLimit.consumeRateLimit(completeRateOwner, action)
    }

    let ownsCompletion = false
    if (task.status === 'uploading') {
      const transitioned = await this.taskRepo.updateStatus(task.taskId, 'uploading', {
        status: 'completing', updatedAt: this.clock()
      })
      if (transitioned) {
        task = transitioned
        ownsCompletion = true
      } else {
        task = await this.taskRepo.get(task.taskId)
        if (task && task.status === 'available') {
          return this._taskResult(task, await this.fileRepo.get(task.fileId))
        }
        if (!task || task.status !== 'completing') throw stateInvalid()
      }
    }
    const file = await this.fileRepo.get(task.fileId)
    const adapter = this._adapter(task)
    const adapterContext = await this._adapterContext(task, file)
    let remoteVerified = false

    try {
      let completed = {}
      let verified
      if (task.uploadMode === 'multipart') {
        const multipartContext = { ...adapterContext, uploadId: task.multipartUploadId, multipartUploadId: task.multipartUploadId }
        const verifier = new FileVerificationService({ adapter })
        if (!ownsCompletion) {
          try {
            verified = await verifier.verify({
              objectContext: adapterContext,
              size: file.size,
              contentType: file.mimeType,
              visibility: file.visibility
            })
          } catch (_) {
            // A previous completion may have stopped after changing the task state.
          }
        }
        if (!verified) {
          try {
            const remoteParts = await adapter.listParts(multipartContext)
            completed = await adapter.completeMultipart(multipartContext, remoteParts)
            await this.taskRepo.update(task.taskId, { confirmedParts: remoteParts, updatedAt: this.clock() })
          } catch (completeError) {
            try {
              verified = await verifier.verify({
                objectContext: adapterContext,
                size: file.size,
                contentType: file.mimeType,
                visibility: file.visibility
              })
            } catch (_) {
              throw completeError
            }
          }
        }
      }
      if (!verified) {
        const verifier = new FileVerificationService({ adapter })
        verified = await verifier.verify({
          objectContext: adapterContext,
          size: file.size,
          contentType: file.mimeType,
          visibility: file.visibility,
          ...(completed && completed.etag ? { etag: completed.etag } : {})
        })
      }
      remoteVerified = true
      const now = this.clock()
      const fileStatus = this.postUploadHooks.length > 0 ? 'processing' : 'available'
      let updatedFile = file
      let claimedFile = false
      if (file.status === 'pending') {
        updatedFile = await this.fileRepo.updateStatus(file.fileId, 'pending', {
          status: fileStatus,
          mimeType: verified.contentType,
          size: verified.size,
          etag: verified.etag,
          completedAt: now,
          updatedAt: now
        })
        claimedFile = Boolean(updatedFile)
        if (!updatedFile) updatedFile = await this.fileRepo.get(file.fileId)
      }
      if (!updatedFile || !['available', 'processing'].includes(updatedFile.status)) {
        throw new Error('File status changed before upload completion was persisted')
      }
      await this._commit(task, file)
      let currentTask = await this.taskRepo.get(taskId)
      if (currentTask && currentTask.status === 'completing') {
        task = await this.taskRepo.updateStatus(taskId, 'completing', {
          status: 'available', completedAt: now, updatedAt: now
        })
        // CAS 输给并发完成方时以重读结果为准,不得对 null 取属性。
        if (!task) task = await this.taskRepo.get(taskId)
      } else {
        task = currentTask
      }
      if (!task || task.status !== 'available') throw stateInvalid()
      if (claimedFile) {
        for (const hook of this.postUploadHooks) await hook({ task: safeTask(task), file: safeFile(updatedFile) })
      }
      return this._taskResult(task, updatedFile)
    } catch (error) {
      const current = await this.taskRepo.get(taskId)
      if (!remoteVerified && ownsCompletion && current && current.status === 'completing') {
        await this._transition(current, 'fail', {
          errorCode: error && error.code ? error.code : 'UPLOAD_VERIFY_FAILED',
          errorMessage: 'Uploaded object verification failed',
          errorRetryable: Boolean(error && error.retryable)
        })
      }
      throw error
    }
  }

  async pauseTask(context, input) {
    return safeTask(await this._transition(await this._ownedTask(context, input), 'pause'))
  }

  async resumeTask(context, input) {
    const task = await this._ownedTask(context, input)
    const event = task.status === 'failed' ? 'retry' : 'resume'
    return safeTask(await this._transition(task, event, {
      retryCount: task.status === 'failed' ? Number(task.retryCount || 0) + 1 : task.retryCount
    }))
  }

  async cancelTask(context, input) {
    const task = await this._ownedTask(context, input)
    if (task.status === 'cancelled') {
      // 上一次取消的远端清理可能未完成:补偿标记还在就接着清,幂等。
      if (task.cleanupPending === true) return safeTask(await this._finishCancelCleanup(task))
      return safeTask(task)
    }
    // 与管理端取消一致:先带补偿标记进入 cancelled,远端中止/配额释放失败时
    // 任务仍被维护任务扫到,不会留下 multipart 孤儿或配额虚占。
    const cancelled = await this._transition(task, 'cancel', { cleanupPending: true })
    return safeTask(await this._finishCancelCleanup(cancelled))
  }

  async _finishCancelCleanup(task) {
    try {
      if (task.multipartUploadId) {
        const file = await this.fileRepo.get(task.fileId)
        const adapter = this._adapter(task)
        if (typeof adapter.abortMultipart === 'function') {
          const ctx = await this._adapterContext(task, file)
          await adapter.abortMultipart({ ...ctx, uploadId: task.multipartUploadId, multipartUploadId: task.multipartUploadId })
        }
      }
      await this._release(task)
    } catch (_) {
      // 取消对调用方已成立(任务已 cancelled);清理失败保留 cleanup_pending,
      // 由维护任务或下一次重入继续补偿。
      return task
    }
    const cleared = await this.taskRepo.updateStatus(task.taskId, 'cancelled', {
      status: 'cancelled', cleanupPending: false, updatedAt: this.clock()
    })
    return cleared || task
  }

  async getTask(context, input) {
    return safeTask(await this._ownedTask(context, input))
  }

  async _createPlanWithFailover(initialTask, file, input) {
    let current = initialTask
    const candidates = Array.isArray(current.providerInstanceIds) && current.providerInstanceIds.length > 0
      ? current.providerInstanceIds
      : [current.providerInstanceId]
    let startIndex = Math.max(0, candidates.indexOf(current.providerInstanceId))
    let lastError
    for (let index = startIndex; index < candidates.length; index += 1) {
      try {
        return await this._createPlanOnProvider(current, file, input)
      } catch (error) {
        lastError = error
        if (!this._isFailoverError(error) || index >= candidates.length - 1) throw error
        const switched = await this._switchToNextProvider(current, file, candidates, index + 1, error)
        current = switched.task
        file = switched.file
        // 原实例的分片会话不能在新实例中复用；切换后从第一个未上传分片重新开始。
        input = { ...(input || {}), completedPartNumbers: [] }
        index = switched.index - 1
      }
    }
    throw lastError || new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
  }

  async _createPlanOnProvider(current, file, input) {
    const adapter = this._adapter(current)
    const adapterContext = await this._adapterContext(current, file)
    if (current.uploadMode === 'simple') {
      return planDto(current, await adapter.createSimplePlan(adapterContext), 'simple', null)
    }

    if (!current.multipartUploadId) {
      const session = await adapter.initMultipart(adapterContext)
      const uploadId = session && (session.uploadId || session.multipartUploadId)
      if (!text(uploadId)) throw invalid('Provider multipart session is invalid')
      current = await this.taskRepo.update(current.taskId, { multipartUploadId: uploadId, updatedAt: this.clock() })
    }
    const completed = new Set(Array.isArray(input && input.completedPartNumbers) ? input.completedPartNumbers : [])
    const missingParts = []
    for (let partNumber = 1; partNumber <= current.totalParts; partNumber += 1) {
      if (completed.has(partNumber)) continue
      const offset = (partNumber - 1) * current.partSize
      missingParts.push({ partNumber, offset, length: Math.min(current.partSize, file.size - offset) })
    }
    const parts = missingParts.slice(0, MAX_PARTS_PER_PLAN)
    const multipartContext = { ...adapterContext, uploadId: current.multipartUploadId, multipartUploadId: current.multipartUploadId }
    const providerPlan = await adapter.createPartPlan(multipartContext, parts)
    return planDto(current, {
      ...providerPlan,
      hasMore: Boolean(providerPlan && providerPlan.hasMore) || missingParts.length > parts.length
    }, 'multipart', current.partSize)
  }

  _isFailoverError(error) {
    return Boolean(error && (
      (error.details && error.details.providerCapacity === true) ||
      error.code === 'STORAGE_UNAVAILABLE' ||
      (error.code === 'NETWORK_ERROR' && error.retryable === true)
    ))
  }

  async _switchToNextProvider(task, file, candidates, startIndex, cause) {
    for (let index = startIndex; index < candidates.length; index += 1) {
      try {
        const nextTask = await this._switchProvider(task, file, candidates[index], cause)
        return {
          task: nextTask,
          file: await this.fileRepo.get(nextTask.fileId),
          index
        }
      } catch (error) {
        // _switchProvider 以原 cause 表示候选实例当前不可用；跳过它继续寻找后续候选。
        // 仓储或状态机错误必须原样抛出，不能伪装成普通实例不可用。
        if (error !== cause) throw error
      }
    }
    throw cause
  }

  async _switchProvider(task, file, providerInstanceId, cause) {
    if (!this.providerRepo || typeof this.providerRepo.getPublished !== 'function') {
      throw cause
    }
    const provider = await this.providerRepo.getPublished(providerInstanceId)
    if (!provider || provider.configStatus !== 'published' || provider.enabled !== true ||
        provider.healthStatus !== 'healthy') {
      throw cause
    }
    if (task.visibility === 'public' && (!text(provider.publicDomain) ||
        !['public', 'public-read'].includes(provider.bucketAccessMode))) throw cause
    if (task.visibility === 'private' && ['public', 'public-read'].includes(provider.bucketAccessMode)) throw cause

    const failoverCleanupItems = Array.isArray(task.failoverCleanupItems)
      ? [...task.failoverCleanupItems]
      : []
    try {
      const oldAdapter = this._adapter(task)
      const oldContext = await this._adapterContext(task, file)
      if (task.multipartUploadId) {
        if (typeof oldAdapter.abortMultipart !== 'function') throw invalid()
        await oldAdapter.abortMultipart({
          ...oldContext,
          uploadId: task.multipartUploadId,
          multipartUploadId: task.multipartUploadId
        })
      } else {
        if (typeof oldAdapter.deleteObject !== 'function') throw invalid()
        // 简单上传收到 429/5xx 时，厂商仍可能已落盘；删除固定 fileId 对象是幂等的。
        await oldAdapter.deleteObject(oldContext)
      }
    } catch (_) {
      failoverCleanupItems.push(this._failoverCleanupItem(task))
    }
    const next = await this.taskRepo.update(task.taskId, {
      providerInstanceId,
      provider: provider.provider,
      bucket: provider.bucket,
      region: provider.region,
      multipartUploadId: '',
      confirmedParts: [],
      providerFailoverCount: Number(task.providerFailoverCount || 0) + 1,
      providerFailoverFrom: task.providerInstanceId,
      providerFailoverErrorCode: text(cause && cause.code) || 'STORAGE_UNAVAILABLE',
      failoverCleanupPending: failoverCleanupItems.length > 0,
      failoverCleanupItems,
      updatedAt: this.clock()
    })
    if (!next) throw stateInvalid()
    await this._syncFileProvider(next, file)
    if (this.auditRepo && typeof this.auditRepo.append === 'function') {
      await this.auditRepo.append({
        actorId: task.userId || task.grantId,
        action: 'upload_provider_failover',
        targetType: 'upload_task',
        targetId: task.taskId,
        providerInstanceId,
        result: 'succeeded',
        errorCode: text(cause && cause.code) || 'STORAGE_UNAVAILABLE',
        createdAt: this.clock()
      })
    }
    return next
  }

  _failoverCleanupItem(task) {
    return {
      providerInstanceId: task.providerInstanceId,
      provider: task.provider,
      bucket: task.bucket,
      region: task.region,
      objectKey: task.objectKey,
      visibility: task.visibility,
      uploadMode: task.uploadMode,
      ...(text(task.multipartUploadId) ? { multipartUploadId: task.multipartUploadId } : {})
    }
  }

  async _syncFileProvider(task, file) {
    if (!file) throw invalid('Upload file is unavailable')
    if (file.providerInstanceId === task.providerInstanceId && file.bucket === task.bucket) return file
    if (!this.fileRepo || typeof this.fileRepo.update !== 'function') {
      throw new StorageError('STORAGE_UNAVAILABLE', 'Storage metadata is temporarily unavailable', true)
    }
    const updated = await this.fileRepo.update(file.fileId, {
      providerInstanceId: task.providerInstanceId,
      bucket: task.bucket,
      updatedAt: this.clock()
    })
    if (!updated) throw new StorageError('STORAGE_UNAVAILABLE', 'Storage metadata is temporarily unavailable', true)
    return updated
  }

  async _ownedTask(context, input) {
    const taskId = text(input && input.taskId)
    if (!taskId) throw invalid('Task id is required')
    const task = await this.taskRepo.get(taskId)
    if (!task) throw denied()
    if (task.userId) {
      let user
      if (task.creationSource === 'admin') {
        if (typeof this.auth.requirePermission !== 'function') throw invalid('Admin upload dependencies are invalid')
        user = await this.auth.requirePermission(context, ADMIN_UPLOAD_PERMISSION)
      } else {
        user = await this.auth.requireUser(context)
      }
      if (userId(user) !== task.userId) throw denied()
      return task
    }
    let grantId = text(context && context.grantId) || text(input && input.grantId)
    if (!grantId && this.grantRepo && typeof this.grantRepo.getByTokenHash === 'function' && text(context && context.token)) {
      const grant = await this.grantRepo.getByTokenHash(crypto.createHash('sha256').update(context.token).digest('base64url'))
      if (grant && ['used', 'claimed'].includes(grant.status) && grant.expiresAt > this.clock()) grantId = grant.grantId
    }
    if (!task.grantId || grantId !== task.grantId) throw denied()
    return task
  }

  async _transition(task, event, patch = {}) {
    const status = transitionTask(task.status, event)
    const updated = await this.taskRepo.updateStatus(task.taskId, task.status, {
      ...patch, status, updatedAt: this.clock()
    })
    if (!updated) throw stateInvalid()
    return updated
  }

  _normalizeFileInput(input) {
    const normalized = {
      scene: text(input && input.scene),
      filename: safeFilename(input && (input.filename || input.originalFilename)),
      mimeType: text(input && input.mimeType).toLowerCase(),
      extension: extension(input && input.extension),
      size: input && input.size,
      idempotencyKey: text(input && input.idempotencyKey)
    }
    if (!normalized.scene || !normalized.mimeType || !normalized.extension ||
        !Number.isSafeInteger(normalized.size) || normalized.size < 0) throw invalid('Upload input is invalid')
    return normalized
  }

  async _resolveProvider(route) {
    if (providerCode(route) && text(route.bucket)) return route
    if (!this.providerRepo || typeof this.providerRepo.getPublished !== 'function') {
      throw invalid('Published provider configuration is unavailable')
    }
    const provider = await this.providerRepo.getPublished(route.providerInstanceId)
    if (!provider || provider.enabled !== true || provider.configStatus !== 'published') {
      throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
    }
    return provider
  }

  _adapter(task) {
    const adapter = this.providerRegistry.get(task.provider)
    if (!adapter) throw new StorageError('STORAGE_UNAVAILABLE', 'Storage is unavailable')
    return adapter
  }

  async _adapterContext(task, file) {
    let providerConfig
    if (this.providerRepo && typeof this.providerRepo.getPublished === 'function') {
      providerConfig = await this.providerRepo.getPublished(task.providerInstanceId)
      if (providerConfig && this.configService && typeof this.configService.decryptPublished === 'function') {
        providerConfig = { ...providerConfig, credentials: await this.configService.decryptPublished(task.providerInstanceId) }
      }
    }
    return {
      taskId: task.taskId,
      fileId: task.fileId,
      userId: task.userId,
      grantId: task.grantId,
      providerInstanceId: task.providerInstanceId,
      provider: task.provider,
      bucket: task.bucket,
      region: task.region,
      objectKey: task.objectKey,
      visibility: task.visibility,
      contentType: file.mimeType,
      size: file.size,
      ...(providerConfig ? { config: providerConfig } : {})
    }
  }

  _grantObjectKey(grant, fileId, ext) {
    const prefix = text(grant.objectKeyPrefix).replace(/^\/+|\/+$/g, '')
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(prefix) || prefix.includes('..')) {
      throw new StorageError('UPLOAD_GRANT_INVALID', 'Upload grant is invalid')
    }
    return `${prefix}/${fileId}.${ext}`
  }

  async _commit(task, file) {
    if (task.userId && task.creationSource !== 'admin' && this.quota) await this.quota.commit({
      userId: task.userId, scene: file.scene, taskId: task.taskId, bytes: file.size
    })
  }

  async _release(task) {
    if (task && task.userId && task.creationSource !== 'admin' && this.quota) {
      const file = task.fileId ? await this.fileRepo.get(task.fileId) : null
      await this.quota.release({
        userId: task.userId,
        scene: file ? file.scene : 'unknown',
        taskId: task.taskId,
        bytes: file ? file.size : 0
      })
    }
  }

  _taskResult(task, file) {
    return { task: safeTask(task), file: safeFile(file) }
  }
}

module.exports = { UploadService, safeTask, safeFile, ADMIN_UPLOAD_PERMISSION }
