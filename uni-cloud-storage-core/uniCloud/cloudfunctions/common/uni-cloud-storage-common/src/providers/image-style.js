'use strict'

const { StorageError } = require('../contracts/errors')

// 统一图片处理抽象:只允许白名单字段,服务端构造厂商表达式,绝不透传客户端字符串。
const IMAGE_STYLE_FIELDS = Object.freeze(['resize', 'quality', 'format'])
const RESIZE_FIELDS = Object.freeze(['width', 'height'])
const IMAGE_FORMATS = Object.freeze(['jpg', 'png', 'webp'])
const MAX_EDGE = 4096

function invalid() {
  return new StorageError('CONFIG_INVALID', 'Image style is invalid')
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function edge(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_EDGE) throw invalid()
  return value
}

function normalizeImageStyle(style) {
  if (style === undefined) return undefined
  if (!isRecord(style) ||
      Object.keys(style).some((field) => !IMAGE_STYLE_FIELDS.includes(field))) {
    throw invalid()
  }
  const normalized = {}
  if (style.resize !== undefined) {
    if (!isRecord(style.resize) ||
        Object.keys(style.resize).some((field) => !RESIZE_FIELDS.includes(field)) ||
        (style.resize.width === undefined && style.resize.height === undefined)) {
      throw invalid()
    }
    normalized.resize = {}
    if (style.resize.width !== undefined) normalized.resize.width = edge(style.resize.width)
    if (style.resize.height !== undefined) normalized.resize.height = edge(style.resize.height)
  }
  if (style.quality !== undefined) {
    if (!Number.isSafeInteger(style.quality) || style.quality < 1 || style.quality > 100) {
      throw invalid()
    }
    normalized.quality = style.quality
  }
  if (style.format !== undefined) {
    if (!IMAGE_FORMATS.includes(style.format)) throw invalid()
    normalized.format = style.format
  }
  if (Object.keys(normalized).length === 0) throw invalid()
  return normalized
}

function ossImageProcess(style) {
  const normalized = normalizeImageStyle(style)
  const parts = []
  if (normalized.resize) {
    let resize = 'resize,m_lfit'
    if (normalized.resize.width !== undefined) resize += `,w_${normalized.resize.width}`
    if (normalized.resize.height !== undefined) resize += `,h_${normalized.resize.height}`
    parts.push(resize)
  }
  if (normalized.quality !== undefined) parts.push(`quality,q_${normalized.quality}`)
  if (normalized.format !== undefined) parts.push(`format,${normalized.format}`)
  return `image/${parts.join('/')}`
}

function kodoImageView(style) {
  const normalized = normalizeImageStyle(style)
  let expression = 'imageView2/2'
  if (normalized.resize && normalized.resize.width !== undefined) {
    expression += `/w/${normalized.resize.width}`
  }
  if (normalized.resize && normalized.resize.height !== undefined) {
    expression += `/h/${normalized.resize.height}`
  }
  if (normalized.quality !== undefined) expression += `/q/${normalized.quality}`
  if (normalized.format !== undefined) expression += `/format/${normalized.format}`
  return expression
}

function cosImageMogr(style) {
  const normalized = normalizeImageStyle(style)
  const parts = []
  if (normalized.resize) {
    const width = normalized.resize.width === undefined ? '' : normalized.resize.width
    const height = normalized.resize.height === undefined ? '' : normalized.resize.height
    parts.push(`thumbnail/${width}x${height}`)
  }
  if (normalized.quality !== undefined) parts.push(`quality/${normalized.quality}`)
  if (normalized.format !== undefined) parts.push(`format/${normalized.format}`)
  return `imageMogr2/${parts.join('/')}`
}

module.exports = {
  IMAGE_FORMATS,
  normalizeImageStyle,
  ossImageProcess,
  kodoImageView,
  cosImageMogr
}
