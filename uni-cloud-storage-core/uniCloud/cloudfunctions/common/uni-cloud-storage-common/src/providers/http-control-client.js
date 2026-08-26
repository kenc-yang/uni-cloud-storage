'use strict'

const dns = require('node:dns').promises
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const { StorageError } = require('../contracts/errors')
const { mapProviderError } = require('./error-mapper')

const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024

function invalid(message) {
  return new StorageError('CONFIG_INVALID', message)
}

function ipv4Bytes(address) {
  if (net.isIP(address) !== 4) return null
  return address.split('.').map(Number)
}

function expandIpv6(address) {
  let value = address.toLowerCase()
  if (value.includes('%')) return null
  const ipv4Index = value.lastIndexOf(':')
  if (value.includes('.') && ipv4Index >= 0) {
    const bytes = ipv4Bytes(value.slice(ipv4Index + 1))
    if (!bytes) return null
    value = `${value.slice(0, ipv4Index)}:${((bytes[0] << 8) | bytes[1]).toString(16)}:${((bytes[2] << 8) | bytes[3]).toString(16)}`
  }
  if (value.split('::').length > 2) return null
  const halves = value.split('::')
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null
  const groups = halves.length === 2
    ? [...left, ...Array(missing).fill('0'), ...right]
    : left
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null
  return groups.map((group) => Number.parseInt(group, 16))
}

function isPrivateAddress(address) {
  const v4 = ipv4Bytes(address)
  if (v4) {
    const [a, b] = v4
    return a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
  }

  const v6 = expandIpv6(address)
  if (!v6) return true
  const isUnspecified = v6.every((group) => group === 0)
  const isLoopback = v6.slice(0, 7).every((group) => group === 0) && v6[7] === 1
  const isUniqueLocal = (v6[0] & 0xfe00) === 0xfc00
  const isLinkLocal = (v6[0] & 0xffc0) === 0xfe80
  const isSiteLocal = (v6[0] & 0xffc0) === 0xfec0
  const isMulticast = (v6[0] & 0xff00) === 0xff00
  if (isUnspecified || isLoopback || isUniqueLocal || isLinkLocal || isSiteLocal || isMulticast) {
    return true
  }

  const isMappedIpv4 = v6.slice(0, 5).every((group) => group === 0) && v6[5] === 0xffff
  const isCompatibleIpv4 = v6.slice(0, 6).every((group) => group === 0)
  if (isMappedIpv4 || isCompatibleIpv4) {
    const mapped = `${v6[6] >> 8}.${v6[6] & 0xff}.${v6[7] >> 8}.${v6[7] & 0xff}`
    return isPrivateAddress(mapped)
  }
  return false
}

function assertPublicAddress(address) {
  if (net.isIP(address) === 0 || isPrivateAddress(address)) {
    throw invalid('Storage control target resolves to a non-public address')
  }
  return address
}

function normalizeHostname(hostname) {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname
}

function matchesHostnameSuffix(hostname, suffixes) {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')
  return suffixes.some((suffix) => {
    const expected = suffix.toLowerCase().replace(/^\./, '').replace(/\.$/, '')
    return normalized === expected || normalized.endsWith(`.${expected}`)
  })
}

async function resolveSafeTarget(input, {
  lookup = dns.lookup,
  allowHttpHostSuffixes = []
} = {}) {
  let url
  try {
    url = input instanceof URL ? new URL(input.href) : new URL(input)
  } catch {
    throw invalid('Storage control target URL is invalid')
  }
  const httpAllowed = url.protocol === 'http:' &&
    matchesHostnameSuffix(url.hostname, allowHttpHostSuffixes)
  if ((url.protocol !== 'https:' && !httpAllowed) ||
      url.username || url.password || !url.hostname) {
    throw invalid('Storage control target protocol or credentials are invalid')
  }

  const hostname = normalizeHostname(url.hostname)
  let results
  if (net.isIP(hostname)) {
    results = [{ address: hostname, family: net.isIP(hostname) }]
  } else {
    try {
      results = await lookup(hostname, { all: true, verbatim: true })
    } catch (error) {
      throw mapProviderError(error, { operation: 'dnsLookup' })
    }
  }
  if (!Array.isArray(results)) results = [results]
  const addresses = []
  const seen = new Set()
  for (const item of results) {
    const address = typeof item === 'string' ? item : item && item.address
    const family = typeof item === 'object' && item && item.family
      ? Number(item.family)
      : net.isIP(address)
    assertPublicAddress(address)
    if (!seen.has(address)) {
      seen.add(address)
      addresses.push(Object.freeze({ address, family }))
    }
  }
  if (addresses.length === 0) throw invalid('Storage control target has no public address')
  return Object.freeze({
    url,
    hostname,
    addresses: Object.freeze(addresses)
  })
}

function pinnedLookup(selected) {
  return (hostname, options, callback) => {
    let lookupOptions = options
    let done = callback
    if (typeof lookupOptions === 'function') {
      done = lookupOptions
      lookupOptions = {}
    }
    if (lookupOptions && lookupOptions.all) {
      done(null, [{ address: selected.address, family: selected.family }])
      return
    }
    done(null, selected.address, selected.family)
  }
}

function normalizeRemoteAddress(address) {
  if (typeof address !== 'string') return ''
  if (address.toLowerCase().startsWith('::ffff:') && net.isIP(address.slice(7)) === 4) {
    return address.slice(7)
  }
  return address
}

function createHttpControlClient({
  lookup = dns.lookup,
  httpRequest = http.request,
  httpsRequest = https.request,
  allowHttpHostSuffixes = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES
} = {}) {
  if (typeof lookup !== 'function' || typeof httpRequest !== 'function' ||
      typeof httpsRequest !== 'function' || !Array.isArray(allowHttpHostSuffixes) ||
      allowHttpHostSuffixes.some((suffix) => typeof suffix !== 'string' || !suffix.trim()) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 ||
      !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
    throw invalid('Storage control HTTP client configuration is invalid')
  }

  async function request(input, options = {}) {
    let targetInput = input
    let requestInput = options
    if (input && typeof input === 'object' && !(input instanceof URL) &&
        typeof input.url === 'string') {
      targetInput = input.url
      requestInput = { ...input, ...options }
      delete requestInput.url
    }
    const target = await resolveSafeTarget(targetInput, { lookup, allowHttpHostSuffixes })
    const selected = target.addresses[0]
    const method = String(requestInput.method || 'GET').toUpperCase()
    if (!['DELETE', 'GET', 'HEAD', 'POST', 'PUT'].includes(method)) {
      throw invalid('Storage control HTTP method is invalid')
    }
    const headers = { ...(requestInput.headers || {}) }
    if (Object.keys(headers).some((name) => name.toLowerCase() === 'host')) {
      throw invalid('Storage control request cannot override the Host header')
    }
    const body = requestInput.body === undefined || requestInput.body === null
      ? null
      : (Buffer.isBuffer(requestInput.body)
          ? requestInput.body
          : Buffer.from(String(requestInput.body)))

    return new Promise((resolve, reject) => {
      let settled = false
      function finish(error, value) {
        if (settled) return
        settled = true
        if (error) reject(error)
        else resolve(value)
      }

      const requestOptions = {
        protocol: target.url.protocol,
        hostname: target.hostname,
        port: target.url.port || (target.url.protocol === 'https:' ? 443 : 80),
        path: `${target.url.pathname}${target.url.search}`,
        method,
        headers,
        lookup: pinnedLookup(selected),
        agent: false
      }
      if (target.url.protocol === 'https:' && net.isIP(target.hostname) === 0) {
        requestOptions.servername = target.hostname
      }

      let req
      try {
        const transportRequest = target.url.protocol === 'https:' ? httpsRequest : httpRequest
        req = transportRequest(requestOptions, (response) => {
          const statusCode = Number(response.statusCode || 0)
          if (statusCode >= 300 && statusCode < 400) {
            if (typeof response.resume === 'function') response.resume()
            finish(new StorageError(
              'STORAGE_UNAVAILABLE',
              'Storage control request redirect was rejected',
              false
            ))
            return
          }
          const contentLength = Number(response.headers && response.headers['content-length'])
          // HEAD 的 Content-Length 表示同 URL 执行 GET 时的对象大小，HEAD 本身
          // 没有响应体，不能据此触发控制面响应体上限。
          if (method !== 'HEAD' && Number.isFinite(contentLength) &&
              contentLength > maxResponseBytes) {
            req.destroy()
            finish(new StorageError(
              'STORAGE_UNAVAILABLE',
              'Storage control response exceeded the size limit',
              false
            ))
            return
          }
          const chunks = []
          let size = 0
          response.on('data', (chunk) => {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            size += buffer.length
            if (size > maxResponseBytes) {
              req.destroy()
              finish(new StorageError(
                'STORAGE_UNAVAILABLE',
                'Storage control response exceeded the size limit',
                false
              ))
              return
            }
            chunks.push(buffer)
          })
          response.on('end', () => {
            if (settled) return
            const responseBody = Buffer.concat(chunks)
            finish(null, {
              statusCode,
              headers: response.headers || {},
              body: responseBody
            })
          })
          response.on('error', (error) => finish(mapProviderError(error, { operation: 'httpResponse' })))
        })
      } catch (error) {
        finish(mapProviderError(error, { operation: 'httpRequest' }))
        return
      }

      req.on('socket', (socket) => {
        const verifyRemoteAddress = () => {
          const remoteAddress = normalizeRemoteAddress(socket.remoteAddress)
          try {
            assertPublicAddress(remoteAddress)
            if (!target.addresses.some((item) => item.address === remoteAddress)) {
              throw invalid('Storage control connection address changed after DNS validation')
            }
          } catch (error) {
            req.destroy(error)
          }
        }
        const event = target.url.protocol === 'https:' ? 'secureConnect' : 'connect'
        socket.once(event, verifyRemoteAddress)
        if (socket.connecting === false && socket.remoteAddress) verifyRemoteAddress()
      })
      req.on('error', (error) => finish(
        error instanceof StorageError
          ? error
          : mapProviderError(error, { operation: 'httpRequest' })
      ))
      req.setTimeout(timeoutMs, () => {
        req.destroy(new StorageError(
          'NETWORK_ERROR',
          'Storage control request timed out',
          true
        ))
      })
      if (body) req.write(body)
      req.end()
    })
  }

  return Object.freeze({ request })
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_RESPONSE_BYTES,
  isPrivateAddress,
  assertPublicAddress,
  resolveSafeTarget,
  matchesHostnameSuffix,
  createHttpControlClient
}
