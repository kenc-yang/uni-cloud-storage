'use strict'

const COS = require('cos-nodejs-sdk-v5')
const { StorageError } = require('../contracts/errors')
const { MAX_SIGNATURE_TTL_MS, assertPartSpec } = require('./provider-adapter')
const { mapProviderError, isProviderNotFound } = require('./error-mapper')
const { createHttpControlClient } = require('./http-control-client')
const { runHealthProbe } = require('./health-probe')
const { cosImageMogr } = require('./image-style')

const MAX_TTL_SECONDS = Math.floor(MAX_SIGNATURE_TTL_MS / 1000)
const MAX_READ_HEAD_BYTES = 64 * 1024
const BUCKET_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?-[1-9]\d{4,19}$/
const REGION_PATTERN = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/

function invalid(message = 'Tencent COS configuration is invalid') {
  return new StorageError('CONFIG_INVALID', message)
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function httpsUrl(value, field) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw invalid(`Tencent COS ${field} must be an HTTPS URL`)
  }
  if (url.protocol !== 'https:' || url.username || url.password ||
      url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw invalid(`Tencent COS ${field} must be an HTTPS origin`)
  }
  return url.origin
}

function normalizeConfig(input) {
  const outer = record(input) ? input : {}
  const source = record(outer.config) ? outer.config : outer
  const credentials = record(source.credentials)
    ? source.credentials
    : (record(outer.credentials) ? outer.credentials : source)
  const bucket = outer.bucket || source.bucket
  const region = outer.region || source.region
  const secretId = credentials.secretId || credentials.SecretId
  const secretKey = credentials.secretKey || credentials.SecretKey
  const securityToken = credentials.securityToken || credentials.sessionToken ||
    credentials.SecurityToken

  if (!nonEmpty(secretId) || !nonEmpty(secretKey) ||
      !nonEmpty(bucket) || !BUCKET_PATTERN.test(bucket) ||
      !nonEmpty(region) || !REGION_PATTERN.test(region) ||
      region.includes('cos.')) {
    throw invalid()
  }
  if (securityToken !== undefined && !nonEmpty(securityToken)) throw invalid()

  const normalized = {
    secretId: secretId.trim(),
    secretKey: secretKey.trim(),
    bucket,
    region
  }
  if (securityToken !== undefined) normalized.securityToken = securityToken.trim()
  if (source.endpoint !== undefined && source.endpoint !== '') {
    normalized.endpoint = httpsUrl(source.endpoint, 'endpoint')
  }
  if (source.publicDomain !== undefined && source.publicDomain !== '') {
    normalized.publicDomain = httpsUrl(source.publicDomain, 'publicDomain')
  }
  return normalized
}

function normalizeContext(context) {
  if (!record(context)) throw invalid('Tencent COS operation context is invalid')
  const config = normalizeConfig(context)
  if (!nonEmpty(context.objectKey) ||
      context.objectKey.startsWith('/') ||
      context.objectKey.includes('\0') ||
      Buffer.byteLength(context.objectKey, 'utf8') > 1024) {
    throw invalid('Tencent COS object key is invalid')
  }
  return { ...config, objectKey: context.objectKey }
}

function ttlSeconds(value) {
  if (value === undefined) return MAX_TTL_SECONDS
  if (!Number.isFinite(value) || value <= 0) throw invalid('Tencent COS signature TTL is invalid')
  return Math.min(MAX_TTL_SECONDS, Math.max(1, Math.floor(value)))
}

function timestamp(clock, seconds) {
  const now = clock()
  if (!Number.isSafeInteger(now)) throw invalid('Tencent COS clock is invalid')
  return now + seconds * 1000
}

function clientOptions(config) {
  const options = {
    SecretId: config.secretId,
    SecretKey: config.secretKey,
    Protocol: 'https:'
  }
  if (config.securityToken) options.SecurityToken = config.securityToken
  if (config.endpoint) options.Domain = config.endpoint
  return options
}

function baseParams(config) {
  return {
    Bucket: config.bucket,
    Region: config.region,
    Key: config.objectKey
  }
}

function signedUrl(client, params) {
  return new Promise((resolve, reject) => {
    const done = (error, data) => {
      if (error) return reject(error)
      const url = typeof data === 'string' ? data : data && (data.Url || data.url)
      if (!nonEmpty(url)) return reject(new Error('COS did not return a signed URL'))
      resolve(url)
    }
    try {
      const result = client.getObjectUrl(params, done)
      if (typeof result === 'string') return resolve(result)
      if (result && typeof result.then === 'function') {
        result.then((data) => done(null, data), done)
      } else if (result && (result.Url || result.url)) {
        done(null, result)
      }
    } catch (error) {
      reject(error)
    }
  })
}

function ensureHttps(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw invalid('Tencent COS SDK returned an invalid URL')
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw invalid('Tencent COS SDK returned a non-HTTPS URL')
  }
  return url.toString()
}

function encodedKey(key) {
  return key.split('/').map((part) => encodeURIComponent(part)).join('/')
}

function header(headers, name) {
  if (!record(headers)) return undefined
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name.toLowerCase())
  return key === undefined ? undefined : headers[key]
}

function normalizePart(part) {
  const partNumber = Number(part.PartNumber === undefined ? part.partNumber : part.PartNumber)
  const etag = part.ETag === undefined ? part.etag : part.ETag
  const sizeValue = part.Size === undefined ? part.size : part.Size
  const result = { partNumber, etag }
  if (sizeValue !== undefined && Number.isSafeInteger(Number(sizeValue))) result.size = Number(sizeValue)
  return result
}

function createTencentCosAdapter({
  clock = Date.now,
  clientFactory = (options) => new COS(options),
  httpClient = createHttpControlClient()
} = {}) {
  if (typeof clock !== 'function' || typeof clientFactory !== 'function' ||
      !httpClient || typeof httpClient.request !== 'function') throw invalid()

  const adapter = {
    code: 'tencent-cos',

    validateConfig(config) {
      normalizeConfig(config)
      return true
    },

    mapError(error, operation) {
      return mapProviderError(error, { provider: adapter.code, operation })
    },

    async healthCheck(input) {
      const checkedAt = clock()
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
      const client = clientFactory(clientOptions(config), config)
      const expires = MAX_TTL_SECONDS
      const expiresAt = timestamp(clock, expires)
      const headers = nonEmpty(context.contentType)
        ? { 'Content-Type': context.contentType }
        : {}
      try {
        const url = await signedUrl(client, {
          ...baseParams(config),
          Method: 'PUT',
          Expires: expires,
          Headers: headers
        })
        return {
          requests: [{
            requestId: `${context.taskId || context.fileId || 'cos'}-simple`,
            partNumber: null,
            offset: 0,
            length: Number.isSafeInteger(context.size) ? context.size : 0,
            method: 'PUT',
            url: ensureHttps(url),
            headers,
            bodyMode: 'raw-file',
            formFields: {},
            fileFieldName: null,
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
      const client = clientFactory(clientOptions(config), config)
      try {
        const result = await client.multipartInit({
          ...baseParams(config),
          ...(nonEmpty(context.contentType) ? { ContentType: context.contentType } : {})
        })
        const uploadId = result && (result.UploadId || result.uploadId)
        if (!nonEmpty(uploadId)) throw new Error('COS did not return UploadId')
        return { uploadId }
      } catch (error) {
        throw adapter.mapError(error, 'initMultipart')
      }
    },

    async createPartPlan(context, parts) {
      const config = normalizeContext(context)
      const uploadId = context.uploadId || context.multipartUploadId
      if (!nonEmpty(uploadId) || !Array.isArray(parts) || parts.length === 0) throw invalid()
      for (const part of parts) assertPartSpec(part)
      const client = clientFactory(clientOptions(config), config)
      const expires = MAX_TTL_SECONDS
      const expiresAt = timestamp(clock, expires)
      try {
        const requests = await Promise.all(parts.map(async (part) => {
          const url = await signedUrl(client, {
            ...baseParams(config),
            Method: 'PUT',
            Expires: expires,
            Headers: {},
            Query: {
              partNumber: part.partNumber,
              uploadId
            }
          })
          return {
            requestId: `${context.taskId || context.fileId || 'cos'}-part-${part.partNumber}`,
            partNumber: part.partNumber,
            offset: part.offset,
            length: part.length,
            method: 'PUT',
            url: ensureHttps(url),
            headers: {},
            bodyMode: 'raw-slice',
            formFields: {},
            fileFieldName: null,
            expiresAt
          }
        }))
        return { requests, hasMore: false, expiresAt }
      } catch (error) {
        throw adapter.mapError(error, 'createPartPlan')
      }
    },

    async listParts(context) {
      const config = normalizeContext(context)
      const uploadId = context.uploadId || context.multipartUploadId
      if (!nonEmpty(uploadId)) throw invalid()
      const client = clientFactory(clientOptions(config), config)
      const parts = []
      let marker
      try {
        do {
          const result = await client.multipartListPart({
            ...baseParams(config),
            UploadId: uploadId,
            MaxParts: 1000,
            ...(marker === undefined ? {} : { PartNumberMarker: marker })
          })
          const page = Array.isArray(result && result.Part) ? result.Part : []
          parts.push(...page.map(normalizePart))
          const truncated = result && (
            result.IsTruncated === true ||
            result.IsTruncated === 1 ||
            String(result.IsTruncated).toLowerCase() === 'true'
          )
          if (!truncated) break
          const next = result.NextPartNumberMarker === undefined
            ? page.length && page[page.length - 1].PartNumber
            : result.NextPartNumberMarker
          if (next === undefined || String(next) === String(marker)) {
            throw new Error('COS part pagination did not advance')
          }
          marker = next
        } while (true)
        return parts.sort((left, right) => left.partNumber - right.partNumber)
      } catch (error) {
        throw adapter.mapError(error, 'listParts')
      }
    },

    async completeMultipart(context, parts) {
      const config = normalizeContext(context)
      const uploadId = context.uploadId || context.multipartUploadId
      if (!nonEmpty(uploadId) || !Array.isArray(parts) || parts.length === 0) throw invalid()
      const client = clientFactory(clientOptions(config), config)
      const completeParts = parts.map(normalizePart)
        .sort((left, right) => left.partNumber - right.partNumber)
        .map((part) => {
          if (!Number.isSafeInteger(part.partNumber) || !nonEmpty(part.etag)) throw invalid()
          return { PartNumber: part.partNumber, ETag: part.etag }
        })
      try {
        const result = await client.multipartComplete({
          ...baseParams(config),
          UploadId: uploadId,
          Parts: completeParts
        })
        return { etag: result && (result.ETag || result.etag) }
      } catch (error) {
        throw adapter.mapError(error, 'completeMultipart')
      }
    },

    async abortMultipart(context) {
      const config = normalizeContext(context)
      const uploadId = context.uploadId || context.multipartUploadId
      if (!nonEmpty(uploadId)) throw invalid()
      const client = clientFactory(clientOptions(config), config)
      try {
        await client.multipartAbort({ ...baseParams(config), UploadId: uploadId })
        return { aborted: true }
      } catch (error) {
        if (isProviderNotFound(error)) return { aborted: false }
        throw adapter.mapError(error, 'abortMultipart')
      }
    },

    async headObject(context) {
      const config = normalizeContext(context)
      const client = clientFactory(clientOptions(config), config)
      try {
        const result = await client.headObject(baseParams(config))
        const headers = record(result && result.headers) ? { ...result.headers } : {}
        const size = Number(result && result.ContentLength !== undefined
          ? result.ContentLength
          : header(headers, 'content-length'))
        return {
          bucket: config.bucket,
          region: config.region,
          objectKey: config.objectKey,
          size,
          contentType: result && result.ContentType || header(headers, 'content-type'),
          etag: result && result.ETag || header(headers, 'etag'),
          headers
        }
      } catch (error) {
        throw adapter.mapError(error, 'headObject')
      }
    },

    async readHead(context, maxBytes) {
      const config = normalizeContext(context)
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw invalid()
      const length = Math.min(maxBytes, MAX_READ_HEAD_BYTES)
      if (length === 0) return Buffer.alloc(0)
      const client = clientFactory(clientOptions(config), config)
      try {
        const result = await client.getObject({
          ...baseParams(config),
          Range: `bytes=0-${length - 1}`
        })
        const body = result && result.Body
        if (Buffer.isBuffer(body)) return body.subarray(0, length)
        if (body instanceof Uint8Array) {
          return Buffer.from(body.buffer, body.byteOffset, body.byteLength).subarray(0, length)
        }
        if (typeof body === 'string') return Buffer.from(body).subarray(0, length)
        return Buffer.alloc(0)
      } catch (error) {
        throw adapter.mapError(error, 'readHead')
      }
    },

    async getAccessUrl(context, { expiresIn, imageStyle } = {}) {
      const config = normalizeContext(context)
      // 数据万象参数不参与 COS URL 签名校验,允许直接追加在签名 URL 之后。
      const mogr = imageStyle === undefined ? undefined : cosImageMogr(imageStyle)
      if (context.visibility === 'public') {
        if (!config.publicDomain) throw invalid('Tencent COS publicDomain is required')
        const base = `${config.publicDomain}/${encodedKey(config.objectKey)}`
        return {
          url: mogr === undefined ? base : `${base}?${mogr}`,
          expiresAt: null
        }
      }
      const expires = ttlSeconds(expiresIn)
      const expiresAt = timestamp(clock, expires)
      const client = clientFactory(clientOptions(config), config)
      try {
        const url = await signedUrl(client, {
          ...baseParams(config),
          Method: 'GET',
          Expires: expires,
          Headers: {}
        })
        const safeUrl = ensureHttps(url)
        return {
          url: mogr === undefined
            ? safeUrl
            : `${safeUrl}${safeUrl.includes('?') ? '&' : '?'}${mogr}`,
          expiresAt
        }
      } catch (error) {
        throw adapter.mapError(error, 'getAccessUrl')
      }
    },

    async deleteObject(context) {
      const config = normalizeContext(context)
      const client = clientFactory(clientOptions(config), config)
      try {
        await client.deleteObject(baseParams(config))
        return { deleted: true }
      } catch (error) {
        if (isProviderNotFound(error)) return { deleted: false }
        throw adapter.mapError(error, 'deleteObject')
      }
    }
  }

  return adapter
}

module.exports = {
  createTencentCosAdapter
}
