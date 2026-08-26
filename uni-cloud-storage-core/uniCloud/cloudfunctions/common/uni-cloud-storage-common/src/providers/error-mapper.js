'use strict'

const { StorageError } = require('../contracts/errors')

const NETWORK_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ConnectionTimeoutError',
  'RequestError',
  'ResponseError',
  'ResponseTimeoutError',
  'SocketAssignTimeoutError'
])

const PERMISSION_CODES = new Set([
  'AccessDenied',
  'Forbidden',
  'InvalidAccessKeyId',
  'InvalidToken',
  'SignatureDoesNotMatch',
  'Unauthorized'
])

const NOT_FOUND_CODES = new Set([
  'NoSuchBucket',
  'NoSuchKey',
  'NoSuchObject',
  'NoSuchUpload',
  'NotFound'
])

const CAPACITY_PATTERNS = [
  /quota/i,
  /insufficient.?storage/i,
  /storage.?full/i,
  /no.?space/i,
  /bucket.?full/i,
  /out.?of.?bandwidth/i
]

function integer(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) ? parsed : undefined
}

function errorChain(error) {
  const chain = []
  const seen = new Set()
  let current = error
  while (current && typeof current === 'object' && !seen.has(current) && chain.length < 8) {
    seen.add(current)
    chain.push(current)
    current = current.cause
  }
  return chain
}

function statusOf(error) {
  for (const item of errorChain(error)) {
    const status = integer(
      item.statusCode ||
      item.status ||
      item.response && (item.response.statusCode || item.response.status) ||
      item.resp && (item.resp.statusCode || item.resp.status)
    )
    if (item.code === 612 || status === 612) return 404
    if (status !== undefined) return status
  }
  return undefined
}

function providerCodeOf(error) {
  const chain = errorChain(error)
  for (const item of chain) {
    if (typeof item.code === 'string' && item.code) return item.code
  }
  for (const item of chain) {
    if (typeof item.name === 'string' && item.name) return item.name
  }
  return ''
}

function safeLabel(value) {
  if (typeof value !== 'string') return undefined
  const cleaned = value.replace(/[^A-Za-z0-9_.:@/-]/g, '').slice(0, 128)
  return cleaned || undefined
}

function requestIdOf(error) {
  for (const item of errorChain(error)) {
    const headers = item.response && item.response.headers || item.resp && item.resp.headers
    const requestId = safeLabel(
      item.requestId ||
      item.RequestId ||
      item.reqId ||
      headers && (
        headers['x-oss-request-id'] ||
        headers['x-cos-request-id'] ||
        headers['x-reqid'] ||
        headers['x-request-id']
      )
    )
    if (requestId) return requestId
  }
  return undefined
}

function isProviderNotFound(error) {
  const status = statusOf(error)
  return status === 404 || status === 612 || NOT_FOUND_CODES.has(providerCodeOf(error))
}

function classification(error, operation) {
  const status = statusOf(error)
  const vendorCode = providerCodeOf(error)
  const capacity = CAPACITY_PATTERNS.some((pattern) => pattern.test(vendorCode)) || status === 507 || status === 509
  if (status === 401 || status === 403 || PERMISSION_CODES.has(vendorCode)) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Storage provider denied the operation',
      retryable: false
    }
  }
  if (capacity) {
    return {
      code: 'STORAGE_UNAVAILABLE',
      message: 'Storage provider capacity is unavailable',
      retryable: false,
      providerCapacity: true
    }
  }
  if (operation === 'healthCheck' &&
      (status === 404 || status === 612 || NOT_FOUND_CODES.has(vendorCode))) {
    return {
      code: 'CONFIG_INVALID',
      message: 'Storage provider configuration is invalid',
      retryable: false
    }
  }
  if (status === 404 || status === 612 || NOT_FOUND_CODES.has(vendorCode)) {
    if (operation === 'headObject' || operation === 'readHead') {
      return {
        code: 'UPLOAD_VERIFY_FAILED',
        message: 'Uploaded object could not be verified',
        retryable: false
      }
    }
    return {
      code: 'STORAGE_UNAVAILABLE',
      message: 'Storage object or upload session was not found',
      retryable: false
    }
  }
  if (status === -1 || status === -2 || status === 408 || NETWORK_CODES.has(vendorCode)) {
    return {
      code: 'NETWORK_ERROR',
      message: 'Storage provider network request failed',
      retryable: true
    }
  }
  if (status === 429 || (status !== undefined && status >= 500)) {
    return {
      code: 'STORAGE_UNAVAILABLE',
      message: 'Storage provider is temporarily unavailable',
      retryable: true
    }
  }
  return {
    code: 'STORAGE_UNAVAILABLE',
    message: 'Storage provider operation failed',
    retryable: false
  }
}

function mapProviderError(error, { provider, operation } = {}) {
  if (error instanceof StorageError) return error
  const mapped = classification(error, operation)
  const details = {}
  if (mapped.providerCapacity === true) details.providerCapacity = true
  const safeProvider = safeLabel(provider)
  const safeOperation = safeLabel(operation)
  const statusCode = statusOf(error)
  const requestId = requestIdOf(error)
  if (safeProvider) details.provider = safeProvider
  if (safeOperation) details.operation = safeOperation
  if (statusCode !== undefined) details.statusCode = statusCode
  if (requestId) details.requestId = requestId
  return new StorageError(mapped.code, mapped.message, mapped.retryable, Object.freeze(details))
}

function createErrorMapper(provider) {
  return (error, operation) => mapProviderError(error, { provider, operation })
}

module.exports = {
  mapProviderError,
  createErrorMapper,
  isProviderNotFound,
  statusOf
}
