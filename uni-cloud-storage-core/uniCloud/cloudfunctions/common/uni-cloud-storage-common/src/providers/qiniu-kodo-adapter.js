'use strict'

const qiniu = require('qiniu')
const { StorageError } = require('../contracts/errors')
const { MAX_SIGNATURE_TTL_MS, assertPartSpec } = require('./provider-adapter')
const { mapProviderError, isProviderNotFound, statusOf } = require('./error-mapper')
const { createHttpControlClient } = require('./http-control-client')
const { runHealthProbe } = require('./health-probe')
const { kodoImageView } = require('./image-style')
const { REGION_UPLOAD_ORIGINS, uploadOrigin, multipartUrl } = require('./qiniu-url')

const MAX_TTL_SECONDS = Math.floor(MAX_SIGNATURE_TTL_MS / 1000)
const MAX_READ_HEAD_BYTES = 64 * 1024
const HEAD_RETRY_DELAYS_MS = Object.freeze([100, 300, 600])
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$/
const QINIU_TEST_DOMAIN_SUFFIXES = Object.freeze([
  'clouddn.com',
  'qiniucdn.com',
  'qiniudn.com',
  'qnssl.com',
  'qbox.me'
])
const QINIU_ZONE_EXPORTS = Object.freeze({
  z0: 'Zone_z0',
  z1: 'Zone_z1',
  z2: 'Zone_z2',
  na0: 'Zone_na0',
  as0: 'Zone_as0',
  'cn-east-2': 'Zone_cn_east_2'
})

function invalid(message = 'Qiniu Kodo configuration is invalid') {
  return new StorageError('CONFIG_INVALID', message)
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function isQiniuTestDomain(hostname) {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')
  return QINIU_TEST_DOMAIN_SUFFIXES.some((suffix) =>
    normalized === suffix || normalized.endsWith(`.${suffix}`)
  )
}

function accessOrigin(value, field, { allowHttpTestDomain = false } = {}) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw invalid(`Qiniu Kodo ${field} must be a valid origin`)
  }
  const httpTestDomain = url.protocol === 'http:' &&
    allowHttpTestDomain &&
    isQiniuTestDomain(url.hostname)
  if ((url.protocol !== 'https:' && !httpTestDomain) ||
      url.username || url.password ||
      url.search || url.hash || !['', '/'].includes(url.pathname)) {
    throw invalid(`Qiniu Kodo ${field} must use HTTPS or an explicitly allowed Qiniu test domain`)
  }
  return url.origin
}

function normalizeConfig(input) {
  const outer = record(input) ? input : {}
  const source = record(outer.config) ? outer.config : outer
  const credentials = record(source.credentials)
    ? source.credentials
    : (record(outer.credentials) ? outer.credentials : source)
  const accessKey = text(credentials.accessKey || credentials.accessKeyId)
  const secretKey = text(credentials.secretKey || credentials.accessKeySecret)
  const bucket = text(outer.bucket || source.bucket)
  const region = text(outer.region || source.region)
  const bucketAccessMode = text(
    outer.bucketAccessMode || source.bucketAccessMode || 'private'
  )
  const allowHttpTestDomain = outer.allowHttpTestDomain === true ||
    source.allowHttpTestDomain === true
  if (!accessKey || !secretKey || !BUCKET_PATTERN.test(bucket) ||
      !Object.prototype.hasOwnProperty.call(REGION_UPLOAD_ORIGINS, region) ||
      !['private', 'public'].includes(bucketAccessMode)) {
    throw invalid()
  }
  const result = { accessKey, secretKey, bucket, region, bucketAccessMode }
  if (source.publicDomain) {
    result.publicDomain = accessOrigin(source.publicDomain, 'publicDomain', {
      allowHttpTestDomain
    })
  }
  if (result.publicDomain && result.publicDomain.startsWith('http://')) {
    if (!allowHttpTestDomain) {
      throw invalid('Qiniu HTTP test domains require an explicit opt-in')
    }
    result.allowHttpTestDomain = true
  }
  return result
}

function normalizeContext(context) {
  const config = normalizeConfig(context)
  const objectKey = typeof context.objectKey === 'string' ? context.objectKey : ''
  if (!objectKey || objectKey.startsWith('/') || objectKey.includes('\0') ||
      Buffer.byteLength(objectKey, 'utf8') > 1024) {
    throw invalid('Qiniu Kodo object key is invalid')
  }
  return { ...config, objectKey }
}

function ttlSeconds(value) {
  if (value === undefined) return MAX_TTL_SECONDS
  if (!Number.isFinite(value) || value <= 0) throw invalid('Qiniu Kodo signature TTL is invalid')
  return Math.min(MAX_TTL_SECONDS, Math.max(1, Math.floor(value)))
}

function nowMs(clock) {
  const value = clock()
  if (!Number.isSafeInteger(value)) throw invalid('Qiniu Kodo clock is invalid')
  return value
}

function makeSdk(qiniuSdk, config) {
  const mac = new qiniuSdk.auth.digest.Mac(config.accessKey, config.secretKey)
  const zone = qiniuSdk.zone && qiniuSdk.zone[QINIU_ZONE_EXPORTS[config.region]]
  if (!zone) throw invalid('Qiniu Kodo SDK region is unavailable')
  const sdkConfig = new qiniuSdk.conf.Config({ useHttpsDomain: true, zone })
  const bucketManager = new qiniuSdk.rs.BucketManager(mac, sdkConfig)
  return { mac, bucketManager }
}

function sdkData(result, operation) {
  const response = result && result.resp
  const status = Number(response && response.statusCode)
  if (Number.isFinite(status) && (status < 200 || status >= 300)) {
    const error = new Error(`Qiniu Kodo ${operation} failed`)
    error.statusCode = status
    error.response = response
    throw error
  }
  return result && Object.prototype.hasOwnProperty.call(result, 'data') ? result.data : result
}

function uploadToken(qiniuSdk, mac, config, seconds) {
  return new qiniuSdk.rs.PutPolicy({
    scope: `${config.bucket}:${config.objectKey}`,
    expires: seconds
  }).uploadToken(mac)
}

function bodyJson(response) {
  if (!response || !Buffer.isBuffer(response.body)) return {}
  try {
    return JSON.parse(response.body.toString('utf8'))
  } catch {
    return {}
  }
}

function ensureSuccess(response, operation) {
  const status = Number(response && response.statusCode)
  if (status >= 200 && status < 300) return response
  const error = new Error(`Qiniu Kodo ${operation} failed`)
  error.statusCode = status
  throw error
}

function headerValue(headers, name) {
  if (!record(headers)) return undefined
  const expected = name.toLowerCase()
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === expected)
  const value = entry && entry[1]
  return Array.isArray(value) ? value[0] : value
}

function normalizePart(part) {
  return {
    partNumber: Number(part.partNumber === undefined ? part.PartNumber : part.partNumber),
    etag: part.etag === undefined ? part.ETag : part.etag,
    size: Number(part.size === undefined ? part.Size : part.size)
  }
}

function isTransientHeadError(error) {
  const status = statusOf(error)
  if (status === 404) return true
  const mapped = mapProviderError(error, {
    provider: 'qiniu-kodo',
    operation: 'headObject'
  })
  return mapped.code === 'NETWORK_ERROR' ||
    (mapped.code === 'STORAGE_UNAVAILABLE' && mapped.retryable === true)
}

function createQiniuKodoAdapter({
  clock = Date.now,
  qiniuSdk = qiniu,
  httpClient = createHttpControlClient({
    allowHttpHostSuffixes: QINIU_TEST_DOMAIN_SUFFIXES
  }),
  sdkFactory = makeSdk,
  sleep = (delay) => new Promise((resolve) => setTimeout(resolve, delay))
} = {}) {
  if (typeof clock !== 'function' || !record(qiniuSdk) ||
      !httpClient || typeof httpClient.request !== 'function' ||
      typeof sdkFactory !== 'function' || typeof sleep !== 'function') throw invalid()

  const adapter = {
    code: 'qiniu-kodo',

    validateConfig(config) {
      normalizeConfig(config)
      return true
    },

    mapError(error, operation) {
      return mapProviderError(error, { provider: adapter.code, operation })
    },

    async healthCheck(input) {
      const checkedAt = nowMs(clock)
      try {
        normalizeConfig(input)
        const config = record(input) && record(input.config) ? input.config : input
        return await runHealthProbe({ adapter, config, httpClient, clock, checkedAt })
      } catch (error) {
        const mapped = adapter.mapError(error, 'healthCheck')
        return {
          ok: false,
          checkedAt,
          errorCode: mapped.code,
          capabilities: {
            upload: false,
            head: false,
            multipart: false,
            publicAccess: false,
            delete: false
          }
        }
      }
    },

    async testConnection(input) {
      return adapter.healthCheck(input)
    },

    async createSimplePlan(context) {
      const config = normalizeContext(context)
      const seconds = ttlSeconds(context.expiresIn)
      const expiresAt = nowMs(clock) + seconds * 1000
      try {
        const { mac } = sdkFactory(qiniuSdk, config)
        return {
          requests: [{
            requestId: `${context.taskId || context.fileId || 'kodo'}-simple`,
            partNumber: null,
            offset: 0,
            length: Number.isSafeInteger(context.size) ? context.size : 0,
            method: 'POST',
            url: uploadOrigin(config.region),
            headers: {},
            bodyMode: 'multipart-form',
            formFields: {
              token: uploadToken(qiniuSdk, mac, config, seconds),
              key: config.objectKey
            },
            fileFieldName: 'file',
            expiresAt
          }],
          hasMore: false,
          expiresAt
        }
      } catch (error) {
        throw adapter.mapError(error, 'createSimplePlan')
      }
    },

    async initMultipart(context) {
      const config = normalizeContext(context)
      const { mac } = sdkFactory(qiniuSdk, config)
      const token = uploadToken(qiniuSdk, mac, config, MAX_TTL_SECONDS)
      try {
        const response = ensureSuccess(await httpClient.request({
          method: 'POST',
          url: multipartUrl(config),
          headers: {
            Authorization: `UpToken ${token}`
          }
        }), 'initMultipart')
        const data = bodyJson(response)
        const uploadId = data.uploadId || data.upload_id
        if (!text(uploadId)) throw invalid('Qiniu Kodo did not return an upload id')
        return { uploadId }
      } catch (error) {
        throw adapter.mapError(error, 'initMultipart')
      }
    },

    async createPartPlan(context, parts) {
      const config = normalizeContext(context)
      const uploadId = text(context.uploadId || context.multipartUploadId)
      if (!uploadId || !Array.isArray(parts) || parts.length === 0) throw invalid('Qiniu Kodo multipart input is invalid')
      const seconds = ttlSeconds(context.expiresIn)
      const expiresAt = nowMs(clock) + seconds * 1000
      const { mac } = sdkFactory(qiniuSdk, config)
      const token = uploadToken(qiniuSdk, mac, config, seconds)
      // Kodo v2 只允许文件最后一个分片 < 1 MiB。以 context.size 判定文件终分片;
      // 批末元素可能是恢复上传时文件中部的小分片,以批为界会漏检。
      const fileSize = Number.isSafeInteger(context.size) ? context.size : null
      const requests = parts.map((part, index) => {
        assertPartSpec(part)
        const finalPart = fileSize !== null
          ? part.offset + part.length >= fileSize
          : index === parts.length - 1
        if (part.length < 1024 * 1024 && !finalPart) {
          throw invalid('Qiniu Kodo non-final parts must be at least 1 MiB')
        }
        return {
          requestId: `${context.taskId || 'kodo'}-part-${part.partNumber}`,
          partNumber: part.partNumber,
          offset: part.offset,
          length: part.length,
          method: 'PUT',
          url: multipartUrl({ ...config, uploadId, partNumber: part.partNumber }),
          headers: { Authorization: `UpToken ${token}` },
          bodyMode: 'raw-slice',
          formFields: {},
          fileFieldName: null,
          expiresAt
        }
      })
      return { requests, hasMore: Boolean(context.hasMore), expiresAt }
    },

    async listParts(context) {
      const config = normalizeContext(context)
      const uploadId = text(context.uploadId || context.multipartUploadId)
      if (!uploadId) throw invalid('Qiniu Kodo upload id is required')
      const { mac } = sdkFactory(qiniuSdk, config)
      const token = uploadToken(qiniuSdk, mac, config, MAX_TTL_SECONDS)
      const parts = []
      let marker
      try {
        do {
          const response = ensureSuccess(await httpClient.request({
            method: 'GET',
            url: multipartUrl({ ...config, uploadId, marker }),
            headers: { Authorization: `UpToken ${token}` }
          }), 'listParts')
          const data = bodyJson(response)
          const page = Array.isArray(data.parts) ? data.parts : []
          parts.push(...page.map(normalizePart))
          marker = text(data.marker || data.nextMarker || data.next_marker) || undefined
        } while (marker)
        return parts.sort((a, b) => a.partNumber - b.partNumber)
      } catch (error) {
        throw adapter.mapError(error, 'listParts')
      }
    },

    async completeMultipart(context, providedParts) {
      const config = normalizeContext(context)
      const uploadId = text(context.uploadId || context.multipartUploadId)
      if (!uploadId) throw invalid('Qiniu Kodo upload id is required')
      const parts = Array.isArray(providedParts) && providedParts.length
        ? providedParts.map(normalizePart)
        : await adapter.listParts(context)
      const { mac } = sdkFactory(qiniuSdk, config)
      const token = uploadToken(qiniuSdk, mac, config, MAX_TTL_SECONDS)
      try {
        const response = ensureSuccess(await httpClient.request({
          method: 'POST',
          url: multipartUrl({ ...config, uploadId }),
          headers: {
            Authorization: `UpToken ${token}`,
            'Content-Type': 'application/json'
          },
          body: Buffer.from(JSON.stringify({
            parts: parts
              .sort((a, b) => a.partNumber - b.partNumber)
              .map((part) => ({ partNumber: part.partNumber, etag: part.etag }))
          }))
        }), 'completeMultipart')
        return bodyJson(response)
      } catch (error) {
        throw adapter.mapError(error, 'completeMultipart')
      }
    },

    async abortMultipart(context) {
      const config = normalizeContext(context)
      const uploadId = text(context.uploadId || context.multipartUploadId)
      if (!uploadId) return { aborted: true }
      const { mac } = sdkFactory(qiniuSdk, config)
      const token = uploadToken(qiniuSdk, mac, config, MAX_TTL_SECONDS)
      try {
        ensureSuccess(await httpClient.request({
          method: 'DELETE',
          url: multipartUrl({ ...config, uploadId }),
          headers: { Authorization: `UpToken ${token}` }
        }), 'abortMultipart')
        return { aborted: true }
      } catch (error) {
        if (isProviderNotFound(error)) return { aborted: true }
        throw adapter.mapError(error, 'abortMultipart')
      }
    },

    async headObject(context) {
      const config = normalizeContext(context)
      if (!config.publicDomain) throw invalid('Qiniu Kodo publicDomain is required for metadata checks')
      const access = await adapter.getAccessUrl(
        { ...context, visibility: 'private' },
        { expiresIn: 60 }
      )
      for (let attempt = 0; attempt <= HEAD_RETRY_DELAYS_MS.length; attempt += 1) {
        try {
          // BucketManager.stat 没有稳定的短超时入口；云函数网络异常时可能悬挂数分钟。
          // 下载域名本来就是 readHead 的校验路径，复用带 DNS 固定与 15 秒上限的控制面客户端。
          const response = ensureSuccess(await httpClient.request({
            method: 'HEAD',
            url: access.url
          }), 'headObject')
          const size = Number(headerValue(response.headers, 'content-length'))
          return {
            size,
            contentType: headerValue(response.headers, 'content-type'),
            etag: headerValue(response.headers, 'etag')
          }
        } catch (error) {
          if (attempt >= HEAD_RETRY_DELAYS_MS.length || !isTransientHeadError(error)) {
            throw adapter.mapError(error, 'headObject')
          }
          await sleep(HEAD_RETRY_DELAYS_MS[attempt])
        }
      }
      throw invalid('Qiniu Kodo head retry state is invalid')
    },

    async readHead(context, maxBytes = MAX_READ_HEAD_BYTES) {
      const config = normalizeContext(context)
      if (!config.publicDomain) throw invalid('Qiniu Kodo publicDomain is required for ranged reads')
      const bytes = Math.max(1, Math.min(MAX_READ_HEAD_BYTES, Number(maxBytes) || MAX_READ_HEAD_BYTES))
      const access = await adapter.getAccessUrl(
        { ...context, visibility: 'private' },
        { expiresIn: 60 }
      )
      try {
        const response = ensureSuccess(await httpClient.request({
          method: 'GET',
          url: access.url,
          headers: { Range: `bytes=0-${bytes - 1}` }
        }), 'readHead')
        return response.body.subarray(0, bytes)
      } catch (error) {
        throw adapter.mapError(error, 'readHead')
      }
    },

    async getAccessUrl(context, options = {}) {
      const config = normalizeContext(context)
      if (!config.publicDomain) throw invalid('Qiniu Kodo publicDomain is required')
      const { bucketManager } = sdkFactory(qiniuSdk, config)
      const isPublic = context.visibility === 'public' || context.bucketAccessMode === 'public'
      const fop = options.imageStyle === undefined ? undefined : kodoImageView(options.imageStyle)
      try {
        const seconds = ttlSeconds(options.expiresIn)
        const expiresAt = nowMs(clock) + seconds * 1000
        let url
        if (isPublic) {
          const base = bucketManager.publicDownloadUrl(config.publicDomain, config.objectKey)
          url = fop === undefined ? base : `${base}?${fop}`
        } else if (fop === undefined) {
          url = bucketManager.privateDownloadUrl(
            config.publicDomain,
            config.objectKey,
            Math.floor(nowMs(clock) / 1000) + seconds
          )
        } else {
          // 七牛私有下载 token 对整个 URL(含处理参数与 e)签名,SDK 的
          // privateDownloadUrl 不支持携带 fop,这里按官方规范自行拼接。
          if (!qiniuSdk.util ||
              typeof qiniuSdk.util.hmacSha1 !== 'function' ||
              typeof qiniuSdk.util.base64ToUrlSafe !== 'function') {
            throw invalid('Qiniu Kodo SDK util is unavailable')
          }
          const deadline = Math.floor(nowMs(clock) / 1000) + seconds
          const base = bucketManager.publicDownloadUrl(config.publicDomain, config.objectKey)
          const toSign = `${base}?${fop}&e=${deadline}`
          const signed = qiniuSdk.util.base64ToUrlSafe(
            qiniuSdk.util.hmacSha1(toSign, config.secretKey)
          )
          url = `${toSign}&token=${config.accessKey}:${signed}`
        }
        const parsed = new URL(url)
        const allowedHttp = config.allowHttpTestDomain &&
          parsed.protocol === 'http:' &&
          isQiniuTestDomain(parsed.hostname)
        if (parsed.protocol !== 'https:' && !allowedHttp) {
          throw invalid('Qiniu Kodo SDK returned an unsafe access URL')
        }
        return {
          url: fop === undefined ? parsed.toString() : url,
          expiresAt: isPublic ? null : expiresAt
        }
      } catch (error) {
        throw adapter.mapError(error, 'getAccessUrl')
      }
    },

    async deleteObject(context) {
      const config = normalizeContext(context)
      const { bucketManager } = sdkFactory(qiniuSdk, config)
      try {
        sdkData(await bucketManager.delete(config.bucket, config.objectKey), 'deleteObject')
        return { deleted: true }
      } catch (error) {
        if (isProviderNotFound(error)) return { deleted: true }
        throw adapter.mapError(error, 'deleteObject')
      }
    }
  }

  return Object.freeze(adapter)
}

module.exports = {
  createQiniuKodoAdapter,
  normalizeConfig,
  QINIU_TEST_DOMAIN_SUFFIXES,
  isQiniuTestDomain
}
