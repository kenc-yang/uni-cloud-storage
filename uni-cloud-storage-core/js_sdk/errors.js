export const ERROR_CODES = Object.freeze({
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  UPLOAD_GRANT_INVALID: 'UPLOAD_GRANT_INVALID',
  ROUTE_NOT_FOUND: 'ROUTE_NOT_FOUND',
  FILE_TYPE_NOT_ALLOWED: 'FILE_TYPE_NOT_ALLOWED',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  TOO_MANY_ACTIVE_TASKS: 'TOO_MANY_ACTIVE_TASKS',
  RATE_LIMITED: 'RATE_LIMITED',
  STORAGE_UNAVAILABLE: 'STORAGE_UNAVAILABLE',
  NETWORK_ERROR: 'NETWORK_ERROR',
  TASK_EXPIRED: 'TASK_EXPIRED',
  LOCAL_FILE_MISSING: 'LOCAL_FILE_MISSING',
  LOCAL_FILE_CHANGED: 'LOCAL_FILE_CHANGED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  UPLOAD_VERIFY_FAILED: 'UPLOAD_VERIFY_FAILED',
  CONFIG_INVALID: 'CONFIG_INVALID',
  TASK_STATE_INVALID: 'TASK_STATE_INVALID',
  PLATFORM_CAPABILITY_UNAVAILABLE: 'PLATFORM_CAPABILITY_UNAVAILABLE'
})

const ERROR_CODE_SET = new Set(Object.values(ERROR_CODES))

function normalizeOptions(options, details) {
  if (typeof options === 'boolean') return { retryable: options, details }
  return options && typeof options === 'object' && !Array.isArray(options) ? options : {}
}

export class StorageClientError extends Error {
  constructor(code, message, options = {}, legacyDetails) {
    if (!ERROR_CODE_SET.has(code)) throw new TypeError(`Unsupported storage error code: ${String(code)}`)
    const normalized = normalizeOptions(options, legacyDetails)
    super(typeof message === 'string' && message ? message : 'Storage client operation failed')
    this.name = 'StorageClientError'
    this.code = code
    this.retryable = normalized.retryable === true
    this.taskId = typeof normalized.taskId === 'string' && normalized.taskId
      ? normalized.taskId
      : undefined
    Object.defineProperty(this, 'details', {
      value: normalized.details,
      enumerable: false,
      writable: false,
      configurable: false
    })
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      taskId: this.taskId
    }
  }
}

export function toStorageClientError(error, options = {}) {
  if (error instanceof StorageClientError) {
    if (error.taskId || !options.taskId) return error
    return new StorageClientError(error.code, error.message, {
      retryable: error.retryable,
      taskId: options.taskId,
      details: error.details
    })
  }
  const source = error && typeof error === 'object' ? error : {}
  // 云端 _after 把业务错误转成 {errCode, errMsg} 响应;uniCloud 客户端 SDK 转抛的
  // 错误对象携带 errCode 属性,与本地 code 属性同等对待。
  const code = ERROR_CODE_SET.has(source.code)
    ? source.code
    : (ERROR_CODE_SET.has(source.errCode)
        ? source.errCode
        : (ERROR_CODE_SET.has(options.code) ? options.code : ERROR_CODES.NETWORK_ERROR))
  const message = typeof source.message === 'string' && source.message
    ? source.message
    : (typeof source.errMsg === 'string' && source.errMsg
        ? source.errMsg
        : (typeof options.message === 'string' && options.message
            ? options.message
            : 'Storage client operation failed'))
  // options.retryable 只是「源错误没有可识别业务码」时的兜底默认:带业务码的
  // 错误(含云端 _after 响应与 SDK 转抛)缺省不可重试,防止 FILE_TOO_LARGE 等
  // 永久失败被兜底判为可重试后滞留 waiting_network 且 result 永不 settle。
  const sourceHasKnownCode = ERROR_CODE_SET.has(source.code) || ERROR_CODE_SET.has(source.errCode)
  return new StorageClientError(code, message, {
    retryable: typeof source.retryable === 'boolean'
      ? source.retryable
      : (!sourceHasKnownCode && options.retryable === true),
    taskId: source.taskId || options.taskId,
    details: source.details
  })
}
