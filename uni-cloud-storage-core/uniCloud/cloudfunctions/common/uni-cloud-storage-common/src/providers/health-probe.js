'use strict'

const crypto = require('node:crypto')
const { StorageError } = require('../contracts/errors')
const { mapProviderError } = require('./error-mapper')
const { normalizeRefererWhitelist, refererFromPattern } = require('./referer-whitelist')

const HEALTH_PROBE_PREFIX = 'health-check'
const HEALTH_PROBE_PAYLOAD = Buffer.from('ucsp-health-16b!')
const ANONYMOUS_DENIAL_STATUSES = new Set([401, 403])
const PUBLIC_DOMAIN_RETRY_DELAYS_MS = Object.freeze([100, 300, 600])

function invalid(message) {
  return new StorageError('CONFIG_INVALID', message)
}

function toStorageError(error, provider) {
  const mapped = error instanceof StorageError
    ? error
    : mapProviderError(error, { provider, operation: 'healthCheck' })
  if (mapped.code === 'UPLOAD_VERIFY_FAILED') {
    return invalid('Storage health probe object could not be verified')
  }
  return mapped
}

function statusError(statusCode, provider, operation) {
  const error = new Error(`Storage health probe ${operation} returned HTTP ${statusCode}`)
  error.statusCode = statusCode
  return mapProviderError(error, { provider, operation: 'healthCheck' })
}

function multipartFormBody(request, payload) {
  const boundary = `ucsp-probe-${crypto.randomBytes(12).toString('hex')}`
  const chunks = []
  for (const [name, value] of Object.entries(request.formFields || {})) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    ))
  }
  chunks.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${request.fileFieldName}"; ` +
    'filename="probe.bin"\r\nContent-Type: application/octet-stream\r\n\r\n'
  ))
  chunks.push(payload)
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`))
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`
  }
}

async function executeProbeUpload({ adapter, context, httpClient }) {
  const plan = await adapter.createSimplePlan(context)
  const request = plan && Array.isArray(plan.requests) ? plan.requests[0] : null
  if (!request || typeof request.url !== 'string') {
    throw invalid('Storage health probe upload plan is invalid')
  }
  let body = HEALTH_PROBE_PAYLOAD
  const headers = { ...(request.headers || {}) }
  if (request.bodyMode === 'multipart-form') {
    const encoded = multipartFormBody(request, HEALTH_PROBE_PAYLOAD)
    body = encoded.body
    headers['Content-Type'] = encoded.contentType
  }
  const response = await httpClient.request(request.url, {
    method: request.method,
    headers,
    body
  })
  const statusCode = Number(response && response.statusCode)
  if (!(statusCode >= 200 && statusCode < 300)) {
    throw statusError(statusCode, adapter.code, 'healthProbeUpload')
  }
}

function normalizedDomainUrl(publicDomain, objectKey) {
  return `${String(publicDomain).replace(/\/+$/, '')}/${objectKey}`
}

async function probePublicDomain({ adapter, config, context, httpClient, sleep }) {
  const declaredPublic = config.bucketAccessMode === 'public'
  const whitelist = normalizeRefererWhitelist(config.refererWhitelist)
  const allowEmptyReferer = config.allowEmptyReferer !== false
  const url = normalizedDomainUrl(config.publicDomain, context.objectKey)

  const fetchWithReferer = async (referer) => {
    for (let attempt = 0; attempt <= PUBLIC_DOMAIN_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await httpClient.request(url, {
          method: 'GET',
          // 七牛 HTTP 测试域名可能在匿名访问刚上传的私有对象时先返回
          // 响应头、再复位连接。探针使用一次性连接，并仅对可重试网络错误
          // 做有界短重试；最终仍必须得到与声明一致的完整响应。
          headers: {
            Connection: 'close',
            ...(referer === undefined ? {} : { Referer: referer })
          }
        })
      } catch (error) {
        const mapped = toStorageError(error, adapter.code)
        if (mapped.code !== 'NETWORK_ERROR' || mapped.retryable !== true ||
            attempt >= PUBLIC_DOMAIN_RETRY_DELAYS_MS.length) {
          throw mapped
        }
        await sleep(PUBLIC_DOMAIN_RETRY_DELAYS_MS[attempt])
      }
    }
    throw invalid('Storage public domain retry state is invalid')
  }
  const statusOf = (response) => Number(response && response.statusCode)
  const servesProbeBody = (response) => {
    const body = response && Buffer.isBuffer(response.body) ? response.body : Buffer.alloc(0)
    return statusOf(response) >= 200 && statusOf(response) < 300 &&
      body.equals(HEALTH_PROBE_PAYLOAD)
  }

  if (declaredPublic && whitelist && whitelist.length > 0) {
    const allowed = await fetchWithReferer(refererFromPattern(whitelist[0]))
    if (!servesProbeBody(allowed)) {
      throw invalid('Storage hotlink whitelist rejects its own declared referer')
    }
    const denied = await fetchWithReferer('https://ucsp-hotlink-probe.invalid/')
    if (statusOf(denied) >= 200 && statusOf(denied) < 300) {
      throw invalid('Storage hotlink protection is declared but not enforced')
    }
    const empty = await fetchWithReferer(undefined)
    const emptyServed = statusOf(empty) >= 200 && statusOf(empty) < 300
    if (allowEmptyReferer ? !servesProbeBody(empty) : emptyServed) {
      throw invalid('Storage empty-referer behavior does not match the declaration')
    }
    return
  }

  const response = await fetchWithReferer(undefined)
  const statusCode = statusOf(response)
  if (declaredPublic) {
    if (servesProbeBody(response)) return
    throw invalid('Storage public domain does not serve the declared public bucket')
  }
  if (ANONYMOUS_DENIAL_STATUSES.has(statusCode)) return
  if (statusCode >= 200 && statusCode < 300) {
    throw invalid('Storage bucket is declared private but serves anonymous reads')
  }
  throw invalid('Storage public domain does not reach the configured bucket')
}

async function runHealthProbe({
  adapter,
  config,
  httpClient,
  clock = Date.now,
  checkedAt,
  randomId = () => crypto.randomBytes(16).toString('hex'),
  sleep = (delay) => new Promise((resolve) => setTimeout(resolve, delay))
}) {
  if (!adapter || typeof adapter.createSimplePlan !== 'function' ||
      typeof adapter.headObject !== 'function' ||
      typeof adapter.initMultipart !== 'function' ||
      typeof adapter.abortMultipart !== 'function' ||
      typeof adapter.deleteObject !== 'function' ||
      !config || typeof config !== 'object' ||
      !httpClient || typeof httpClient.request !== 'function' ||
      typeof clock !== 'function' || typeof randomId !== 'function' ||
      typeof sleep !== 'function') {
    throw invalid('Storage health probe dependencies are invalid')
  }

  const resolvedCheckedAt = Number.isFinite(checkedAt) ? checkedAt : clock()
  const capabilities = {
    upload: false,
    head: false,
    multipart: false,
    publicAccess: false,
    delete: false
  }
  const context = {
    taskId: `health-${randomId()}`,
    bucket: config.bucket,
    region: config.region,
    objectKey: `${HEALTH_PROBE_PREFIX}/${randomId()}`,
    visibility: 'private',
    contentType: 'application/octet-stream',
    size: HEALTH_PROBE_PAYLOAD.length,
    config
  }

  let firstError = null
  let objectUploaded = false
  let objectDeleted = false
  let pendingUploadId = null
  const fail = (error, operation) => {
    if (!firstError) firstError = toStorageError(error, adapter.code, operation)
  }

  try {
    try {
      await executeProbeUpload({ adapter, context, httpClient })
      capabilities.upload = true
      objectUploaded = true
    } catch (error) {
      fail(error, 'healthProbeUpload')
    }

    if (objectUploaded) {
      try {
        const remote = await adapter.headObject(context)
        const size = Number(remote && remote.size)
        if (size !== HEALTH_PROBE_PAYLOAD.length) {
          throw invalid('Storage health probe object size does not match the payload')
        }
        capabilities.head = true
      } catch (error) {
        fail(error, 'healthProbeHead')
      }
    }

    try {
      const session = await adapter.initMultipart(context)
      const uploadId = session && (session.uploadId || session.multipartUploadId)
      if (typeof uploadId !== 'string' || uploadId.length === 0) {
        throw invalid('Storage health probe multipart session is invalid')
      }
      pendingUploadId = uploadId
      await adapter.abortMultipart({
        ...context,
        uploadId,
        multipartUploadId: uploadId
      })
      pendingUploadId = null
      capabilities.multipart = true
    } catch (error) {
      fail(error, 'healthProbeMultipart')
    }

    if (objectUploaded && capabilities.head && config.publicDomain) {
      try {
        await probePublicDomain({ adapter, config, context, httpClient, sleep })
        capabilities.publicAccess = true
      } catch (error) {
        fail(error, 'healthProbePublicDomain')
      }
    }

    if (objectUploaded) {
      try {
        await adapter.deleteObject(context)
        capabilities.delete = true
        objectDeleted = true
      } catch (error) {
        fail(error, 'healthProbeDelete')
      }
    }
  } finally {
    if (pendingUploadId) {
      try {
        await adapter.abortMultipart({
          ...context,
          uploadId: pendingUploadId,
          multipartUploadId: pendingUploadId
        })
        capabilities.multipart = true
      } catch (error) {
        fail(error, 'healthProbeMultipart')
      }
    }
    if (objectUploaded && !objectDeleted) {
      try {
        await adapter.deleteObject(context)
      } catch (error) {
        fail(error, 'healthProbeDelete')
      }
    }
  }

  const domainHealthy = !config.publicDomain || capabilities.publicAccess
  const ok = capabilities.upload && capabilities.head && capabilities.multipart &&
    capabilities.delete && domainHealthy && !firstError
  const result = { ok, checkedAt: resolvedCheckedAt, capabilities }
  if (!ok) {
    result.errorCode = firstError ? firstError.code : 'STORAGE_UNAVAILABLE'
  }
  return result
}

module.exports = {
  HEALTH_PROBE_PREFIX,
  HEALTH_PROBE_PAYLOAD,
  runHealthProbe
}
