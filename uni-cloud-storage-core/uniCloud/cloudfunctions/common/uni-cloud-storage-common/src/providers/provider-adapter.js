'use strict'

const { StorageError, ERROR_CODES } = require('../contracts/errors')

const SUPPORTED_PROVIDER_CODES = Object.freeze([
  'aliyun-oss',
  'qiniu-kodo',
  'tencent-cos'
])

const PROVIDER_ADAPTER_METHODS = Object.freeze([
  'validateConfig',
  'healthCheck',
  'createSimplePlan',
  'initMultipart',
  'createPartPlan',
  'listParts',
  'completeMultipart',
  'headObject',
  'readHead',
  'getAccessUrl',
  'deleteObject',
  'abortMultipart',
  // 统一错误映射面:厂商原始错误 → 标准 StorageError(脱敏)。三家实现均暴露,
  // 合同/单元测试直接调用,缺失会让调用方拿到未脱敏的原始厂商错误。
  'mapError'
])

const UPLOAD_REQUEST_FIELDS = Object.freeze([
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

const HEALTH_CAPABILITIES = Object.freeze([
  'upload',
  'head',
  'multipart',
  'publicAccess',
  'delete'
])

const MAX_SIGNATURE_TTL_MS = 15 * 60 * 1000
const BODY_MODES = new Set(['raw-file', 'raw-slice', 'multipart-form'])
const METHODS = new Set(['PUT', 'POST'])
const ERROR_CODE_VALUES = new Set(Object.values(ERROR_CODES))

function invalid(message) {
  return new StorageError('CONFIG_INVALID', message)
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertStringRecord(value, field) {
  if (!isRecord(value) ||
      Object.values(value).some((item) => typeof item !== 'string')) {
    throw invalid(`UploadRequest.${field} must contain string values`)
  }
}

function assertProviderAdapter(adapter) {
  if (!isRecord(adapter)) throw invalid('Provider adapter must be an object')
  if (!SUPPORTED_PROVIDER_CODES.includes(adapter.code)) {
    throw invalid(`Unsupported provider adapter code: ${String(adapter.code || '')}`)
  }
  for (const method of PROVIDER_ADAPTER_METHODS) {
    const implemented = method === 'healthCheck'
      ? (typeof adapter.healthCheck === 'function' || typeof adapter.testConnection === 'function')
      : typeof adapter[method] === 'function'
    if (!implemented) {
      throw invalid(`Provider adapter ${adapter.code} is missing ${method}`)
    }
  }
  return adapter
}

function assertPartSpec(part) {
  if (!isRecord(part) ||
      !Number.isSafeInteger(part.partNumber) || part.partNumber < 1 || part.partNumber > 10000 ||
      !Number.isSafeInteger(part.offset) || part.offset < 0 ||
      !Number.isSafeInteger(part.length) || part.length < 0) {
    throw invalid('PartSpec is invalid')
  }
  const fields = Object.keys(part)
  if (fields.some((field) => !['partNumber', 'offset', 'length'].includes(field))) {
    throw invalid('PartSpec contains an unsupported field')
  }
  return part
}

function assertUploadRequest(request, { now = Date.now() } = {}) {
  if (!isRecord(request)) throw invalid('UploadRequest must be an object')
  const fields = Object.keys(request)
  if (fields.length !== UPLOAD_REQUEST_FIELDS.length ||
      fields.some((field) => !UPLOAD_REQUEST_FIELDS.includes(field))) {
    throw invalid('UploadRequest fields do not match the public contract')
  }
  if (typeof request.requestId !== 'string' || request.requestId.length === 0) {
    throw invalid('UploadRequest.requestId is invalid')
  }
  if (request.partNumber !== null &&
      (!Number.isSafeInteger(request.partNumber) || request.partNumber < 1 || request.partNumber > 10000)) {
    throw invalid('UploadRequest.partNumber is invalid')
  }
  if (!Number.isSafeInteger(request.offset) || request.offset < 0 ||
      !Number.isSafeInteger(request.length) || request.length < 0) {
    throw invalid('UploadRequest byte range is invalid')
  }
  if (!METHODS.has(request.method) || !BODY_MODES.has(request.bodyMode)) {
    throw invalid('UploadRequest method or body mode is invalid')
  }
  let url
  try {
    url = new URL(request.url)
  } catch {
    throw invalid('UploadRequest.url is invalid')
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw invalid('UploadRequest.url must be an HTTPS URL without credentials')
  }
  assertStringRecord(request.headers, 'headers')
  assertStringRecord(request.formFields, 'formFields')
  if (request.fileFieldName !== null &&
      (typeof request.fileFieldName !== 'string' || request.fileFieldName.length === 0)) {
    throw invalid('UploadRequest.fileFieldName is invalid')
  }
  if (!Number.isFinite(now) || !Number.isSafeInteger(request.expiresAt) ||
      request.expiresAt <= now ||
      request.expiresAt - now > MAX_SIGNATURE_TTL_MS) {
    throw invalid('UploadRequest signature expiry exceeds 15 minutes')
  }
  return request
}

function assertUploadPlan(plan, { now = Date.now() } = {}) {
  if (!isRecord(plan) || !Array.isArray(plan.requests) || plan.requests.length === 0) {
    throw invalid('UploadPlan is invalid')
  }
  for (const request of plan.requests) assertUploadRequest(request, { now })
  if (!Number.isSafeInteger(plan.expiresAt) || plan.expiresAt <= now ||
      plan.expiresAt - now > MAX_SIGNATURE_TTL_MS) {
    throw invalid('UploadPlan signature expiry exceeds 15 minutes')
  }
  if (plan.requests.some((request) => request.expiresAt > plan.expiresAt)) {
    throw invalid('UploadPlan expires before one of its requests')
  }
  return plan
}

function assertHealthResult(result) {
  if (!isRecord(result) || typeof result.ok !== 'boolean' ||
      !Number.isFinite(result.checkedAt) || !isRecord(result.capabilities)) {
    throw invalid('Provider health result is invalid')
  }
  for (const capability of HEALTH_CAPABILITIES) {
    if (typeof result.capabilities[capability] !== 'boolean') {
      throw invalid(`Provider health capability ${capability} is invalid`)
    }
  }
  if (Object.keys(result.capabilities).some((field) => !HEALTH_CAPABILITIES.includes(field))) {
    throw invalid('Provider health result contains an unsupported capability')
  }
  const fields = Object.keys(result)
  if (fields.some((field) => !['ok', 'checkedAt', 'errorCode', 'capabilities'].includes(field))) {
    throw invalid('Provider health result contains an unsupported field')
  }
  if (result.errorCode !== undefined && !ERROR_CODE_VALUES.has(result.errorCode)) {
    throw invalid('Provider health error code is invalid')
  }
  return result
}

module.exports = {
  SUPPORTED_PROVIDER_CODES,
  PROVIDER_ADAPTER_METHODS,
  UPLOAD_REQUEST_FIELDS,
  HEALTH_CAPABILITIES,
  MAX_SIGNATURE_TTL_MS,
  assertProviderAdapter,
  assertPartSpec,
  assertUploadRequest,
  assertUploadPlan,
  assertHealthResult
}
