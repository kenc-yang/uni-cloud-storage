'use strict'

const { StorageError } = require('../contracts/errors')
const { createCredentialHint, redactProvider } = require('./redaction')
const { normalizeRefererWhitelist } = require('../providers/referer-whitelist')

const CONFIG_FIELDS = [
  'name',
  'provider',
  'bucket',
  'region',
  'endpoint',
  'publicDomain',
  'allowHttpTestDomain',
  'bucketAccessMode',
  'refererWhitelist',
  'allowEmptyReferer'
]
const ACCESS_KEY_FIELDS = ['accessKeyId', 'accessKey', 'secretId']
const QINIU_TEST_DOMAIN_SUFFIXES = Object.freeze([
  'clouddn.com',
  'qiniucdn.com',
  'qiniudn.com',
  'qnssl.com',
  'qbox.me'
])

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Storage configuration is invalid')
}

function actorId(actor) {
  if (typeof actor === 'string' && actor.length > 0) {
    return actor
  }
  if (!actor || typeof actor !== 'object') {
    throw configInvalid()
  }
  const value = actor.userId || actor.uid || actor._id
  if (typeof value !== 'string' || value.length === 0) {
    throw configInvalid()
  }
  return value
}

function validateCredentials(credentials) {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw configInvalid()
  }
  const values = Object.values(credentials)
  if (values.length === 0 || values.some((value) => typeof value !== 'string' || value.length === 0)) {
    throw configInvalid()
  }
  const accessKey = ACCESS_KEY_FIELDS
    .map((field) => credentials[field])
    .find((value) => typeof value === 'string' && value.length > 0)
  if (!accessKey) {
    throw configInvalid()
  }
  return accessKey
}

function isQiniuTestDomain(hostname) {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')
  return QINIU_TEST_DOMAIN_SUFFIXES.some((suffix) =>
    normalized === suffix || normalized.endsWith(`.${suffix}`)
  )
}

function validateHttpTestDomainOptIn(input) {
  if (input.allowHttpTestDomain !== undefined && typeof input.allowHttpTestDomain !== 'boolean') {
    throw configInvalid()
  }
  const publicDomain = typeof input.publicDomain === 'string' ? input.publicDomain.trim() : ''
  const optIn = input.allowHttpTestDomain === true
  if (!optIn && !/^http:/i.test(publicDomain)) return

  let url
  try {
    url = new URL(publicDomain)
  } catch (_) {
    throw configInvalid()
  }
  if (!optIn || input.provider !== 'qiniu-kodo' || url.protocol !== 'http:' ||
      !isQiniuTestDomain(url.hostname) || url.username || url.password ||
      url.search || url.hash || !['', '/'].includes(url.pathname)) {
    throw configInvalid()
  }
}

function copyConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw configInvalid()
  }
  validateHttpTestDomainOptIn(input)
  if (input.allowEmptyReferer !== undefined && typeof input.allowEmptyReferer !== 'boolean') {
    throw configInvalid()
  }
  const config = {}
  for (const field of CONFIG_FIELDS) {
    if (input[field] !== undefined) {
      config[field] = input[field]
    }
  }
  config.allowHttpTestDomain = input.allowHttpTestDomain === true
  const whitelist = normalizeRefererWhitelist(input.refererWhitelist)
  if (whitelist !== undefined) config.refererWhitelist = whitelist
  return config
}

class ConfigService {
  constructor({ repo, configMetaRepo, crypto, healthChecker, clock = Date.now }) {
    if (!repo ||
        typeof repo.getPublished !== 'function' ||
        typeof repo.getDraft !== 'function' ||
        typeof repo.saveDraft !== 'function' ||
        typeof repo.publishDraftAtomically !== 'function' ||
        !configMetaRepo || typeof configMetaRepo.increment !== 'function' ||
        !crypto || typeof crypto.encrypt !== 'function' || typeof crypto.decrypt !== 'function' ||
        typeof healthChecker !== 'function' || typeof clock !== 'function') {
      throw configInvalid()
    }
    this.repo = repo
    this.configMetaRepo = configMetaRepo
    this.crypto = crypto
    this.healthChecker = healthChecker
    this.clock = clock
  }

  async saveDraft(providerId, input, actor) {
    try {
      if (typeof providerId !== 'string' || providerId.length === 0) {
        throw configInvalid()
      }
      const updatedBy = actorId(actor)
      const accessKey = validateCredentials(input && input.credentials)
      const now = this.clock()
      const existing = await this.repo.getPublished(providerId)
      const credentialsCiphertext = this.crypto.encrypt(input.credentials)
      const draft = {
        providerId,
        ...copyConfig(input),
        credentialsCiphertext,
        credentialHint: createCredentialHint(accessKey),
        credentialKeyVersion: credentialsCiphertext.keyVersion,
        configStatus: 'draft',
        enabled: false,
        healthStatus: 'unchecked',
        configRevision: existing ? existing.configRevision : 0,
        createdBy: existing ? existing.createdBy : updatedBy,
        updatedBy,
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now
      }
      const saved = await this.repo.saveDraft(providerId, draft)
      return redactProvider(saved)
    } catch (error) {
      if (error instanceof StorageError && error.code === 'CONFIG_INVALID') {
        throw error
      }
      throw configInvalid()
    }
  }

  async publish(providerId, actor) {
    try {
      if (typeof providerId !== 'string' || providerId.length === 0) {
        throw configInvalid()
      }
      const updatedBy = actorId(actor)
      const draft = await this.repo.getDraft(providerId)
      if (!draft) {
        throw configInvalid()
      }
      const credentials = this.crypto.decrypt(draft.credentialsCiphertext)
      let health
      try {
        health = await this.healthChecker({
          ...redactProvider(draft),
          credentials
        })
      } catch (_) {
        throw configInvalid()
      }
      if (!health || health.ok !== true) {
        throw configInvalid()
      }

      const published = await this.repo.publishDraftAtomically(providerId, {
        actorId: updatedBy,
        healthCheckedAt: this.clock(),
        configMetaRepo: this.configMetaRepo
      })
      return redactProvider(published)
    } catch (error) {
      if (error instanceof StorageError && error.code === 'CONFIG_INVALID') {
        throw error
      }
      throw configInvalid()
    }
  }

  async decryptPublished(providerId) {
    try {
      if (typeof providerId !== 'string' || providerId.length === 0) {
        throw configInvalid()
      }
      const published = await this.repo.getPublished(providerId)
      if (!published || published.configStatus !== 'published') {
        throw configInvalid()
      }
      return this.crypto.decrypt(published.credentialsCiphertext)
    } catch (error) {
      if (error instanceof StorageError && error.code === 'CONFIG_INVALID') {
        throw error
      }
      throw configInvalid()
    }
  }
}

module.exports = {
  ConfigService
}
