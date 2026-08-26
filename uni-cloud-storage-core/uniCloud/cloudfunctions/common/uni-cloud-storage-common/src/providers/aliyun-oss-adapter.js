'use strict'

const OSS = require('ali-oss')
const { StorageError } = require('../contracts/errors')
const {
  MAX_SIGNATURE_TTL_MS,
  assertPartSpec
} = require('./provider-adapter')
const {
  createErrorMapper,
  isProviderNotFound
} = require('./error-mapper')
const { createHttpControlClient } = require('./http-control-client')
const { runHealthProbe } = require('./health-probe')
const { ossImageProcess } = require('./image-style')

const CODE = 'aliyun-oss'
const MAX_READ_BYTES = 64 * 1024
const MAX_SIGNATURE_TTL_SECONDS = Math.floor(MAX_SIGNATURE_TTL_MS / 1000)
const LIST_PARTS_PAGE_SIZE = 1000

// Public regions and endpoints listed by Alibaba Cloud OSS.
const OFFICIAL_REGION_IDS = new Set([
  'cn-hangzhou',
  'cn-shanghai',
  'cn-nanjing',
  'cn-qingdao',
  'cn-beijing',
  'cn-zhangjiakou',
  'cn-huhehaote',
  'cn-wulanchabu',
  'cn-shenzhen',
  'cn-heyuan',
  'cn-guangzhou',
  'cn-chengdu',
  'cn-zhongwei',
  'cn-hongkong',
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-southeast-1',
  'ap-southeast-3',
  'ap-southeast-5',
  'ap-southeast-6',
  'ap-southeast-7',
  'ap-southeast-8',
  'eu-central-1',
  'eu-west-1',
  'eu-west-2',
  'us-west-1',
  'us-east-1',
  'na-south-1',
  'me-east-1',
  'me-central-1'
])

function invalid() {
  return new StorageError('CONFIG_INVALID', 'Aliyun OSS configuration is invalid')
}

function verificationFailed() {
  return new StorageError('UPLOAD_VERIFY_FAILED', 'Uploaded object could not be verified')
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function integer(value) {
  if (Number.isSafeInteger(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed)) return parsed
  }
  return undefined
}

function normalizeRegion(value) {
  const region = text(value).toLowerCase().replace(/^oss-/, '')
  if (!OFFICIAL_REGION_IDS.has(region)) throw invalid()
  return region
}

function officialEndpoint(region) {
  return `https://oss-${region}.aliyuncs.com`
}

function normalizeEndpoint(value, region) {
  const expected = officialEndpoint(region)
  if (!text(value)) return expected
  let endpoint
  try {
    endpoint = new URL(value)
  } catch {
    throw invalid()
  }
  if (endpoint.protocol !== 'https:' ||
      endpoint.username || endpoint.password ||
      endpoint.port || endpoint.pathname !== '/' ||
      endpoint.search || endpoint.hash ||
      endpoint.hostname.toLowerCase() !== `oss-${region}.aliyuncs.com`) {
    throw invalid()
  }
  return expected
}

function normalizePublicDomain(value) {
  const raw = text(value)
  if (!raw) return null
  let url
  try {
    url = new URL(raw.includes('://') ? raw : `https://${raw}`)
  } catch {
    throw invalid()
  }
  if (url.protocol !== 'https:' || url.username || url.password ||
      (url.port && url.port !== '443') || url.search || url.hash) {
    throw invalid()
  }
  url.protocol = 'https:'
  url.port = ''
  url.pathname = url.pathname.replace(/\/+$/, '') || '/'
  return url.toString().replace(/\/$/, '')
}

function normalizeBucket(value) {
  const bucket = text(value)
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw invalid()
  return bucket
}

function normalizeCredentials(config) {
  const source = config.credentials && typeof config.credentials === 'object' &&
    !Array.isArray(config.credentials)
    ? config.credentials
    : config
  const accessKeyId = text(source.accessKeyId || source.accessKey)
  const accessKeySecret = text(
    source.accessKeySecret || source.secretKey || source.accessKeySecretKey
  )
  const stsToken = text(source.stsToken || source.securityToken)
  if (!accessKeyId || !accessKeySecret) throw invalid()
  return {
    accessKeyId,
    accessKeySecret,
    ...(stsToken ? { stsToken } : {})
  }
}

function configSource(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid()
  const nested = input.config
  if (nested !== undefined && (!nested || typeof nested !== 'object' || Array.isArray(nested))) {
    throw invalid()
  }
  return nested ? { ...input, ...nested } : input
}

function normalizeConfig(input) {
  const source = configSource(input)
  const region = normalizeRegion(source.region)
  const normalized = Object.freeze({
    bucket: normalizeBucket(source.bucket),
    region,
    sdkRegion: `oss-${region}`,
    endpoint: normalizeEndpoint(source.endpoint, region),
    publicDomain: normalizePublicDomain(source.publicDomain),
    credentials: Object.freeze(normalizeCredentials(source))
  })
  if (input.config) {
    if (text(input.bucket) && normalizeBucket(input.bucket) !== normalized.bucket) throw invalid()
    if (text(input.region) && normalizeRegion(input.region) !== normalized.region) throw invalid()
  }
  return normalized
}

function normalizeObjectContext(input) {
  const config = normalizeConfig(input)
  const objectKey = text(input && (input.objectKey || input.key)).replace(/^\/+/, '')
  if (!objectKey || Buffer.byteLength(objectKey) > 1023 ||
      /[\u0000-\u001f\u007f]/.test(objectKey)) {
    throw invalid()
  }
  return { config, objectKey }
}

function normalizeUploadContext(input) {
  const normalized = normalizeObjectContext(input)
  const size = input && input.size
  const contentType = text(input && (input.contentType || input.mimeType)).toLowerCase()
  if (!Number.isSafeInteger(size) || size < 0 || !contentType ||
      /[\r\n]/.test(contentType)) {
    throw invalid()
  }
  return { ...normalized, size, contentType }
}

function uploadIdOf(input) {
  const uploadId = text(input && (input.uploadId || input.multipartUploadId))
  if (!uploadId || /[\u0000-\u001f\u007f]/.test(uploadId)) throw invalid()
  return uploadId
}

function signatureTtl(options, context) {
  const requested = options && options.expiresIn !== undefined
    ? options.expiresIn
    : context && context.expiresIn
  if (requested === undefined || requested === null) return MAX_SIGNATURE_TTL_SECONDS
  const ttl = Number(requested)
  if (!Number.isFinite(ttl) || ttl <= 0) throw invalid()
  const wholeSeconds = Math.floor(ttl)
  if (wholeSeconds < 1) throw invalid()
  return Math.min(wholeSeconds, MAX_SIGNATURE_TTL_SECONDS)
}

function requestId(context, suffix) {
  const prefix = text(context && (context.requestId || context.taskId || context.fileId)) ||
    CODE
  return `${prefix}-${suffix}`
}

function encodeObjectPath(objectKey) {
  return objectKey.split('/').map(encodeURIComponent).join('/')
}

function headerValue(headers, name) {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === wanted) return value
  }
  return undefined
}

function healthCapabilities(value, publicAccess) {
  return {
    upload: value,
    head: value,
    multipart: value,
    publicAccess: value && publicAccess,
    delete: value
  }
}

function isTruncated(value) {
  return value === true || String(value).toLowerCase() === 'true'
}

function normalizeRemotePart(part) {
  if (!part || typeof part !== 'object') throw verificationFailed()
  const partNumber = integer(part.partNumber ?? part.number ?? part.PartNumber)
  const etag = text(part.etag ?? part.ETag)
  const size = integer(part.size ?? part.Size)
  if (!partNumber || partNumber > 10000 || !etag) throw verificationFailed()
  return {
    partNumber,
    etag,
    ...(size !== undefined ? { size } : {})
  }
}

async function readBoundedStream(stream, limit) {
  if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') {
    throw verificationFailed()
  }
  const chunks = []
  let total = 0
  try {
    for await (const value of stream) {
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
      const remaining = limit - total
      if (remaining <= 0) break
      const accepted = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
      chunks.push(accepted)
      total += accepted.length
      if (total >= limit) break
    }
  } finally {
    if (typeof stream.destroy === 'function' && !stream.destroyed) stream.destroy()
  }
  return Buffer.concat(chunks, total)
}

function createAliyunOssAdapter(options = {}) {
  const {
    clock = Date.now,
    clientFactory = (clientOptions) => new OSS(clientOptions),
    httpClient = createHttpControlClient()
  } = options
  if (typeof clock !== 'function' || typeof clientFactory !== 'function' ||
      !httpClient || typeof httpClient.request !== 'function') throw invalid()
  const mapError = createErrorMapper(CODE)

  function clientFor(input) {
    const config = normalizeConfig(input)
    const credentials = config.credentials
    return {
      config,
      client: clientFactory({
        accessKeyId: credentials.accessKeyId,
        accessKeySecret: credentials.accessKeySecret,
        ...(credentials.stsToken ? { stsToken: credentials.stsToken } : {}),
        bucket: config.bucket,
        region: config.sdkRegion,
        endpoint: config.endpoint,
        secure: true,
        cname: false,
        authorizationV4: true
      })
    }
  }

  async function signedUrl(client, method, ttl, request, objectKey, additionalHeaders) {
    if (!client || typeof client.signatureUrlV4 !== 'function') throw invalid()
    const url = await client.signatureUrlV4(
      method,
      ttl,
      request,
      objectKey,
      additionalHeaders
    )
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      throw invalid()
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw invalid()
    return parsed.toString()
  }

  const adapter = {
    code: CODE,

    validateConfig(config) {
      normalizeConfig(config)
      return true
    },

    async healthCheck(context) {
      const checkedAt = clock()
      try {
        normalizeConfig(context)
        const config = context && typeof context === 'object' &&
          context.config && typeof context.config === 'object'
          ? context.config
          : context
        return await runHealthProbe({ adapter, config, httpClient, clock, checkedAt })
      } catch (error) {
        const mapped = mapError(error, 'healthCheck')
        return {
          ok: false,
          checkedAt,
          errorCode: mapped.code,
          capabilities: healthCapabilities(false, false)
        }
      }
    },

    async testConnection(context) {
      return adapter.healthCheck(context)
    },

    async createSimplePlan(context, planOptions) {
      try {
        const { objectKey, size, contentType } = normalizeUploadContext(context)
        const { client } = clientFor(context)
        const ttl = signatureTtl(planOptions, context)
        const expiresAt = clock() + ttl * 1000
        const headers = { 'content-type': contentType }
        const url = await signedUrl(client, 'PUT', ttl, { headers }, objectKey)
        return {
          requests: [{
            requestId: requestId(context, 'simple'),
            partNumber: null,
            offset: 0,
            length: size,
            method: 'PUT',
            url,
            headers,
            bodyMode: 'raw-file',
            formFields: {},
            fileFieldName: null,
            expiresAt
          }],
          expiresAt
        }
      } catch (error) {
        throw mapError(error, 'createSimplePlan')
      }
    },

    async initMultipart(context) {
      try {
        const { objectKey, contentType } = normalizeUploadContext(context)
        const { client } = clientFor(context)
        const result = await client.initMultipartUpload(objectKey, { mime: contentType })
        const uploadId = text(result && result.uploadId)
        if (!uploadId) throw verificationFailed()
        return { uploadId }
      } catch (error) {
        throw mapError(error, 'initMultipart')
      }
    },

    async createPartPlan(context, parts, planOptions) {
      try {
        const { objectKey } = normalizeUploadContext(context)
        const uploadId = uploadIdOf(context)
        if (!Array.isArray(parts) || parts.length === 0) throw invalid()
        for (const part of parts) assertPartSpec(part)
        const { client } = clientFor(context)
        const ttl = signatureTtl(planOptions, context)
        const expiresAt = clock() + ttl * 1000
        const requests = await Promise.all(parts.map(async (part) => {
          const url = await signedUrl(client, 'PUT', ttl, {
            queries: {
              partNumber: part.partNumber,
              uploadId
            }
          }, objectKey)
          return {
            requestId: requestId(context, `part-${part.partNumber}`),
            partNumber: part.partNumber,
            offset: part.offset,
            length: part.length,
            method: 'PUT',
            url,
            headers: {},
            bodyMode: 'raw-slice',
            formFields: {},
            fileFieldName: null,
            expiresAt
          }
        }))
        return { requests, expiresAt }
      } catch (error) {
        throw mapError(error, 'createPartPlan')
      }
    },

    async listParts(context) {
      try {
        const { objectKey } = normalizeObjectContext(context)
        const uploadId = uploadIdOf(context)
        const { client } = clientFor(context)
        const parts = []
        let marker
        do {
          const query = {
            'max-parts': LIST_PARTS_PAGE_SIZE,
            ...(marker !== undefined ? { 'part-number-marker': marker } : {})
          }
          const result = await client.listParts(objectKey, uploadId, query)
          const rawParts = result && result.parts
          const pageParts = Array.isArray(rawParts)
            ? rawParts
            : (rawParts && typeof rawParts === 'object' ? [rawParts] : [])
          for (const part of pageParts) {
            parts.push(normalizeRemotePart(part))
          }
          if (!isTruncated(result && result.isTruncated)) break
          const nextMarker = integer(result && result.nextPartNumberMarker)
          if (nextMarker === undefined || nextMarker === marker) throw verificationFailed()
          marker = nextMarker
        } while (true)

        const unique = new Map()
        for (const part of parts) unique.set(part.partNumber, part)
        return [...unique.values()].sort((a, b) => a.partNumber - b.partNumber)
      } catch (error) {
        throw mapError(error, 'listParts')
      }
    },

    async completeMultipart(context, remoteParts) {
      try {
        const { objectKey } = normalizeObjectContext(context)
        const uploadId = uploadIdOf(context)
        if (!Array.isArray(remoteParts) || remoteParts.length === 0) throw verificationFailed()
        const normalized = remoteParts
          .map(normalizeRemotePart)
          .sort((a, b) => a.partNumber - b.partNumber)
        if (new Set(normalized.map((part) => part.partNumber)).size !== normalized.length) {
          throw verificationFailed()
        }
        const { client } = clientFor(context)
        const result = await client.completeMultipartUpload(
          objectKey,
          uploadId,
          normalized.map((part) => ({ number: part.partNumber, etag: part.etag }))
        )
        const etag = text(result && result.etag)
        return etag ? { etag } : {}
      } catch (error) {
        throw mapError(error, 'completeMultipart')
      }
    },

    async abortMultipart(context) {
      try {
        const { objectKey } = normalizeObjectContext(context)
        const uploadId = uploadIdOf(context)
        const { client } = clientFor(context)
        await client.abortMultipartUpload(objectKey, uploadId)
      } catch (error) {
        if (isProviderNotFound(error)) return
        throw mapError(error, 'abortMultipart')
      }
    },

    async headObject(context) {
      try {
        const { config, objectKey } = normalizeObjectContext(context)
        const { client } = clientFor(context)
        const result = await client.head(objectKey)
        const headers = result && result.res && result.res.headers || {}
        const size = integer(headerValue(headers, 'content-length'))
        const contentType = text(headerValue(headers, 'content-type')).toLowerCase()
        const etag = text(headerValue(headers, 'etag'))
        if (size === undefined || !contentType) throw verificationFailed()
        const crc64ecma = text(headerValue(headers, 'x-oss-hash-crc64ecma'))
        return {
          bucket: config.bucket,
          objectKey,
          size,
          contentType,
          ...(etag ? { etag } : {}),
          ...(crc64ecma ? { checksums: { crc64ecma } } : {}),
          metadata: result && result.meta && typeof result.meta === 'object'
            ? { ...result.meta }
            : {},
          headers: { ...headers }
        }
      } catch (error) {
        throw mapError(error, 'headObject')
      }
    },

    async readHead(context, length) {
      try {
        if (!Number.isSafeInteger(length) || length < 0 || length > MAX_READ_BYTES) {
          throw invalid()
        }
        if (length === 0) return Buffer.alloc(0)
        const { objectKey } = normalizeObjectContext(context)
        const { client } = clientFor(context)
        const requestOptions = { headers: { Range: `bytes=0-${length - 1}` } }
        if (typeof client.getStream === 'function') {
          const result = await client.getStream(objectKey, requestOptions)
          return readBoundedStream(result && result.stream, length)
        }
        if (typeof client.get === 'function') {
          const result = await client.get(objectKey, requestOptions)
          const content = result && result.content
          if (!Buffer.isBuffer(content) && !(content instanceof Uint8Array)) {
            throw verificationFailed()
          }
          return Buffer.from(content).subarray(0, length)
        }
        throw invalid()
      } catch (error) {
        throw mapError(error, 'readHead')
      }
    },

    async getAccessUrl(context, accessOptions) {
      try {
        const { config, objectKey } = normalizeObjectContext(context)
        const imageStyle = accessOptions && accessOptions.imageStyle
        const process = imageStyle === undefined ? undefined : ossImageProcess(imageStyle)
        if (context && context.visibility === 'public') {
          if (!config.publicDomain) throw invalid()
          const base = `${config.publicDomain}/${encodeObjectPath(objectKey)}`
          return {
            url: process === undefined ? base : `${base}?x-oss-process=${process}`,
            expiresAt: null
          }
        }
        const ttl = signatureTtl(accessOptions, context)
        const { client } = clientFor(context)
        const request = process === undefined
          ? undefined
          : { queries: { 'x-oss-process': process } }
        return {
          url: await signedUrl(client, 'GET', ttl, request, objectKey),
          expiresAt: clock() + ttl * 1000
        }
      } catch (error) {
        throw mapError(error, 'getAccessUrl')
      }
    },

    async deleteObject(context) {
      try {
        const { objectKey } = normalizeObjectContext(context)
        const { client } = clientFor(context)
        await client.delete(objectKey)
      } catch (error) {
        if (isProviderNotFound(error)) return
        throw mapError(error, 'deleteObject')
      }
    },

    mapError(error, operation) {
      return mapError(error, operation)
    }
  }

  return Object.freeze(adapter)
}

module.exports = {
  createAliyunOssAdapter,
  OFFICIAL_REGION_IDS
}
