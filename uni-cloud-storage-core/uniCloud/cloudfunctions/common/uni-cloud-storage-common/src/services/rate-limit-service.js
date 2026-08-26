'use strict'

const { StorageError } = require('../contracts/errors')

const WINDOW_MS = 60 * 1000
const DEFAULT_RATE_LIMITS = Object.freeze({
  createUploadTask: 30,
  createAdminUploadTask: 300,
  getUploadPlan: 120,
  getAdminUploadPlan: 1200,
  completeUpload: 30,
  completeAdminUpload: 300,
  getPrivateUrl: 60,
  deleteFile: 20
})

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Rate limit configuration is invalid')
}

function validateLimits(limits) {
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw configInvalid()
  for (const [action, limit] of Object.entries(limits)) {
    if (typeof action !== 'string' || action.length === 0 || !Number.isSafeInteger(limit) || limit <= 0) {
      throw configInvalid()
    }
  }
}

function publicFileSubject({ clientIP, fileId }) {
  if (typeof clientIP !== 'string' || clientIP.length === 0 ||
      typeof fileId !== 'string' || fileId.length === 0) {
    throw configInvalid()
  }
  return `${clientIP}:${fileId}`
}

class RateLimitService {
  constructor({ repo, limits = {}, clock = Date.now }) {
    if (!repo || typeof repo.consumeRateLimit !== 'function' || typeof clock !== 'function') {
      throw configInvalid()
    }
    validateLimits(limits)
    this.repo = repo
    this.limits = Object.freeze({ ...DEFAULT_RATE_LIMITS, ...limits })
    this.clock = clock
  }

  async consumeRateLimit(subject, action) {
    if (typeof subject !== 'string' || subject.length === 0 ||
        typeof action !== 'string' || !Number.isSafeInteger(this.limits[action])) {
      throw configInvalid()
    }
    const now = this.clock()
    const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS
    const limit = this.limits[action]
    const result = await this.repo.consumeRateLimit({ subject, action, windowStart, limit, now })
    if (!result.allowed) {
      throw new StorageError('RATE_LIMITED', 'Rate limit exceeded', true, {
        retryAfterMs: Math.max(1, windowStart + WINDOW_MS - now)
      })
    }
    return {
      limit,
      remaining: Math.max(0, limit - result.count),
      resetAt: windowStart + WINDOW_MS
    }
  }
}

module.exports = {
  RateLimitService,
  DEFAULT_RATE_LIMITS,
  publicFileSubject
}
