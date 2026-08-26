'use strict'

const { StorageError } = require('../contracts/errors')

// 防盗链 Referer 白名单是「管理员声明 + 健康探针验证」模型:
// 实际拦截规则仍在厂商控制台/CDN 配置,插件不代写 Bucket 策略(最小权限约束),
// 但探针会验证声明与线上行为一致,防止「以为配了防盗链其实没配」。
const DOMAIN_PATTERN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i
const MAX_ENTRIES = 20

function invalid() {
  return new StorageError('CONFIG_INVALID', 'Referer whitelist is invalid')
}

function normalizeRefererWhitelist(value) {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ENTRIES) throw invalid()
  return value.map((entry) => {
    const trimmed = typeof entry === 'string' ? entry.trim().toLowerCase() : ''
    if (!DOMAIN_PATTERN.test(trimmed)) throw invalid()
    return trimmed
  })
}

function refererFromPattern(pattern) {
  const host = pattern.startsWith('*.') ? `ucsp-probe.${pattern.slice(2)}` : pattern
  return `https://${host}/`
}

module.exports = {
  normalizeRefererWhitelist,
  refererFromPattern
}
