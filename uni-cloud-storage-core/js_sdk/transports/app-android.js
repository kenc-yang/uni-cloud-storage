import {
  ERROR_CODES,
  StorageClientError,
  toStorageClientError
} from '../errors.js'

const CAPABILITIES = Object.freeze({
  verified: true,
  persistentResume: true,
  continuesWhenKilled: false,
  supportsSeekableUri: true
})

const NATIVE_ERROR_CODES = new Set(Object.values(ERROR_CODES))

const EVENT_FIELDS = Object.freeze([
  'taskId',
  'requestId',
  'partNumber',
  'uploadedBytes',
  'totalBytes',
  'speedBps',
  'status',
  'safeErrorCode'
])

const REQUEST_FIELDS = Object.freeze([
  'requestId',
  'partNumber',
  'offset',
  'length',
  'method',
  'url',
  'headers',
  'bodyMode',
  'formFields',
  'fileFieldName',
  'expiresAt'
])

function unavailable() {
  throw new StorageClientError(
    ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
    'The Android native upload bridge is unavailable'
  )
}

function nativeTarget(value) {
  const target = value || globalThis.__uniCloudStorageAndroidBridge
  if (!target || typeof target !== 'object') unavailable()
  return target
}

function safeEvent(value) {
  const source = value && typeof value === 'object' ? value : {}
  const event = {}
  for (const field of EVENT_FIELDS) {
    if (source[field] !== undefined) event[field] = source[field]
  }
  return event
}

function safeNativeError(error, taskId) {
  const source = error && typeof error === 'object' ? error : {}
  const candidate = source.safeErrorCode || source.code || source.errCode
  const diagnostic = [source.message, source.errMsg]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase()
  const bridgeUnavailable = /(?:uts|native|plugin|module|bridge).*(?:unavailable|not found|not installed|missing)|(?:unavailable|not found|not installed|missing).*(?:uts|native|plugin|module|bridge)|unicloudstoragecore/.test(diagnostic)
  const code = NATIVE_ERROR_CODES.has(candidate)
    ? candidate
    : (bridgeUnavailable ? ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE : undefined)
  return toStorageClientError({
    code,
    message: code === ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE
      ? 'The Android native upload bridge is unavailable'
      : 'The Android native upload operation failed',
    retryable: source.retryable === true ||
      code === ERROR_CODES.NETWORK_ERROR ||
      code === ERROR_CODES.STORAGE_UNAVAILABLE,
    details: { reason: 'native-call' }
  }, {
    code: ERROR_CODES.NETWORK_ERROR,
    taskId
  })
}

function nativePrimitive(value) {
  const kind = typeof value
  if (kind === 'string' || kind === 'number') return value
  if (!value || kind !== 'object' || Array.isArray(value)) return null
  try {
    const valueOf = value.valueOf
    if (typeof valueOf !== 'function') return null
    const normalized = valueOf.call(value)
    return typeof normalized === 'string' || typeof normalized === 'number'
      ? normalized
      : null
  } catch {
    return null
  }
}

function primitiveText(value) {
  const normalized = nativePrimitive(value)
  return typeof normalized === 'string' ? normalized : ''
}

function nonNegativeInteger(value) {
  const normalized = nativePrimitive(value)
  if (typeof normalized !== 'number' &&
      !(typeof normalized === 'string' && /^\d+$/.test(normalized))) return null
  const numeric = Number(normalized)
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null
}

function invalidSource(reason) {
  return new StorageClientError(
    ERROR_CODES.CONFIG_INVALID,
    'The Android native source metadata is invalid',
    { details: { reason } }
  )
}

function sourceInfo(value) {
  const source = value && typeof value === 'object' ? value : {}
  const size = nonNegativeInteger(source.size)
  const lastModified = nonNegativeInteger(source.lastModified)
  const normalized = {
    source: primitiveText(source.source),
    fileName: primitiveText(source.fileName),
    mimeType: primitiveText(source.mimeType),
    extension: primitiveText(source.extension),
    size,
    lastModified,
    sampleFingerprint: primitiveText(source.sampleFingerprint)
  }
  if (!normalized.source) throw invalidSource('source')
  if (!normalized.fileName) throw invalidSource('fileName')
  if (!normalized.mimeType) throw invalidSource('mimeType')
  if (size === null) throw invalidSource('size')
  if (lastModified === null) throw invalidSource('lastModified')
  if (!normalized.sampleFingerprint) throw invalidSource('sampleFingerprint')
  return normalized
}

function invokeNative(target, method, args = [], { onProgress, taskId } = {}) {
  if (!target || typeof target[method] !== 'function') unavailable()
  return new Promise((resolve, reject) => {
    let settled = false
    const succeed = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(safeNativeError(error, taskId))
    }
    const progress = (value) => {
      if (settled || typeof onProgress !== 'function') return
      onProgress(safeEvent(value))
    }
    const callbacks = {
      success: succeed,
      fail,
      progress,
      onSuccess: succeed,
      onError: fail,
      onProgress: progress
    }
    try {
      const returned = target[method](...args, callbacks)
      if (returned && typeof returned.then === 'function') {
        returned.then(succeed, fail)
      }
    } catch (error) {
      fail(error)
    }
  })
}

function sourceReference(source) {
  if (typeof source === 'string' && source) return source
  if (source && typeof source === 'object') {
    const value = source.uri || source.path || source.tempFilePath || source.filePath
    if (typeof value === 'string' && value) return value
  }
  throw new StorageClientError(
    ERROR_CODES.LOCAL_FILE_MISSING,
    'The Android local file source is missing'
  )
}

function transferInput(input) {
  if (!input || typeof input !== 'object' ||
      typeof input.taskId !== 'string' ||
      !Array.isArray(input.requests) ||
      !Number.isSafeInteger(input.expectedSize) || input.expectedSize < 0 ||
      !Number.isSafeInteger(input.expectedLastModified) || input.expectedLastModified < 0 ||
      typeof input.expectedSampleFingerprint !== 'string' ||
      input.expectedSampleFingerprint.length === 0) {
    throw new StorageClientError(
      ERROR_CODES.CONFIG_INVALID,
      'The Android transfer batch input is invalid',
      { details: { reason: 'transfer-input' } }
    )
  }
  return {
    taskId: input.taskId,
    source: sourceReference(input.source),
    networkPolicy: input.networkPolicy === 'wifi-only' ? 'wifi-only' : 'any',
    maxConcurrency: Number.isSafeInteger(input.maxConcurrency) && input.maxConcurrency > 0
      ? Math.min(input.maxConcurrency, 32)
      : 3,
    expectedSize: input.expectedSize,
    expectedLastModified: input.expectedLastModified,
    expectedSampleFingerprint: input.expectedSampleFingerprint,
    requests: input.requests.map((request) => {
      const safe = {}
      for (const field of REQUEST_FIELDS) safe[field] = request[field]
      return safe
    })
  }
}

function transferResults(value, taskId) {
  if (!Array.isArray(value)) return []
  return value.map((item) => ({
    requestId: typeof item.requestId === 'string' ? item.requestId : '',
    partNumber: Number.isSafeInteger(item.partNumber) ? item.partNumber : null,
    success: item.success !== false,
    ...(item.success === false
      ? { error: safeNativeError(item, taskId) }
      : {})
  }))
}

export function createAppAndroidTransport({
  nativeModule,
  bridge
} = {}) {
  const configured = nativeModule || bridge

  function target() {
    return nativeTarget(configured)
  }

  return Object.freeze({
    getCapabilities() {
      return CAPABILITIES
    },

    async inspectSource(source) {
      let value
      try {
        value = await invokeNative(target(), 'inspectSource', [sourceReference(source)])
      } catch (error) {
        const normalized = toStorageClientError(error)
        throw new StorageClientError(normalized.code, normalized.message, {
          retryable: normalized.retryable,
          taskId: normalized.taskId,
          details: { reason: 'native-call' }
        })
      }
      return sourceInfo(value)
    },

    async transferBatch(input, callbacks = {}) {
      const normalized = transferInput(input)
      const value = await invokeNative(target(), 'transferBatch', [normalized], {
        taskId: normalized.taskId,
        onProgress(event) {
          if (typeof callbacks.onProgress === 'function') callbacks.onProgress(event)
          if (typeof callbacks.onStatus === 'function' && event.status) {
            callbacks.onStatus({ taskId: normalized.taskId, status: event.status })
          }
          if (event.safeErrorCode && typeof callbacks.onError === 'function') {
            callbacks.onError(safeNativeError(event, normalized.taskId))
          }
        }
      })
      return transferResults(value, normalized.taskId)
    },

    async pause(taskId) {
      await invokeNative(target(), 'pause', [taskId], { taskId })
    },

    async cancel(taskId) {
      await invokeNative(target(), 'cancel', [taskId], { taskId })
    }
  })
}

export { CAPABILITIES as ANDROID_CAPABILITIES, EVENT_FIELDS as ANDROID_EVENT_FIELDS }
