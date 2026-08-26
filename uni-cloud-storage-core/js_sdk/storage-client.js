import { validateUploadPlan } from './protocol.js'
import {
  ERROR_CODES,
  StorageClientError,
  toStorageClientError
} from './errors.js'
import { UploadTaskController } from './task-controller.js'
import { normalizeCapabilities } from './capabilities.js'
import {
  assertTaskStore,
  sanitizeTaskRecord
} from './task-store/task-store.js'

const SIGNATURE_REFRESH_WINDOW_MS = 30 * 1000
const PROGRESS_EMIT_INTERVAL_MS = 250
const MAX_STALE_PLAN_REPLANS = 2
const MAX_PROVIDER_FAILURE_REPLANS = 3
// 签名过期在各平台传输层的可能表现;本地致命错误(文件丢失/被改)不在此列,
// 刷新计划解决不了它们。
const SIGNATURE_STALE_ERROR_CODES = new Set([
  ERROR_CODES.NETWORK_ERROR,
  ERROR_CODES.PERMISSION_DENIED,
  ERROR_CODES.STORAGE_UNAVAILABLE
])
const TERMINAL_STATES = new Set(['available', 'cancelled', 'expired'])
const TRANSIENT_FAILURE_CODES = new Set([
  ERROR_CODES.NETWORK_ERROR,
  ERROR_CODES.STORAGE_UNAVAILABLE,
  ERROR_CODES.RATE_LIMITED,
  ERROR_CODES.TOO_MANY_ACTIVE_TASKS
])
const SAFE_DIAGNOSTIC_STAGES = new Set([
  'source-inspect',
  'source-normalize',
  'cloud-task-create',
  'cloud-task-response',
  'local-task-persist',
  'cloud-plan-get',
  'android-transfer-input',
  'android-transfer-native',
  'upload-transfer',
  'upload-plan-validate'
])
const SAFE_DIAGNOSTIC_REASONS = new Set([
  'source',
  'fileName',
  'mimeType',
  'size',
  'lastModified',
  'sampleFingerprint',
  'native-call',
  'transfer-input',
  'plan-shape',
  'task-identity',
  'request-shape',
  'number-type',
  'request-security',
  'plan-expired'
])

const TASK_FIELDS = Object.freeze([
  'taskId',
  'fileId',
  'scene',
  'status',
  'uploadMode',
  'partSize',
  'maxConcurrency',
  'totalParts',
  'errorCode',
  'errorMessage',
  'errorRetryable',
  'retryCount',
  'expiresAt',
  'createdAt',
  'updatedAt'
])

const FILE_FIELDS = Object.freeze([
  'fileId',
  'scene',
  'originalFilename',
  'mimeType',
  'extension',
  'size',
  'visibility',
  'status',
  'createdAt',
  'completedAt'
])

function invalid(message) {
  return new StorageClientError(ERROR_CODES.CONFIG_INVALID, message)
}

function stagedError(error, stage) {
  const normalized = toStorageClientError(error)
  const safeStage = SAFE_DIAGNOSTIC_STAGES.has(stage) ? stage : ''
  const reason = normalized.details && SAFE_DIAGNOSTIC_REASONS.has(normalized.details.reason)
    ? normalized.details.reason
    : ''
  return new StorageClientError(normalized.code, normalized.message, {
    retryable: normalized.retryable,
    taskId: normalized.taskId,
    details: { ...(safeStage ? { stage: safeStage } : {}), ...(reason ? { reason } : {}) }
  })
}

function transferError(error, taskId) {
  const normalized = toStorageClientError(error, {
    code: ERROR_CODES.NETWORK_ERROR,
    taskId
  })
  const reason = normalized.details && normalized.details.reason
  const stage = reason === 'transfer-input'
    ? 'android-transfer-input'
    : (reason === 'native-call' ? 'android-transfer-native' : 'upload-transfer')
  return stagedError(normalized, stage)
}

async function atStage(stage, operation) {
  try {
    return await operation()
  } catch (error) {
    throw stagedError(error, stage)
  }
}

function atSyncStage(stage, operation) {
  try {
    return operation()
  } catch (error) {
    throw stagedError(error, stage)
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function safeTask(value) {
  const source = value && value.task ? value.task : value
  if (!source || typeof source !== 'object') return null
  const task = {}
  for (const field of TASK_FIELDS) {
    if (source[field] !== undefined) task[field] = source[field]
  }
  if (!text(task.taskId)) return null
  const confirmed = Array.isArray(source.confirmedPartNumbers)
    ? source.confirmedPartNumbers
    : (Array.isArray(source.confirmedParts)
        ? source.confirmedParts.map((part) => part && (part.partNumber || part.part_number))
        : [])
  task.confirmedPartNumbers = uniquePartNumbers(confirmed)
  task.maxConcurrency = Number.isSafeInteger(source.maxConcurrency) &&
    source.maxConcurrency >= 1 && source.maxConcurrency <= 32
    ? source.maxConcurrency
    : 1
  return task
}

function safeFile(value, taskId) {
  const source = value && value.file ? value.file : value
  if (!source || typeof source !== 'object' || !text(source.fileId)) return null
  const file = {}
  for (const field of FILE_FIELDS) {
    if (source[field] !== undefined) file[field] = source[field]
  }
  if (text(taskId)) file.taskId = taskId
  return file
}

function uniquePartNumbers(values) {
  if (!Array.isArray(values)) return []
  return [...new Set(values.filter((value) =>
    Number.isSafeInteger(value) && value >= 1 && value <= 10000
  ))].sort((a, b) => a - b)
}

function assertRemote(remote) {
  const methods = [
    'createUploadTask',
    'createAdminUploadTask',
    'createGrantUploadTask',
    'getUploadPlan',
    'completeUpload',
    'pauseTask',
    'resumeTask',
    'cancelTask',
    'getTask',
    'getFile',
    'getAccessUrl',
    'deleteFile'
  ]
  if (!remote || methods.some((method) => typeof remote[method] !== 'function')) {
    throw invalid('Storage remote dependency is invalid')
  }
  return remote
}

function assertTransport(transport) {
  const methods = ['getCapabilities', 'inspectSource', 'transferBatch', 'pause', 'cancel']
  if (!transport || methods.some((method) => typeof transport[method] !== 'function')) {
    throw invalid('Storage transport dependency is invalid')
  }
  return transport
}

function extensionOf(fileName) {
  const match = text(fileName).toLowerCase().match(/\.([a-z0-9]+)$/)
  return match ? match[1] : ''
}

function taskInput(options, info, clock) {
  const fileName = text(options.fileName) || text(info.fileName) || text(info.name)
  const mimeType = text(options.mimeType) || text(info.mimeType)
  const extension = text(info.extension) || extensionOf(fileName)
  if (!fileName || !mimeType || !extension ||
      !Number.isSafeInteger(info.size) || info.size < 0) {
    throw invalid('Local upload source metadata is invalid')
  }
  return {
    scene: text(options.scene),
    filename: fileName,
    mimeType,
    extension,
    size: info.size,
    idempotencyKey: text(options.idempotencyKey) ||
      `client-${clock()}-${Math.random().toString(36).slice(2, 14)}`
  }
}

function localSource(options, info) {
  const source = typeof info.source === 'string'
    ? info.source
    : (typeof options.source === 'string' ? options.source : undefined)
  return source && !/^https?:\/\//i.test(source) ? source : undefined
}

class StorageClient {
  constructor({ remote, transport, taskStore, clock = Date.now } = {}) {
    if (typeof clock !== 'function') throw invalid('Storage client clock is invalid')
    this.remote = assertRemote(remote)
    this.transport = assertTransport(transport)
    this.taskStore = assertTaskStore(taskStore)
    this.clock = clock
    this._controllers = new Map()
    this._drives = new Map()
    this._runtimeSources = new Map()
    this._grantTokens = new Map()
    this._paused = new Set()
    this._cancelled = new Set()
    this._failureCancels = new Map()
    this._progressMeta = new Map()
  }

  async upload(options) {
    return this._createUpload(options, false, 'createUploadTask')
  }

  async uploadAsAdmin(options) {
    return this._createUpload(options, false, 'createAdminUploadTask')
  }

  async uploadWithGrant(options) {
    if (!text(options && options.grantToken)) throw invalid('Upload grant token is required')
    return this._createUpload(options, true, 'createGrantUploadTask')
  }

  async _createUpload(options, grantUpload, createMethod) {
    if (!options || typeof options !== 'object' || options.source === undefined || !text(options.scene)) {
      throw invalid('Upload options are invalid')
    }
    const info = await atStage(
      'source-inspect',
      () => this.transport.inspectSource(options.source)
    )
    const input = atSyncStage(
      'source-normalize',
      () => taskInput(options, info, this.clock)
    )
    if (grantUpload) input.grantToken = options.grantToken
    const created = await atStage('cloud-task-create', () => this.remote[createMethod](input))
    const task = safeTask(created)
    if (!task || !text(task.fileId)) {
      throw stagedError(invalid('Storage server returned an invalid task'), 'cloud-task-response')
    }

    const record = await atStage('local-task-persist', () => this._persist({
      taskId: task.taskId,
      fileId: task.fileId,
      scene: input.scene,
      source: localSource(options, info),
      fileName: input.filename,
      mimeType: input.mimeType,
      extension: input.extension,
      size: input.size,
      lastModified: info.lastModified,
      sampleFingerprint: info.sampleFingerprint,
      networkPolicy: options.networkPolicy === 'wifi-only' ? 'wifi-only' : 'any',
      status: task.status || 'authorized',
      uploadMode: task.uploadMode,
      partSize: task.partSize,
      maxConcurrency: task.maxConcurrency,
      totalParts: task.totalParts,
      completedPartNumbers: task.confirmedPartNumbers,
      retryCount: task.retryCount,
      expiresAt: task.expiresAt,
      createdAt: task.createdAt || this.clock(),
      updatedAt: task.updatedAt || this.clock()
    }))
    this._runtimeSources.set(task.taskId, options.source)
    if (grantUpload) this._grantTokens.set(task.taskId, options.grantToken)
    const controller = this._controller(task.taskId)
    this._attachOptionListeners(controller, options)
    let uploadPlan
    try {
      uploadPlan = await atStage('cloud-plan-get', () => this._getPlan(record))
    } catch (error) {
      await this._cancelAfterFailure(record, error)
      throw error
    }
    this._startDrive(controller, record, uploadPlan)
    return controller
  }

  async pause(taskId) {
    const record = await this._requireRecord(taskId)
    let remoteTask = null
    try {
      remoteTask = await this._remoteControl('pauseTask', record)
    } catch (error) {
      const normalized = toStorageClientError(error, { taskId })
      // 云端不可达(网络类错误)也必须停住本地传输并本地记 paused;
      // 恢复时以服务端权威状态对账。非网络类错误原样抛出。
      if (!normalized.retryable && !TRANSIENT_FAILURE_CODES.has(normalized.code)) throw normalized
    }
    const updated = remoteTask
      ? await this._persist({ ...record, ...remoteTask, status: remoteTask.status || 'paused' })
      : await this._persist({ ...record, status: 'paused', updatedAt: this.clock() })
    if (remoteTask && TERMINAL_STATES.has(remoteTask.status)) {
      const controller = this._controllers.get(taskId)
      if (controller) await this._settleTerminal(controller, updated, remoteTask)
      return
    }
    this._paused.add(taskId)
    await this.transport.pause(taskId)
    this._progressMeta.delete(taskId)
  }

  async resume(taskId) {
    let record = await this._requireRecord(taskId)
    const controller = this._controller(taskId)
    let remoteTask
    try {
      remoteTask = safeTask(await this.remote.resumeTask(this._taskCall(record)))
    } catch (error) {
      const normalized = toStorageClientError(error, { taskId })
      if (normalized.code !== ERROR_CODES.TASK_STATE_INVALID) throw normalized
      remoteTask = safeTask(await this.remote.getTask(this._taskCall(record)))
    }
    if (remoteTask) {
      record = await this._persist({ ...record, ...remoteTask })
      if (await this._settleTerminal(controller, record, remoteTask)) return controller
    }
    const existingDrive = this._drives.get(taskId)
    if (existingDrive) await existingDrive.catch(() => {})
    this._paused.delete(taskId)
    this._cancelled.delete(taskId)
    record = await this._persist({ ...record, status: 'uploading', updatedAt: this.clock() })
    const uploadPlan = await this._getPlan(record)
    this._startDrive(controller, record, uploadPlan)
    return controller
  }

  async cancel(taskId) {
    const record = await this._requireRecord(taskId)
    let remoteTask = null
    try {
      remoteTask = await this._remoteControl('cancelTask', record)
    } catch (error) {
      const normalized = toStorageClientError(error, { taskId })
      // 离线取消:本地先中止并清理;服务端任务由过期与维护清理兜底。
      if (!normalized.retryable && !TRANSIENT_FAILURE_CODES.has(normalized.code)) throw normalized
    }
    if (remoteTask && remoteTask.status === 'available') {
      const updated = await this._persist({ ...record, ...remoteTask })
      const controller = this._controllers.get(taskId)
      if (controller) await this._settleTerminal(controller, updated, remoteTask)
      return
    }
    this._cancelled.add(taskId)
    try {
      await this.transport.cancel(taskId)
    } finally {
      await this.taskStore.deleteTask(taskId)
      this._runtimeSources.delete(taskId)
      this._grantTokens.delete(taskId)
      this._progressMeta.delete(taskId)
      const controller = this._controllers.get(taskId)
      if (controller && (!remoteTask || remoteTask.status !== 'available')) {
        controller._fail(new StorageClientError(
          ERROR_CODES.TASK_STATE_INVALID,
          'Upload task was cancelled',
          { taskId }
        ))
      }
      this._controllers.delete(taskId)
    }
  }

  async getTask(taskId) {
    const record = await this._requireRecord(taskId)
    const task = safeTask(await this.remote.getTask(this._taskCall(record)))
    if (!task) throw invalid('Storage server returned an invalid task')
    const merged = safeTask({ ...record, ...task })
    await this._persist({ ...record, ...merged })
    return merged
  }

  async listTasks(filter = {}) {
    return this.taskStore.listTasks(filter)
  }

  async getFile(fileId) {
    if (!text(fileId)) throw invalid('File id is required')
    const file = safeFile(await this.remote.getFile({ fileId }))
    if (!file) throw invalid('Storage server returned an invalid file')
    return file
  }

  async getAccessUrl(fileId, options = {}) {
    if (!text(fileId)) throw invalid('File id is required')
    return this.remote.getAccessUrl({
      fileId,
      ...(options.expiresIn !== undefined ? { expiresIn: options.expiresIn } : {}),
      ...(options.imageStyle !== undefined ? { imageStyle: options.imageStyle } : {})
    })
  }

  async getAccessUrls(fileIds, options = {}) {
    if (!Array.isArray(fileIds) || fileIds.length === 0 ||
        fileIds.some((value) => !text(value))) {
      throw invalid('File ids are required')
    }
    if (typeof this.remote.getAccessUrls !== 'function') {
      throw new StorageClientError(
        ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
        'The storage cloud object does not support batch access URLs; redeploy the core module'
      )
    }
    return this.remote.getAccessUrls({
      fileIds,
      ...(options.expiresIn !== undefined ? { expiresIn: options.expiresIn } : {}),
      ...(options.imageStyle !== undefined ? { imageStyle: options.imageStyle } : {})
    })
  }

  async deleteFile(fileId) {
    if (!text(fileId)) throw invalid('File id is required')
    await this.remote.deleteFile({ fileId })
  }

  getCapabilities() {
    return normalizeCapabilities(this.transport.getCapabilities())
  }

  _controller(taskId) {
    const active = this._controllers.get(taskId)
    if (active) return active
    const controller = new UploadTaskController({
      taskId,
      driver: {
        pause: () => this.pause(taskId),
        resume: () => this.resume(taskId),
        cancel: () => this.cancel(taskId)
      }
    })
    this._controllers.set(taskId, controller)
    return controller
  }

  _attachOptionListeners(controller, options) {
    if (typeof options.onProgress === 'function') controller.on('progress', options.onProgress)
    if (typeof options.onStatus === 'function') controller.on('status', options.onStatus)
    if (typeof options.onError === 'function') controller.on('error', options.onError)
  }

  _startDrive(controller, record, uploadPlan) {
    if (this._drives.has(record.taskId)) return this._drives.get(record.taskId)
    const drive = this._drive(controller, record, uploadPlan)
      .catch((error) => this._handleDriveError(controller, record, error))
      .finally(() => {
        if (this._drives.get(record.taskId) === drive) this._drives.delete(record.taskId)
      })
    this._drives.set(record.taskId, drive)
    return drive
  }

  async _drive(controller, initialRecord, initialPlan) {
    let record = initialRecord
    let uploadPlan = initialPlan
    let staleReplans = 0
    let providerFailureReplans = 0
    while (!this._paused.has(record.taskId) && !this._cancelled.has(record.taskId)) {
      uploadPlan = this._validatePlan(uploadPlan, record)
      if (this._needsSignatureRefresh(uploadPlan)) {
        uploadPlan = await this._getPlan(record)
        uploadPlan = this._validatePlan(uploadPlan, record)
        if (this._needsSignatureRefresh(uploadPlan)) {
          throw new StorageClientError(
            ERROR_CODES.STORAGE_UNAVAILABLE,
            'Storage server did not provide a sufficiently fresh upload signature',
            { retryable: true, taskId: record.taskId }
          )
        }
      }

      if (uploadPlan.requests.length === 0) {
        if (uploadPlan.hasMore) {
          uploadPlan = await this._getPlan(record)
          continue
        }
        await this._complete(controller, record)
        return
      }

      controller._emit('status', { taskId: record.taskId, status: 'uploading' })
      const source = this._runtimeSources.has(record.taskId)
        ? this._runtimeSources.get(record.taskId)
        : record.source
      if (source === undefined) {
        throw new StorageClientError(
          ERROR_CODES.LOCAL_FILE_MISSING,
          'Local upload source is unavailable',
          { taskId: record.taskId }
        )
      }
      let results
      try {
        results = await this.transport.transferBatch({
          taskId: record.taskId,
          source,
          expectedSize: record.size,
          expectedLastModified: record.lastModified,
          expectedSampleFingerprint: record.sampleFingerprint,
          requests: uploadPlan.requests,
          maxConcurrency: uploadPlan.maxConcurrency,
          networkPolicy: record.networkPolicy
        }, {
          onProgress: (event) => this._emitProgress(controller, record.taskId, event),
          onStatus: (event) => controller._emit('status', {
            ...event,
            taskId: record.taskId
          }),
          onError: (error) => controller._emit(
            'error',
            transferError(error, record.taskId)
          )
        })
      } catch (error) {
        if (this._shouldReplanAfterProviderFailure(error, providerFailureReplans)) {
          providerFailureReplans += 1
          uploadPlan = await this._getPlan(record, error)
          continue
        }
        // 签名过期承诺由 SDK 自动刷新(api-reference §错误处理):批内跨过过期点的
        // 失败按过期计划反应式重取,不冒错给业务。
        if (this._shouldReplanAfterFailure(uploadPlan, error, staleReplans)) {
          staleReplans += 1
          uploadPlan = await this._getPlan(record)
          continue
        }
        throw transferError(error, record.taskId)
      }
      if (this._paused.has(record.taskId) || this._cancelled.has(record.taskId)) return
      let completed
      try {
        completed = this._completedParts(uploadPlan.requests, results, record.taskId)
      } catch (error) {
        if (this._shouldReplanAfterProviderFailure(error, providerFailureReplans)) {
          providerFailureReplans += 1
          uploadPlan = await this._getPlan(record, error)
          continue
        }
        if (this._shouldReplanAfterFailure(uploadPlan, error, staleReplans)) {
          staleReplans += 1
          uploadPlan = await this._getPlan(record)
          continue
        }
        throw error
      }
      staleReplans = 0
      providerFailureReplans = 0
      record = await this._persist({
        ...record,
        status: 'uploading',
        completedPartNumbers: uniquePartNumbers([
          ...(record.completedPartNumbers || []),
          ...completed
        ]),
        updatedAt: this.clock()
      })

      if (uploadPlan.mode === 'simple') {
        await this._getPlan(record)
        await this._complete(controller, record)
        return
      }
      uploadPlan = await this._getPlan(record)
    }
  }

  _completedParts(requests, results, taskId) {
    if (!Array.isArray(results)) {
      throw new StorageClientError(
        ERROR_CODES.NETWORK_ERROR,
        'Upload transport returned an invalid result',
        { retryable: true, taskId }
      )
    }
    const byRequest = new Map(results.map((result) => [result && result.requestId, result]))
    const completed = []
    for (const request of requests) {
      const result = byRequest.get(request.requestId)
      if (!result || result.success === false) {
        throw toStorageClientError(result && result.error, {
          code: ERROR_CODES.NETWORK_ERROR,
          retryable: true,
          taskId
        })
      }
      const partNumber = Number.isSafeInteger(result.partNumber)
        ? result.partNumber
        : request.partNumber
      if (Number.isSafeInteger(partNumber)) completed.push(partNumber)
    }
    return completed
  }

  async _complete(controller, record) {
    const completed = await this.remote.completeUpload(this._taskCall(record))
    const task = safeTask(completed) || { taskId: record.taskId, status: 'available' }
    let file = safeFile(completed, record.taskId)
    if (!file) file = safeFile(await this.remote.getFile({ fileId: record.fileId }), record.taskId)
    if (!file) throw invalid('Storage server returned an invalid completed file')
    await this._persist({
      ...record,
      ...task,
      status: task.status || 'available',
      updatedAt: task.updatedAt || this.clock()
    })
    this._runtimeSources.delete(record.taskId)
    this._grantTokens.delete(record.taskId)
    this._progressMeta.delete(record.taskId)
    controller._complete(file)
    this._controllers.delete(record.taskId)
  }

  async _settleTerminal(controller, record, task) {
    if (!TERMINAL_STATES.has(task.status)) return false
    this._progressMeta.delete(record.taskId)
    if (task.status === 'available') {
      const file = safeFile(await this.remote.getFile({ fileId: record.fileId }), record.taskId)
      if (!file) throw invalid('Storage server returned an invalid completed file')
      controller._complete(file)
      this._controllers.delete(record.taskId)
      return true
    }
    controller._fail(new StorageClientError(
      task.status === 'expired' ? ERROR_CODES.TASK_EXPIRED : ERROR_CODES.TASK_STATE_INVALID,
      task.status === 'expired' ? 'Upload task has expired' : 'Upload task is cancelled',
      { taskId: record.taskId }
    ))
    this._controllers.delete(record.taskId)
    return true
  }

  async _handleDriveError(controller, record, error) {
    if (this._paused.has(record.taskId) || this._cancelled.has(record.taskId)) return
    const normalized = toStorageClientError(error, {
      code: ERROR_CODES.NETWORK_ERROR,
      taskId: record.taskId
    })
    if (normalized.retryable || normalized.code === ERROR_CODES.NETWORK_ERROR) {
      await this._persist({
        ...record,
        status: 'waiting_network',
        errorCode: normalized.code,
        errorRetryable: true,
        updatedAt: this.clock()
      })
      controller._emit('error', normalized)
      controller._emit('status', { taskId: record.taskId, status: 'waiting_network' })
      return
    }
    await this._cancelAfterFailure(record, normalized)
    await this._persist({
      ...record,
      status: 'failed',
      errorCode: normalized.code,
      errorRetryable: normalized.retryable,
      updatedAt: this.clock()
    })
    this._progressMeta.delete(record.taskId)
    controller._fail(normalized)
  }

  async _cancelAfterFailure(record, error) {
    const normalized = toStorageClientError(error, { taskId: record.taskId })
    if (normalized.retryable || TRANSIENT_FAILURE_CODES.has(normalized.code) ||
        this._paused.has(record.taskId) || this._cancelled.has(record.taskId)) return
    let cleanup = this._failureCancels.get(record.taskId)
    if (!cleanup) {
      cleanup = Promise.resolve()
        .then(() => this.remote.cancelTask(this._taskCall(record)))
        .catch(() => undefined)
      this._failureCancels.set(record.taskId, cleanup)
    }
    await cleanup
  }

  async _getPlan(record, providerError) {
    const statusCode = Number(providerError && providerError.details && providerError.details.statusCode)
    const providerFailureCode = Number.isFinite(statusCode) && (statusCode === 429 || statusCode >= 500)
      ? ERROR_CODES.STORAGE_UNAVAILABLE
      : undefined
    return this.remote.getUploadPlan(this._taskCall(record, {
      completedPartNumbers: uniquePartNumbers(record.completedPartNumbers),
      ...(providerFailureCode ? { providerFailureCode } : {})
    }))
  }

  _validatePlan(uploadPlan, record) {
    return atSyncStage('upload-plan-validate', () => {
      const normalized = validateUploadPlan(uploadPlan, { now: this.clock() })
      if (normalized.taskId !== record.taskId || normalized.fileId !== record.fileId) {
        throw new StorageClientError(
          ERROR_CODES.CONFIG_INVALID,
          'Upload plan does not belong to the local task',
          { details: { reason: 'task-identity' } }
        )
      }
      return normalized
    })
  }

  _needsSignatureRefresh(uploadPlan) {
    const earliest = Math.min(
      uploadPlan.expiresAt,
      ...uploadPlan.requests.map((request) => request.expiresAt)
    )
    return earliest - this.clock() < SIGNATURE_REFRESH_WINDOW_MS
  }

  _shouldReplanAfterFailure(uploadPlan, error, staleReplans) {
    if (staleReplans >= MAX_STALE_PLAN_REPLANS) return false
    if (!this._needsSignatureRefresh(uploadPlan)) return false
    return SIGNATURE_STALE_ERROR_CODES.has(toStorageClientError(error).code)
  }

  _shouldReplanAfterProviderFailure(error, attempts) {
    if (attempts >= MAX_PROVIDER_FAILURE_REPLANS) return false
    const normalized = toStorageClientError(error)
    const statusCode = Number(normalized.details && normalized.details.statusCode)
    return Number.isFinite(statusCode) && (statusCode === 429 || statusCode >= 500)
  }

  _emitProgress(controller, taskId, event) {
    const source = event && typeof event === 'object' ? event : {}
    const now = this.clock()
    let meta = this._progressMeta.get(taskId)
    if (!meta) {
      meta = {}
      this._progressMeta.set(taskId, meta)
    }
    const uploadedBytes = Number.isSafeInteger(source.uploadedBytes) ? source.uploadedBytes : null
    const totalBytes = Number.isSafeInteger(source.totalBytes) ? source.totalBytes : null
    const enriched = {
      ...source,
      taskId,
      status: 'uploading',
      canPause: true,
      canResume: false,
      canRetry: false
    }
    if (!Number.isFinite(enriched.percent) && uploadedBytes !== null && totalBytes !== null) {
      enriched.percent = totalBytes === 0
        ? 100
        : Math.min(100, Math.round(uploadedBytes * 100 / totalBytes))
    }
    if (enriched.speedBps === undefined && uploadedBytes !== null &&
        Number.isSafeInteger(meta.sampleBytes) && Number.isSafeInteger(meta.sampleAt) &&
        now > meta.sampleAt && uploadedBytes >= meta.sampleBytes) {
      const speedBps = Math.round((uploadedBytes - meta.sampleBytes) * 1000 / (now - meta.sampleAt))
      enriched.speedBps = speedBps
      if (enriched.estimatedRemainingMs === undefined && totalBytes !== null && speedBps > 0) {
        enriched.estimatedRemainingMs = Math.round(
          Math.max(0, totalBytes - uploadedBytes) * 1000 / speedBps
        )
      }
    }
    if (uploadedBytes !== null) {
      meta.sampleBytes = uploadedBytes
      meta.sampleAt = now
    }
    // 限频吸收窗口内的中间事件;末事件(上传完毕)必须送达,否则 UI 停在中间百分比。
    const finalEvent = uploadedBytes !== null && totalBytes !== null && uploadedBytes >= totalBytes
    if (!finalEvent && meta.lastEmitAt !== undefined &&
        now - meta.lastEmitAt < PROGRESS_EMIT_INTERVAL_MS) {
      return
    }
    meta.lastEmitAt = now
    controller._emit('progress', enriched)
  }

  _taskCall(record, extra = {}) {
    const grantToken = this._grantTokens.get(record.taskId)
    return {
      taskId: record.taskId,
      ...extra,
      ...(grantToken ? { grantToken } : {})
    }
  }

  async _remoteControl(method, record) {
    try {
      return safeTask(await this.remote[method](this._taskCall(record)))
    } catch (error) {
      const normalized = toStorageClientError(error, { taskId: record.taskId })
      if (normalized.code !== ERROR_CODES.TASK_STATE_INVALID) throw normalized
      const authoritative = safeTask(await this.remote.getTask(this._taskCall(record)))
      if (authoritative && TERMINAL_STATES.has(authoritative.status)) return authoritative
      throw normalized
    }
  }

  async _persist(record) {
    return this.taskStore.updateTask(sanitizeTaskRecord(record))
  }

  async _requireRecord(taskId) {
    if (!text(taskId)) throw invalid('Task id is required')
    const record = await this.taskStore.getTask(taskId)
    if (!record) throw new StorageClientError(
      ERROR_CODES.TASK_STATE_INVALID,
      'Local upload task was not found',
      { taskId }
    )
    return record
  }
}

export function createStorageClient(options) {
  return new StorageClient(options)
}

export {
  SIGNATURE_REFRESH_WINDOW_MS,
  StorageClient,
  safeFile,
  safeTask
}
