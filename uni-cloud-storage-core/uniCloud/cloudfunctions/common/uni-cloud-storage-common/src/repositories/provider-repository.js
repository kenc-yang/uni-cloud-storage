'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-provider-instances'

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Storage configuration is invalid')
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function draftId(providerId) {
  return `${providerId}:draft`
}

function envelopeFromDocument(document) {
  return {
    algorithm: document.credential_algorithm,
    keyVersion: document.credential_key_version,
    iv: document.credentials_iv,
    ciphertext: document.credentials_ciphertext,
    authTag: document.credentials_auth_tag
  }
}

function fromDocument(document, providerId) {
  if (!document) {
    return null
  }
  return {
    providerId: providerId || String(document._id || '').replace(/:draft$/, ''),
    name: document.name,
    provider: document.provider,
    bucket: document.bucket,
    region: document.region,
    endpoint: document.endpoint,
    publicDomain: document.public_domain,
    allowHttpTestDomain: document.allow_http_test_domain === true,
    bucketAccessMode: document.bucket_access_mode,
    ...(Array.isArray(document.referer_whitelist)
      ? { refererWhitelist: document.referer_whitelist }
      : {}),
    ...(typeof document.allow_empty_referer === 'boolean'
      ? { allowEmptyReferer: document.allow_empty_referer }
      : {}),
    credentialsCiphertext: envelopeFromDocument(document),
    credentialHint: document.credential_hint,
    credentialKeyVersion: document.credential_key_version,
    configStatus: document.config_status,
    enabled: document.enabled,
    healthStatus: document.health_status,
    healthErrorCode: document.health_error_code,
    healthCheckedAt: document.health_checked_at,
    configRevision: document.config_revision,
    createdBy: document.created_by,
    updatedBy: document.updated_by,
    createdAt: document.created_at,
    updatedAt: document.updated_at
  }
}

function toDocument(provider) {
  const sealed = provider.credentialsCiphertext
  const document = {
    name: provider.name,
    provider: provider.provider,
    bucket: provider.bucket,
    region: provider.region,
    allow_http_test_domain: provider.allowHttpTestDomain === true,
    bucket_access_mode: provider.bucketAccessMode,
    credential_algorithm: sealed.algorithm,
    credentials_iv: sealed.iv,
    credentials_ciphertext: sealed.ciphertext,
    credentials_auth_tag: sealed.authTag,
    credential_hint: provider.credentialHint,
    credential_key_version: sealed.keyVersion,
    config_status: provider.configStatus,
    enabled: provider.enabled,
    health_status: provider.healthStatus,
    config_revision: provider.configRevision,
    created_by: provider.createdBy,
    updated_by: provider.updatedBy,
    created_at: provider.createdAt,
    updated_at: provider.updatedAt
  }
  const optional = {
    endpoint: provider.endpoint,
    public_domain: provider.publicDomain,
    referer_whitelist: provider.refererWhitelist,
    allow_empty_referer: provider.allowEmptyReferer,
    health_error_code: provider.healthErrorCode,
    health_checked_at: provider.healthCheckedAt
  }
  for (const [field, value] of Object.entries(optional)) {
    if (value !== undefined) {
      document[field] = value
    }
  }
  return document
}

function firstDocument(result) {
  if (!result || !result.data) return null
  return Array.isArray(result.data) ? result.data[0] : result.data
}

function pageInput(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function providerQuery(input) {
  const query = {}
  if (['draft', 'published'].includes(input && input.configStatus)) query.config_status = input.configStatus
  if (typeof (input && input.enabled) === 'boolean') query.enabled = input.enabled
  if (['unchecked', 'healthy', 'unhealthy'].includes(input && input.healthStatus)) query.health_status = input.healthStatus
  if (['aliyun-oss', 'qiniu-kodo', 'tencent-cos'].includes(input && input.provider)) query.provider = input.provider
  return query
}

function totalFromCount(result, fallback) {
  return result && typeof result.total === 'number' ? result.total : fallback
}

function createProviderRepository(db) {
  if (!db || typeof db.collection !== 'function' || typeof db.startTransaction !== 'function') {
    throw configInvalid()
  }

  async function getById(source, id, providerId) {
    const result = await source.collection(COLLECTION).doc(id).get()
    return fromDocument(firstDocument(result), providerId)
  }

  return {
    async getPublished(providerId) {
      return getById(db, providerId, providerId)
    },

    async getDraft(providerId) {
      return getById(db, draftId(providerId), providerId)
    },

    async saveDraft(providerId, draft) {
      await db.collection(COLLECTION).doc(draftId(providerId)).set(toDocument(draft))
      return clone(draft)
    },

    async list(input = {}) {
      const pagination = pageInput(input)
      const query = providerQuery(input)
      const collection = db.collection(COLLECTION)
      const source = Object.keys(query).length > 0 ? collection.where(query) : collection
      const countResult = typeof source.count === 'function' ? await source.count() : null
      let request = source
      if (typeof request.orderBy === 'function') request = request.orderBy('updated_at', 'desc')
      if (typeof request.skip === 'function') request = request.skip((pagination.page - 1) * pagination.pageSize)
      if (typeof request.limit === 'function') request = request.limit(pagination.pageSize)
      const result = await request.get()
      const documents = result && Array.isArray(result.data) ? result.data : []
      return {
        items: documents.map((document) => fromDocument(document)),
        total: totalFromCount(countResult, documents.length),
        ...pagination
      }
    },

    async listByCredentialKeyVersion(keyVersion, limit = 50) {
      if (typeof keyVersion !== 'string' || keyVersion.length === 0) throw configInvalid()
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      const result = await db.collection(COLLECTION)
        .where({ credential_key_version: keyVersion, config_status: 'published' })
        .limit(bounded)
        .get()
      return (result && Array.isArray(result.data) ? result.data : []).map((document) => fromDocument(document))
    },

    async updateCredentialsConditionally(providerId, expectedVersion, sealed, options = {}) {
      if (typeof providerId !== 'string' || providerId.length === 0 ||
          typeof expectedVersion !== 'string' || !sealed || sealed.keyVersion === expectedVersion) {
        throw configInvalid()
      }
      const current = await getById(db, providerId, providerId)
      if (!current || current.credentialsCiphertext.keyVersion !== expectedVersion) return null
      const nextRevision = current.configRevision + 1
      const result = await db.collection(COLLECTION)
        .where({
          _id: providerId,
          credential_key_version: expectedVersion,
          config_revision: current.configRevision
        })
        .update({
          credential_algorithm: sealed.algorithm,
          credentials_iv: sealed.iv,
          credentials_ciphertext: sealed.ciphertext,
          credentials_auth_tag: sealed.authTag,
          credential_key_version: sealed.keyVersion,
          config_revision: nextRevision,
          updated_at: options.now
        })
      const count = result && [result.updated, result.affectedDocs, result.modifiedCount]
        .find((value) => typeof value === 'number')
      if (count === 0) return null
      return getById(db, providerId, providerId)
    },

    async setPublishedEnabled(providerId, enabled, options = {}) {
      if (typeof providerId !== 'string' || providerId.length === 0 || typeof enabled !== 'boolean') {
        throw configInvalid()
      }
      const current = await getById(db, providerId, providerId)
      if (!current || current.configStatus !== 'published') return null
      const document = {
        enabled,
        updated_at: options.now,
        updated_by: options.actorId
      }
      await db.collection(COLLECTION).doc(providerId).update(
        Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined))
      )
      return { ...current, enabled, updatedAt: options.now, updatedBy: options.actorId }
    },

    async publishDraftAtomically(providerId, options) {
      const transaction = await db.startTransaction()
      try {
        const draft = await getById(transaction, draftId(providerId), providerId)
        if (!draft) {
          throw configInvalid()
        }
        const published = await getById(transaction, providerId, providerId)
        const next = {
          ...draft,
          configStatus: 'published',
          enabled: true,
          healthStatus: 'healthy',
          healthErrorCode: undefined,
          healthCheckedAt: options.healthCheckedAt,
          configRevision: (published ? published.configRevision : 0) + 1,
          createdBy: published ? published.createdBy : draft.createdBy,
          createdAt: published ? published.createdAt : draft.createdAt,
          updatedBy: options.actorId,
          updatedAt: options.healthCheckedAt
        }
        await transaction.collection(COLLECTION).doc(providerId).set(toDocument(next))
        await transaction.collection(COLLECTION).doc(draftId(providerId)).remove()
        await options.configMetaRepo.increment({
          transaction,
          actorId: options.actorId,
          now: options.healthCheckedAt
        })
        await transaction.commit()
        return clone(next)
      } catch (error) {
        try {
          await transaction.rollback()
        } catch (_) {
          // Preserve the original safe failure.
        }
        if (error instanceof StorageError && error.code === 'CONFIG_INVALID') {
          throw error
        }
        throw configInvalid()
      }
    }
  }
}

function createMemoryProviderRepository(initialPublished) {
  const published = new Map()
  const drafts = new Map()
  if (initialPublished) {
    published.set(initialPublished.providerId, clone(initialPublished))
  }

  return {
    async getPublished(providerId) {
      return clone(published.get(providerId) || null)
    },

    async getDraft(providerId) {
      return clone(drafts.get(providerId) || null)
    },

    async saveDraft(providerId, draft) {
      drafts.set(providerId, clone(draft))
      return clone(draft)
    },

    async list(input = {}) {
      const pagination = pageInput(input)
      const query = providerQuery(input)
      const matches = [...published.values(), ...drafts.values()].filter((provider) =>
        Object.entries(query).every(([field, value]) => {
          const camel = {
            config_status: 'configStatus',
            health_status: 'healthStatus'
          }[field] || field
          return provider[camel] === value
        })
      )
      const offset = (pagination.page - 1) * pagination.pageSize
      return {
        items: matches.slice(offset, offset + pagination.pageSize).map(clone),
        total: matches.length,
        ...pagination
      }
    },

    async listByCredentialKeyVersion(keyVersion, limit = 50) {
      if (typeof keyVersion !== 'string' || keyVersion.length === 0) throw configInvalid()
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      return [...published.values()]
        .filter((provider) => provider.credentialsCiphertext &&
          provider.credentialsCiphertext.keyVersion === keyVersion)
        .slice(0, bounded)
        .map(clone)
    },

    async updateCredentialsConditionally(providerId, expectedVersion, sealed, options = {}) {
      const current = published.get(providerId)
      if (!current || !current.credentialsCiphertext ||
          current.credentialsCiphertext.keyVersion !== expectedVersion) return null
      const next = {
        ...current,
        credentialsCiphertext: clone(sealed),
        credentialKeyVersion: sealed.keyVersion,
        configRevision: current.configRevision + 1,
        ...(options.now !== undefined ? { updatedAt: options.now } : {})
      }
      published.set(providerId, clone(next))
      return clone(next)
    },

    async setPublishedEnabled(providerId, enabled, options = {}) {
      if (typeof providerId !== 'string' || providerId.length === 0 || typeof enabled !== 'boolean') {
        throw configInvalid()
      }
      const current = published.get(providerId)
      if (!current || current.configStatus !== 'published') return null
      const next = {
        ...current,
        enabled,
        ...(options.now !== undefined ? { updatedAt: options.now } : {}),
        ...(options.actorId !== undefined ? { updatedBy: options.actorId } : {})
      }
      published.set(providerId, clone(next))
      return clone(next)
    },

    async publishDraftAtomically(providerId, options) {
      const draft = drafts.get(providerId)
      if (!draft || !options.configMetaRepo) {
        throw configInvalid()
      }
      const previousPublished = clone(published.get(providerId) || null)
      const previousDraft = clone(draft)
      const metaSnapshot = typeof options.configMetaRepo.snapshot === 'function'
        ? options.configMetaRepo.snapshot()
        : null
      const next = {
        ...clone(draft),
        configStatus: 'published',
        enabled: true,
        healthStatus: 'healthy',
        healthErrorCode: undefined,
        healthCheckedAt: options.healthCheckedAt,
        configRevision: (previousPublished ? previousPublished.configRevision : 0) + 1,
        createdBy: previousPublished ? previousPublished.createdBy : draft.createdBy,
        createdAt: previousPublished ? previousPublished.createdAt : draft.createdAt,
        updatedBy: options.actorId,
        updatedAt: options.healthCheckedAt
      }

      try {
        published.set(providerId, clone(next))
        drafts.delete(providerId)
        await options.configMetaRepo.increment({
          actorId: options.actorId,
          now: options.healthCheckedAt
        })
        return clone(next)
      } catch (_) {
        if (previousPublished) {
          published.set(providerId, previousPublished)
        } else {
          published.delete(providerId)
        }
        drafts.set(providerId, previousDraft)
        if (metaSnapshot && typeof options.configMetaRepo.restore === 'function') {
          options.configMetaRepo.restore(metaSnapshot)
        }
        throw configInvalid()
      }
    }
  }
}

module.exports = {
  createProviderRepository,
  createMemoryProviderRepository
}
