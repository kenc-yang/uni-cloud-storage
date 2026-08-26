'use strict'

const { StorageError } = require('../contracts/errors')

const MAX_HEAD_BYTES = 64 * 1024

const MIME_ALIASES = Object.freeze({
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
  'video/matroska': 'video/x-matroska'
})

const SUPPORTED_MAGIC_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska'
])

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'File verification input is invalid')
}

function verificationFailed() {
  return new StorageError('UPLOAD_VERIFY_FAILED', 'Uploaded object verification failed')
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null)
}

function normalizeContentType(value) {
  if (typeof value !== 'string') return null
  const type = value.split(';', 1)[0].trim().toLowerCase()
  if (!type) return null
  return MIME_ALIASES[type] || type
}

function normalizeEtag(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  let etag = String(value).trim()
  if (/^W\//i.test(etag)) etag = etag.slice(2).trim()
  if (etag.length >= 2 && etag.startsWith('"') && etag.endsWith('"')) {
    etag = etag.slice(1, -1)
  }
  return etag || null
}

function normalizeChecksum(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const checksum = String(value).trim()
  if (!checksum) return null
  return /^[0-9a-f]+$/i.test(checksum) ? checksum.toLowerCase() : checksum
}

function normalizeKey(value) {
  return String(value).trim().toLowerCase().replace(/[^a-z0-9]/g, '')
}

function addChecksum(target, key, value) {
  const normalizedKey = normalizeKey(key)
  const normalizedValue = normalizeChecksum(value)
  if (normalizedKey && normalizedValue !== null) target[normalizedKey] = normalizedValue
}

function addChecksumSource(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return
  if (typeof source.algorithm === 'string' && source.value !== undefined) {
    addChecksum(target, source.algorithm, source.value)
    return
  }
  for (const [key, value] of Object.entries(source)) addChecksum(target, key, value)
}

function collectChecksums(source) {
  const checksums = {}
  if (!source || typeof source !== 'object') return checksums

  addChecksumSource(checksums, source.checksums)
  if (source.checksum && typeof source.checksum === 'object') {
    addChecksumSource(checksums, source.checksum)
  }

  const aliases = [
    ['crc32', source.crc32],
    ['crc64', source.crc64],
    ['crc64ecma', source.crc64ecma],
    ['md5', source.md5],
    ['contentmd5', source.contentMd5],
    ['sha1', source.sha1],
    ['sha256', source.sha256]
  ]
  for (const [key, value] of aliases) addChecksum(checksums, key, value)

  const headers = source.headers
  if (headers && typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) {
      const normalized = normalizeKey(key)
      if (normalized.includes('checksum') || normalized.includes('hashcrc') ||
          normalized === 'contentmd5') {
        addChecksum(checksums, key, value)
      }
    }
  }
  return checksums
}

function normalizeMetadata(source) {
  const normalized = {}
  if (!source || typeof source !== 'object' || Array.isArray(source)) return normalized
  for (const [key, value] of Object.entries(source)) {
    const normalizedKey = String(key).trim().toLowerCase()
    if (!normalizedKey || value === undefined || value === null || typeof value === 'object') continue
    normalized[normalizedKey] = String(value)
  }
  return normalized
}

function startsWithBytes(bytes, signature) {
  if (bytes.length < signature.length) return false
  return signature.every((byte, index) => bytes[index] === byte)
}

function asciiAt(bytes, offset, length) {
  if (bytes.length < offset + length) return ''
  return bytes.subarray(offset, offset + length).toString('latin1')
}

function detectMagic(bytes, declaredType) {
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png'
  }

  const gif = asciiAt(bytes, 0, 6)
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'

  if (asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') {
    return 'image/webp'
  }

  if (asciiAt(bytes, 4, 4) === 'ftyp') {
    return asciiAt(bytes, 8, 4).toLowerCase() === 'qt  '
      ? 'video/quicktime'
      : 'video/mp4'
  }

  if (startsWithBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    const header = bytes.subarray(0, Math.min(bytes.length, MAX_HEAD_BYTES))
      .toString('latin1').toLowerCase()
    if (header.includes('matroska')) return 'video/x-matroska'
    if (header.includes('webm')) return 'video/webm'
    if (declaredType === 'video/webm' || declaredType === 'video/x-matroska') {
      return declaredType
    }
    return 'application/x-ebml'
  }

  return null
}

function sniffExecutableMarkup(bytes) {
  const prefix = bytes.subarray(0, Math.min(bytes.length, 4096))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase()
  if (/^(?:<!doctype\s+html|<html(?:\s|>)|<head(?:\s|>)|<body(?:\s|>)|<script(?:\s|>))/.test(prefix)) {
    return 'text/html'
  }
  if (/^(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/.test(prefix)) return 'image/svg+xml'
  return null
}

function isForbiddenPublicType(contentType) {
  return contentType === 'image/svg+xml' || contentType === 'text/html' ||
    contentType === 'application/xhtml+xml' || contentType.includes('javascript') ||
    contentType.includes('ecmascript')
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  }
  if (value instanceof ArrayBuffer) return Buffer.from(value)
  throw verificationFailed()
}

function assertExpectedMapMatches(expected, actual) {
  for (const [key, value] of Object.entries(expected)) {
    if (!Object.prototype.hasOwnProperty.call(actual, key) || actual[key] !== value) {
      throw verificationFailed()
    }
  }
}

class FileVerificationService {
  constructor({ adapter } = {}) {
    if (!adapter || typeof adapter.headObject !== 'function' || typeof adapter.readHead !== 'function') {
      throw configInvalid()
    }
    this.adapter = adapter
  }

  async verify(input) {
    if (!input || typeof input !== 'object' || !input.objectContext ||
        typeof input.objectContext !== 'object' || !Number.isSafeInteger(input.size) ||
        input.size < 0) {
      throw configInvalid()
    }

    const declaredType = normalizeContentType(input.contentType || input.mimeType)
    if (!declaredType) throw configInvalid()

    const remote = await this.adapter.headObject(input.objectContext)
    const bytes = toBuffer(await this.adapter.readHead(input.objectContext, MAX_HEAD_BYTES))
    if (!remote || typeof remote !== 'object') throw verificationFailed()

    const headers = remote.headers && typeof remote.headers === 'object' ? remote.headers : {}
    const remoteSize = firstDefined(
      remote.size,
      remote.contentLength,
      remote.ContentLength,
      headers['content-length'],
      headers['Content-Length']
    )
    const numericSize = typeof remoteSize === 'string' && /^\d+$/.test(remoteSize)
      ? Number(remoteSize)
      : remoteSize
    if (!Number.isSafeInteger(numericSize) || numericSize < 0 || numericSize !== input.size) {
      throw verificationFailed()
    }

    const remoteType = normalizeContentType(firstDefined(
      remote.contentType,
      remote.mimeType,
      remote.ContentType,
      headers['content-type'],
      headers['Content-Type']
    ))
    if (!remoteType || remoteType !== declaredType) throw verificationFailed()

    this._verifyLocation(input.objectContext, remote)

    const remoteEtag = normalizeEtag(firstDefined(
      remote.etag,
      remote.eTag,
      remote.ETag,
      headers.etag,
      headers.ETag
    ))
    const expectedEtag = normalizeEtag(input.etag)
    if (input.etag !== undefined && (!expectedEtag || remoteEtag !== expectedEtag)) {
      throw verificationFailed()
    }

    const remoteChecksum = normalizeChecksum(
      remote.checksum && typeof remote.checksum !== 'object' ? remote.checksum : null
    )
    const expectedChecksum = normalizeChecksum(
      input.checksum && typeof input.checksum !== 'object' ? input.checksum : null
    )
    if (input.checksum !== undefined && typeof input.checksum !== 'object' &&
        (!expectedChecksum || remoteChecksum !== expectedChecksum)) {
      throw verificationFailed()
    }

    const remoteChecksums = collectChecksums(remote)
    const expectedChecksums = collectChecksums(input)
    assertExpectedMapMatches(expectedChecksums, remoteChecksums)

    const expectedMetadata = normalizeMetadata(input.metadata)
    const remoteMetadata = normalizeMetadata(remote.metadata || remote.userMetadata)
    assertExpectedMapMatches(expectedMetadata, remoteMetadata)

    const detectedType = detectMagic(bytes, declaredType)
    const executableMarkup = sniffExecutableMarkup(bytes)
    this._verifyContent(declaredType, detectedType, executableMarkup, input.visibility)

    const result = {
      size: numericSize,
      contentType: remoteType,
      detectedType
    }
    if (remoteEtag) result.etag = remoteEtag
    if (remoteChecksum) result.checksum = remoteChecksum
    const checksumKeys = Object.keys(remoteChecksums).sort()
    if (checksumKeys.length > 0) {
      result.checksums = Object.fromEntries(
        checksumKeys.map((key) => [key, remoteChecksums[key]])
      )
    }
    return result
  }

  _verifyLocation(context, remote) {
    const expectedBucket = firstDefined(context.bucket, context.bucketName)
    const remoteBucket = firstDefined(remote.bucket, remote.bucketName)
    if (expectedBucket !== undefined && remoteBucket !== undefined && expectedBucket !== remoteBucket) {
      throw verificationFailed()
    }

    const expectedKey = firstDefined(context.objectKey, context.key)
    const remoteKey = firstDefined(remote.objectKey, remote.key)
    if (expectedKey !== undefined && remoteKey !== undefined && expectedKey !== remoteKey) {
      throw verificationFailed()
    }
  }

  _verifyContent(declaredType, detectedType, executableMarkup, visibility) {
    if (declaredType.startsWith('image/') &&
        (executableMarkup || detectedType !== declaredType)) {
      throw verificationFailed()
    }
    if (SUPPORTED_MAGIC_TYPES.has(declaredType) && detectedType !== declaredType) {
      throw verificationFailed()
    }
    if (visibility === 'public' &&
        (isForbiddenPublicType(declaredType) || executableMarkup)) {
      throw verificationFailed()
    }
  }
}

module.exports = {
  FileVerificationService
}
