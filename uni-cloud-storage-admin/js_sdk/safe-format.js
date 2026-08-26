'use strict'

const SENSITIVE_HEADER = /(?:authorization|cookie|token|secret|signature|credential|api[-_]?key)/i
const INLINE_URL = /https?:\/\/[^\s"'<>]+/gi
const INLINE_SECRET = /\b(authorization|token|secret|signature|credential|api[-_]?key)(\s*[:=]\s*)([^\s,;]+)/gi

export function safeUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return ''
  const queryIndex = value.indexOf('?')
  const fragmentIndex = value.indexOf('#')
  const indexes = [queryIndex, fragmentIndex].filter((index) => index >= 0)
  return indexes.length === 0 ? value : value.slice(0, Math.min(...indexes))
}

export function safeHeaders(headers) {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return {}
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !SENSITIVE_HEADER.test(name))
  )
}

export function safeMessage(value, fallback = '对象存储管理操作失败') {
  if (typeof value !== 'string' || value.length === 0) return fallback
  return value
    .replace(INLINE_URL, (url) => safeUrl(url))
    .replace(INLINE_SECRET, '$1$2[已脱敏]')
}
