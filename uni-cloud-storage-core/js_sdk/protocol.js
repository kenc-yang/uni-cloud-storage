import { ERROR_CODES, StorageClientError } from './errors.js'

export const TASK_STATES = Object.freeze({
  CREATED: 'created',
  AUTHORIZED: 'authorized',
  UPLOADING: 'uploading',
  WAITING_NETWORK: 'waiting_network',
  PAUSED: 'paused',
  FAILED: 'failed',
  COMPLETING: 'completing',
  AVAILABLE: 'available',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired'
})

export const UPLOAD_REQUEST_FIELDS = Object.freeze([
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

export const UPLOAD_PLAN_FIELDS = Object.freeze([
  'taskId',
  'fileId',
  'mode',
  'partSize',
  'maxConcurrency',
  'requests',
  'hasMore',
  'expiresAt'
])

const METHODS = new Set(['PUT', 'POST'])
const BODY_MODES = new Set(['raw-file', 'raw-slice', 'multipart-form'])

function fail(message, code = ERROR_CODES.CONFIG_INVALID, reason = 'plan-shape') {
  throw new StorageClientError(code, message, { details: { reason } })
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validateFields(value, whitelist, name) {
  const fields = Object.keys(value)
  if (fields.length !== whitelist.length || fields.some((field) => !whitelist.includes(field))) {
    fail(
      `${name} fields do not match the public protocol`,
      ERROR_CODES.CONFIG_INVALID,
      name === 'UploadPlan' ? 'plan-shape' : 'request-shape'
    )
  }
}

function wrapperPrimitive(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  try {
    const valueOf = value.valueOf
    if (typeof valueOf !== 'function') return value
    const normalized = valueOf.call(value)
    return typeof normalized === 'string' || typeof normalized === 'number'
      ? normalized
      : value
  } catch {
    return value
  }
}

function protocolString(value) {
  if (typeof value === 'string') return value
  const normalized = wrapperPrimitive(value)
  return typeof normalized === 'string' ? normalized : value
}

function protocolInteger(value) {
  if (typeof value === 'number') return value
  const normalized = wrapperPrimitive(value)
  if (typeof normalized === 'number') return normalized
  if (normalized !== value && typeof normalized === 'string' && /^\d+$/.test(normalized)) {
    return Number(normalized)
  }
  return value
}

function normalizeStringRecord(value) {
  if (!isRecord(value)) return value
  let changed = false
  const normalized = {}
  for (const [key, item] of Object.entries(value)) {
    normalized[key] = protocolString(item)
    if (normalized[key] !== item) changed = true
  }
  return changed ? normalized : value
}

function validateStringRecord(value, name) {
  if (!isRecord(value) || Object.values(value).some((item) => typeof item !== 'string')) {
    fail(`UploadRequest.${name} must contain string values`, ERROR_CODES.CONFIG_INVALID, 'request-shape')
  }
}

function validPort(value) {
  if (value === '') return true
  if (!/^\d{1,5}$/.test(value)) return false
  const port = Number(value)
  return port >= 1 && port <= 65535
}

function validHostname(value) {
  if (!value || value.length > 253 || !/^[a-z0-9.-]+$/i.test(value) ||
      value.startsWith('.') || value.endsWith('.') || value.includes('..')) return false
  const labels = value.split('.')
  if (labels.some((label) => label.length > 63 || label.startsWith('-') || label.endsWith('-'))) {
    return false
  }
  if (/^\d+(?:\.\d+){3}$/.test(value)) {
    return labels.every((label) =>
      (label === '0' || !label.startsWith('0')) && Number(label) <= 255
    )
  }
  return true
}

function strictHttpsUrl(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) ||
      /[\u0000-\u0020\u007f\\]/.test(value)) return false
  const remainder = value.slice('https://'.length)
  const separator = remainder.search(/[/?#]/)
  const authority = separator === -1 ? remainder : remainder.slice(0, separator)
  if (!authority || authority.includes('@')) return false

  let hostname
  let port = ''
  let requiresNativeValidation = false
  if (authority.startsWith('[')) {
    const closing = authority.indexOf(']')
    if (closing < 2 || !/^[0-9a-f:.]+$/i.test(authority.slice(1, closing)) ||
        !authority.slice(1, closing).includes(':')) return false
    hostname = authority.slice(0, closing + 1)
    const suffix = authority.slice(closing + 1)
    if (suffix && !suffix.startsWith(':')) return false
    port = suffix ? suffix.slice(1) : ''
    if (suffix === ':') return false
    requiresNativeValidation = true
  } else {
    if ((authority.match(/:/g) || []).length > 1) return false
    const colon = authority.lastIndexOf(':')
    hostname = colon === -1 ? authority : authority.slice(0, colon)
    port = colon === -1 ? '' : authority.slice(colon + 1)
    if (colon !== -1 && !port) return false
    if (!validHostname(hostname)) return false
  }
  if (!hostname || !validPort(port)) return false

  const URLConstructor = globalThis && globalThis.URL
  if (typeof URLConstructor !== 'function') return !requiresNativeValidation
  try {
    const parsed = new URLConstructor(value)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password &&
      Boolean(parsed.hostname)
  } catch {
    return false
  }
}

function validateRequest(request, now) {
  if (!isRecord(request)) fail('UploadRequest must be an object', ERROR_CODES.CONFIG_INVALID, 'request-shape')
  validateFields(request, UPLOAD_REQUEST_FIELDS, 'UploadRequest')
  const normalized = {
    requestId: protocolString(request.requestId),
    partNumber: request.partNumber === null ? null : protocolInteger(request.partNumber),
    offset: protocolInteger(request.offset),
    length: protocolInteger(request.length),
    method: protocolString(request.method),
    url: protocolString(request.url),
    headers: normalizeStringRecord(request.headers),
    bodyMode: protocolString(request.bodyMode),
    formFields: normalizeStringRecord(request.formFields),
    fileFieldName: request.fileFieldName === null ? null : protocolString(request.fileFieldName),
    expiresAt: protocolInteger(request.expiresAt)
  }
  if (typeof normalized.requestId !== 'string' || normalized.requestId.length === 0) {
    fail('UploadRequest.requestId is invalid', ERROR_CODES.CONFIG_INVALID, 'request-shape')
  }
  if (normalized.partNumber !== null &&
      (!Number.isSafeInteger(normalized.partNumber) || normalized.partNumber < 1 || normalized.partNumber > 10000)) {
    fail('UploadRequest.partNumber is invalid', ERROR_CODES.CONFIG_INVALID, 'number-type')
  }
  if (!Number.isSafeInteger(normalized.offset) || normalized.offset < 0) {
    fail('UploadRequest.offset must be a non-negative integer', ERROR_CODES.CONFIG_INVALID, 'number-type')
  }
  if (!Number.isSafeInteger(normalized.length) || normalized.length < 0) {
    fail('UploadRequest.length must be a non-negative integer', ERROR_CODES.CONFIG_INVALID, 'number-type')
  }
  if (!METHODS.has(normalized.method)) {
    fail('UploadRequest.method must be PUT or POST', ERROR_CODES.CONFIG_INVALID, 'request-shape')
  }
  if (!BODY_MODES.has(normalized.bodyMode)) {
    fail('UploadRequest.bodyMode is unsupported', ERROR_CODES.CONFIG_INVALID, 'request-shape')
  }
  if (!strictHttpsUrl(normalized.url)) {
    fail(
      'UploadRequest.url must be HTTPS and must not contain credentials',
      ERROR_CODES.CONFIG_INVALID,
      'request-security'
    )
  }
  validateStringRecord(normalized.headers, 'headers')
  validateStringRecord(normalized.formFields, 'formFields')
  if (normalized.fileFieldName !== null &&
      (typeof normalized.fileFieldName !== 'string' || normalized.fileFieldName.length === 0)) {
    fail('UploadRequest.fileFieldName is invalid', ERROR_CODES.CONFIG_INVALID, 'request-shape')
  }
  if (normalized.bodyMode === 'multipart-form' && typeof normalized.fileFieldName !== 'string') {
    fail('UploadRequest.fileFieldName is required for multipart-form', ERROR_CODES.CONFIG_INVALID, 'request-shape')
  }
  if (normalized.bodyMode !== 'multipart-form' && normalized.fileFieldName !== null) {
    fail('UploadRequest.fileFieldName is only allowed for multipart-form', ERROR_CODES.CONFIG_INVALID, 'request-shape')
  }
  if (!Number.isSafeInteger(normalized.expiresAt)) {
    fail('UploadRequest.expiresAt is invalid', ERROR_CODES.CONFIG_INVALID, 'number-type')
  }
  if (normalized.expiresAt <= now) {
    fail('UploadRequest has expired', ERROR_CODES.TASK_EXPIRED, 'plan-expired')
  }
  return UPLOAD_REQUEST_FIELDS.some((field) => normalized[field] !== request[field])
    ? normalized
    : request
}

export function validateUploadPlan(plan, { now = Date.now() } = {}) {
  if (!Number.isFinite(now)) fail('Protocol clock is invalid', ERROR_CODES.CONFIG_INVALID, 'number-type')
  if (!isRecord(plan)) fail('UploadPlan must be an object', ERROR_CODES.CONFIG_INVALID, 'plan-shape')
  validateFields(plan, UPLOAD_PLAN_FIELDS, 'UploadPlan')
  const normalized = {
    taskId: protocolString(plan.taskId),
    fileId: protocolString(plan.fileId),
    mode: protocolString(plan.mode),
    partSize: plan.partSize === null ? null : protocolInteger(plan.partSize),
    maxConcurrency: protocolInteger(plan.maxConcurrency),
    requests: plan.requests,
    hasMore: plan.hasMore,
    expiresAt: protocolInteger(plan.expiresAt)
  }
  if (typeof normalized.taskId !== 'string' || normalized.taskId.length === 0 ||
      typeof normalized.fileId !== 'string' || normalized.fileId.length === 0) {
    fail('UploadPlan taskId or fileId is invalid', ERROR_CODES.CONFIG_INVALID, 'task-identity')
  }
  if (normalized.mode !== 'simple' && normalized.mode !== 'multipart') {
    fail('UploadPlan.mode is invalid', ERROR_CODES.CONFIG_INVALID, 'plan-shape')
  }
  if ((normalized.mode === 'simple' && normalized.partSize !== null) ||
      (normalized.mode === 'multipart' &&
        (!Number.isSafeInteger(normalized.partSize) || normalized.partSize <= 0))) {
    fail('UploadPlan.partSize is invalid', ERROR_CODES.CONFIG_INVALID, 'number-type')
  }
  if (!Number.isSafeInteger(normalized.maxConcurrency) ||
      normalized.maxConcurrency < 1 || normalized.maxConcurrency > 32) {
    fail(
      'UploadPlan.maxConcurrency must be an integer from 1 through 32',
      ERROR_CODES.CONFIG_INVALID,
      'number-type'
    )
  }
  if (!Array.isArray(normalized.requests) || typeof normalized.hasMore !== 'boolean') {
    fail('UploadPlan requests or hasMore is invalid', ERROR_CODES.CONFIG_INVALID, 'plan-shape')
  }
  if (!Number.isSafeInteger(normalized.expiresAt)) {
    fail('UploadPlan.expiresAt is invalid', ERROR_CODES.CONFIG_INVALID, 'number-type')
  }
  if (normalized.expiresAt <= now) fail('UploadPlan has expired', ERROR_CODES.TASK_EXPIRED, 'plan-expired')
  const requests = normalized.requests.map((request) => validateRequest(request, now))
  if (requests.some((request, index) => request !== normalized.requests[index])) {
    normalized.requests = requests
  }
  return UPLOAD_PLAN_FIELDS.some((field) => normalized[field] !== plan[field])
    ? normalized
    : plan
}
