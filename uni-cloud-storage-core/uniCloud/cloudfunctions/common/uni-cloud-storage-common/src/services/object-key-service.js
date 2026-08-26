'use strict'

const { StorageError } = require('../contracts/errors')

const PLACEHOLDERS = new Set(['scene', 'yyyy', 'MM', 'dd', 'subjectId', 'fileId', 'ext'])
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,239}$/

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Object key template is invalid')
}

function safeSegment(value) {
  if (typeof value !== 'string') throw configInvalid()
  const segment = value.trim().replace(/[^A-Za-z0-9._-]/g, '_')
  if (!segment || segment === '.' || segment === '..') throw configInvalid()
  return segment
}

function buildObjectKey(input) {
  try {
    if (!input || typeof input.template !== 'string' || input.template.length === 0) {
      throw configInvalid()
    }
    const placeholders = [...input.template.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1])
    if (placeholders.some((name) => !PLACEHOLDERS.has(name))) throw configInvalid()
    const withoutPlaceholders = input.template.replace(/\{[^{}]+\}/g, '')
    if (withoutPlaceholders.includes('{') || withoutPlaceholders.includes('}')) throw configInvalid()

    const now = input.now instanceof Date ? input.now : new Date(input.now === undefined ? Date.now() : input.now)
    if (Number.isNaN(now.getTime())) throw configInvalid()
    const rawValues = {
      scene: input.scene,
      yyyy: String(now.getUTCFullYear()).padStart(4, '0'),
      MM: String(now.getUTCMonth() + 1).padStart(2, '0'),
      dd: String(now.getUTCDate()).padStart(2, '0'),
      subjectId: input.subjectId,
      fileId: input.fileId,
      ext: typeof input.extension === 'string'
        ? input.extension.replace(/^\.+/, '').toLowerCase()
        : input.extension
    }
    const values = {}
    for (const name of placeholders) values[name] = safeSegment(rawValues[name])
    const key = input.template.replace(/\{([^{}]+)\}/g, (_, name) => values[name])
    const segments = key.split('/')
    if (key.includes('\\') || key.startsWith('/') || key.endsWith('/') ||
        segments.some((segment) => !segment || segment === '.' || segment === '..') ||
        Buffer.byteLength(key, 'ascii') > 240 || !KEY_PATTERN.test(key)) {
      throw configInvalid()
    }
    return key
  } catch (_) {
    throw configInvalid()
  }
}

module.exports = {
  buildObjectKey
}
