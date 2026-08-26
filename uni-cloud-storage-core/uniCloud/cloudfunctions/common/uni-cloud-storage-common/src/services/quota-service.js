'use strict'

const { StorageError } = require('../contracts/errors')

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Quota input is invalid')
}

function positiveInteger(value, allowZero = false) {
  return Number.isSafeInteger(value) && (allowZero ? value >= 0 : value > 0)
}

function validateInput(input, requireLimits) {
  if (!input || typeof input.userId !== 'string' || input.userId.length === 0 ||
      typeof input.scene !== 'string' || input.scene.length === 0 ||
      typeof input.taskId !== 'string' || input.taskId.length === 0 ||
      (input.bytes !== undefined && !positiveInteger(input.bytes, true)) ||
      (requireLimits && !positiveInteger(input.bytes, true))) {
    throw configInvalid()
  }
  if (requireLimits && (!positiveInteger(input.limitBytes, true) ||
      !positiveInteger(input.limitFiles, true) || !positiveInteger(input.maxActiveTasks, true))) {
    throw configInvalid()
  }
}

function utcDay(now) {
  const date = new Date(now)
  if (Number.isNaN(date.getTime())) throw configInvalid()
  return date.toISOString().slice(0, 10)
}

class QuotaService {
  constructor({ repo, clock = Date.now }) {
    if (!repo || typeof repo.mutateQuota !== 'function' || typeof clock !== 'function') {
      throw configInvalid()
    }
    this.repo = repo
    this.clock = clock
  }

  async reserve(input) {
    return this._mutate('reserve', input, true)
  }

  async commit(input) {
    return this._mutate('commit', input, false)
  }

  async release(input) {
    return this._mutate('release', input, false)
  }

  async _mutate(type, input, requireLimits) {
    validateInput(input, requireLimits)
    const now = this.clock()
    return this.repo.mutateQuota({
      type,
      key: { userId: input.userId, day: utcDay(now), scene: input.scene },
      bytes: input.bytes === undefined ? 0 : input.bytes,
      taskId: input.taskId,
      limits: requireLimits ? {
        limitBytes: input.limitBytes,
        limitFiles: input.limitFiles,
        maxActiveTasks: input.maxActiveTasks
      } : undefined,
      now
    })
  }
}

module.exports = {
  QuotaService
}
