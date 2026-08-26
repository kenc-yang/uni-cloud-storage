'use strict'

const crypto = require('node:crypto')
const { StorageError } = require('../contracts/errors')

const DEFAULT_GRANT_READ_RETRY_DELAYS = Object.freeze([50, 150, 300])

function grantInvalid() { return new StorageError('UPLOAD_GRANT_INVALID', 'Upload grant is invalid') }
function invalid() { return new StorageError('CONFIG_INVALID', 'Upload grant configuration is invalid') }
function text(value) { return typeof value === 'string' ? value.trim() : '' }
function normalizedExt(value) { return text(value).toLowerCase().replace(/^\.+/, '') }
function hash(value) { return crypto.createHash('sha256').update(value).digest('base64url') }
function id(bytes) { return `grant-${hash(Buffer.from(bytes).toString('base64url')).slice(0, 32)}` }
function actorId(context) { return text(context && (context.actorId || context.userId || context.uid || context.serviceId)) }
function mimeMatches(pattern, mime) {
  const normalized = text(pattern).toLowerCase()
  return normalized === '*/*' || normalized === '*' ||
    (normalized.endsWith('/*') ? mime.startsWith(normalized.slice(0, -1)) : normalized === mime)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

class GrantService {
  constructor({
    grantRepo,
    fileRepo,
    auditRepo,
    upload,
    uploadService,
    clock = Date.now,
    randomBytes = crypto.randomBytes,
    sleep: wait = sleep,
    grantReadRetryDelays = DEFAULT_GRANT_READ_RETRY_DELAYS
  } = {}) {
    if (!grantRepo || typeof grantRepo.create !== 'function' || typeof grantRepo.getByTokenHash !== 'function' ||
        !fileRepo || typeof fileRepo.get !== 'function' || !auditRepo || typeof auditRepo.append !== 'function' ||
        !(upload || uploadService) || typeof (upload || uploadService).createGrantUploadTask !== 'function' ||
        typeof clock !== 'function' || typeof randomBytes !== 'function' || typeof wait !== 'function' ||
        !Array.isArray(grantReadRetryDelays) || grantReadRetryDelays.length > 5 ||
        grantReadRetryDelays.some((delay) => !Number.isSafeInteger(delay) || delay < 0 || delay > 1000)) throw invalid()
    this.grantRepo = grantRepo
    this.fileRepo = fileRepo
    this.auditRepo = auditRepo
    this.upload = upload || uploadService
    this.clock = clock
    this.randomBytes = randomBytes
    this.sleep = wait
    this.grantReadRetryDelays = [...grantReadRetryDelays]
  }

  async issue(policy, trustedContext) {
    const trustedActor = actorId(trustedContext)
    if (!trustedActor) throw grantInvalid()
    const normalized = this._policy(policy)
    const token = Buffer.from(this.randomBytes(32)).toString('base64url')
    if (!token) throw invalid()
    const now = this.clock()
    const grantId = id(this.randomBytes(18))
    const record = await this.grantRepo.create({
      grantId,
      tokenHash: hash(token),
      registrationSessionId: text(trustedContext.registrationSessionId) || undefined,
      trustedTransactionId: text(trustedContext.trustedTransactionId) || undefined,
      allowedScenes: normalized.allowedScenes,
      allowedMimeTypes: normalized.allowedMimeTypes,
      allowedExtensions: normalized.allowedExtensions,
      maxFileSize: normalized.maxFileSize,
      maxFileCount: normalized.maxFileCount,
      objectKeyPrefix: normalized.objectKeyPrefix,
      usedFileCount: 0,
      deviceFingerprintHash: text(trustedContext.deviceFingerprintHash) || undefined,
      riskLevel: text(trustedContext.riskLevel) || undefined,
      status: 'issued',
      issuedAt: now,
      expiresAt: normalized.expiresAt || now + normalized.expiresIn * 1000,
      createdAt: now,
      updatedAt: now
    })
    await this._audit('issue_upload_grant', record.grantId, trustedContext, 'succeeded')
    return { grantId: record.grantId, token, expiresAt: record.expiresAt }
  }

  async consumeAndCreateTask(token, input, trustedContext = {}) {
    if (!text(token)) throw grantInvalid()
    const grant = await this._getGrantAfterIssue(hash(token))
    if (!grant || grant.status !== 'issued' || grant.expiresAt <= this.clock()) throw grantInvalid()
    this._trusted(grant, trustedContext)
    this._allows(grant, input)
    const now = this.clock()
    const used = await this.grantRepo.updateStatus(grant.grantId, 'issued', {
      status: 'used', usedFileCount: 1, usedAt: now, updatedAt: now
    })
    if (!used) throw grantInvalid()
    const result = await this.upload.createGrantUploadTask(used, input)
    await this._audit('consume_upload_grant', grant.grantId, trustedContext, 'succeeded')
    return {
      ...result,
      fileId: result.fileId || (result.file && result.file.fileId),
      objectKey: result.objectKey || (result.file && result.file.objectKey),
      grantId: grant.grantId
    }
  }

  async _getGrantAfterIssue(tokenHash) {
    for (let attempt = 0; attempt <= this.grantReadRetryDelays.length; attempt += 1) {
      const grant = await this.grantRepo.getByTokenHash(tokenHash)
      if (grant) return grant
      if (attempt < this.grantReadRetryDelays.length) {
        await this.sleep(this.grantReadRetryDelays[attempt])
      }
    }
    return null
  }

  async claim(fileId, userId, trustedContext) {
    if (!text(fileId) || !text(userId) || !actorId(trustedContext)) throw grantInvalid()
    const file = await this.fileRepo.get(fileId)
    if (!file || !text(file.grantId) || file.userId) throw grantInvalid()
    const grant = await this.grantRepo.get(file.grantId)
    if (!grant || grant.status !== 'used') throw grantInvalid()
    this._trusted(grant, trustedContext)
    const now = this.clock()
    const claimedGrant = await this.grantRepo.updateStatus(grant.grantId, 'used', {
      status: 'claimed', claimedUserId: userId, claimedAt: now, updatedAt: now
    })
    if (!claimedGrant) throw grantInvalid()
    let claimedFile
    try {
      claimedFile = await this.fileRepo.update(file.fileId, {
        userId,
        claimedAt: now,
        updatedAt: now
      })
      if (!claimedFile) throw grantInvalid()
    } catch (_) {
      await this.grantRepo.updateStatus(grant.grantId, 'claimed', {
        status: 'used',
        updatedAt: this.clock()
      })
      throw grantInvalid()
    }
    await this._audit('claim_uploaded_file', grant.grantId, trustedContext, 'succeeded')
    return this._safeClaim(claimedFile)
  }

  async revoke(grantId, trustedContext) {
    if (!text(grantId) || !actorId(trustedContext)) throw grantInvalid()
    const grant = await this.grantRepo.get(grantId)
    if (!grant || !['issued', 'used'].includes(grant.status)) throw grantInvalid()
    this._trusted(grant, trustedContext)
    const now = this.clock()
    const revoked = await this.grantRepo.updateStatus(grantId, grant.status, {
      status: 'revoked', revokedAt: now, updatedAt: now
    })
    if (!revoked) throw grantInvalid()
    await this._audit('revoke_upload_grant', grantId, trustedContext, 'succeeded')
    return { grantId, status: 'revoked', revokedAt: revoked.revokedAt }
  }

  issueUploadGrant(policy, trustedContext) { return this.issue(policy, trustedContext) }
  claimUploadedFile(fileId, userId, trustedContext) { return this.claim(fileId, userId, trustedContext) }
  revokeUploadGrant(grantId, trustedContext) { return this.revoke(grantId, trustedContext) }

  _policy(policy) {
    const arrays = ['allowedScenes', 'allowedMimeTypes', 'allowedExtensions']
    if (!policy || arrays.some((field) => !Array.isArray(policy[field]) || policy[field].length === 0 ||
        policy[field].some((value) => !text(value))) || !Number.isSafeInteger(policy.maxFileSize) ||
        policy.maxFileSize < 0 || !Number.isSafeInteger(policy.maxFileCount) || policy.maxFileCount !== 1 ||
        !text(policy.objectKeyPrefix) || (!Number.isSafeInteger(policy.expiresIn) && !Number.isSafeInteger(policy.expiresAt))) {
      throw grantInvalid()
    }
    const prefix = text(policy.objectKeyPrefix).replace(/^\/+|\/+$/g, '')
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(prefix) || prefix.includes('..')) throw grantInvalid()
    if (policy.expiresIn !== undefined && (policy.expiresIn <= 0 || policy.expiresIn > 24 * 60 * 60)) throw grantInvalid()
    if (policy.expiresAt !== undefined && policy.expiresAt <= this.clock()) throw grantInvalid()
    return {
      allowedScenes: policy.allowedScenes.map(text),
      allowedMimeTypes: policy.allowedMimeTypes.map((value) => text(value).toLowerCase()),
      allowedExtensions: policy.allowedExtensions.map(normalizedExt),
      maxFileSize: policy.maxFileSize,
      maxFileCount: 1,
      objectKeyPrefix: prefix,
      expiresIn: policy.expiresIn,
      expiresAt: policy.expiresAt
    }
  }

  _allows(grant, input) {
    const scene = text(input && input.scene)
    const mime = text(input && input.mimeType).toLowerCase()
    const ext = normalizedExt(input && input.extension)
    const size = input && input.size
    if (!grant.allowedScenes.includes(scene) || !grant.allowedMimeTypes.some((item) => mimeMatches(item, mime)) ||
        !grant.allowedExtensions.map(normalizedExt).includes(ext) || !Number.isSafeInteger(size) || size < 0 ||
        size > grant.maxFileSize || Number(grant.usedFileCount || 0) >= grant.maxFileCount) throw grantInvalid()
  }

  _trusted(grant, context) {
    const comparisons = [
      ['registrationSessionId', grant.registrationSessionId],
      ['trustedTransactionId', grant.trustedTransactionId],
      ['deviceFingerprintHash', grant.deviceFingerprintHash],
      ['riskLevel', grant.riskLevel]
    ]
    for (const [field, expected] of comparisons) {
      if (expected !== undefined && text(context && context[field]) !== expected) throw grantInvalid()
    }
  }

  _safeClaim(file) {
    return {
      fileId: file.fileId,
      userId: file.userId,
      objectKey: file.objectKey,
      status: file.status,
      claimedAt: file.claimedAt
    }
  }

  async _audit(action, targetId, context, result) {
    await this.auditRepo.append({
      actorId: actorId(context) || 'anonymous',
      action,
      targetType: 'upload_grant',
      targetId,
      result,
      requestId: text(context && context.requestId) || undefined,
      createdAt: this.clock()
    })
  }
}

module.exports = { GrantService }
