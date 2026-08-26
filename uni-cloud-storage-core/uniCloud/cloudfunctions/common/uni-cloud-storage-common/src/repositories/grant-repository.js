'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-upload-grants'

function repositoryInvalid() {
  return new StorageError('CONFIG_INVALID', 'Grant repository operation failed')
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function firstDocument(result) {
  return result && Array.isArray(result.data) ? result.data[0] : null
}

function compact(document) {
  return Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined))
}

function fromDocument(document) {
  if (!document) return null
  return compact({
    id: document._id,
    grantId: document.grant_id,
    tokenHash: document.token_hash,
    registrationSessionId: document.registration_session_id,
    trustedTransactionId: document.trusted_transaction_id,
    allowedScenes: document.allowed_scenes,
    allowedMimeTypes: document.allowed_mime_types,
    allowedExtensions: document.allowed_extensions,
    maxFileSize: document.max_file_size,
    maxFileCount: document.max_file_count,
    objectKeyPrefix: document.object_key_prefix,
    usedFileCount: document.used_file_count,
    claimedUserId: document.claimed_user_id,
    deviceFingerprintHash: document.device_fingerprint_hash,
    riskLevel: document.risk_level,
    status: document.status,
    issuedAt: document.issued_at,
    expiresAt: document.expires_at,
    usedAt: document.used_at,
    claimedAt: document.claimed_at,
    revokedAt: document.revoked_at,
    createdAt: document.created_at,
    updatedAt: document.updated_at
  })
}

function createDocument(grant) {
  return compact({
    grant_id: grant.grantId,
    token_hash: grant.tokenHash,
    registration_session_id: grant.registrationSessionId,
    trusted_transaction_id: grant.trustedTransactionId,
    allowed_scenes: clone(grant.allowedScenes),
    allowed_mime_types: clone(grant.allowedMimeTypes),
    allowed_extensions: clone(grant.allowedExtensions),
    max_file_size: grant.maxFileSize,
    max_file_count: grant.maxFileCount,
    object_key_prefix: grant.objectKeyPrefix,
    used_file_count: grant.usedFileCount,
    claimed_user_id: grant.claimedUserId,
    device_fingerprint_hash: grant.deviceFingerprintHash,
    risk_level: grant.riskLevel,
    status: grant.status,
    issued_at: grant.issuedAt,
    expires_at: grant.expiresAt,
    used_at: grant.usedAt,
    claimed_at: grant.claimedAt,
    revoked_at: grant.revokedAt,
    created_at: grant.createdAt,
    updated_at: grant.updatedAt
  })
}

function updateDocument(patch) {
  return compact({
    used_file_count: patch.usedFileCount,
    claimed_user_id: patch.claimedUserId,
    status: patch.status,
    used_at: patch.usedAt,
    claimed_at: patch.claimedAt,
    revoked_at: patch.revokedAt,
    updated_at: patch.updatedAt
  })
}

function expectedStatuses(value) {
  const statuses = Array.isArray(value) ? value : [value]
  if (statuses.length === 0 || statuses.some((status) => typeof status !== 'string')) {
    throw repositoryInvalid()
  }
  return statuses
}

function updateCount(result) {
  if (!result) return undefined
  for (const field of ['updated', 'affectedDocs', 'modifiedCount']) {
    if (typeof result[field] === 'number') return result[field]
  }
  return undefined
}

function createGrantRepository(db) {
  if (!db || typeof db.collection !== 'function') throw repositoryInvalid()
  const collection = db.collection(COLLECTION)

  async function get(grantId) {
    const result = await collection.where({ grant_id: grantId }).limit(1).get()
    return fromDocument(firstDocument(result))
  }

  async function getById(id) {
    const result = await collection.doc(id).get()
    return fromDocument(firstDocument(result))
  }

  async function getByTokenHash(tokenHash) {
    const result = await collection.where({ token_hash: tokenHash }).limit(1).get()
    return fromDocument(firstDocument(result))
  }

  async function update(grantId, patch) {
    const document = updateDocument(patch || {})
    if (Object.keys(document).length === 0) return get(grantId)
    const result = await collection.where({ grant_id: grantId }).update(document)
    if (updateCount(result) === 0) return null
    return get(grantId)
  }

  return {
    async create(grant) {
      const existingByToken = await getByTokenHash(grant.tokenHash)
      if (existingByToken) return existingByToken
      const existingById = await get(grant.grantId)
      if (existingById) return existingById
      const document = createDocument(grant)
      try {
        const result = await collection.add(document)
        return fromDocument({ _id: result && result.id, ...document })
      } catch (_) {
        try {
          const concurrent = await getByTokenHash(grant.tokenHash) || await get(grant.grantId)
          if (concurrent) return concurrent
        } catch (_) {
          // Return only the repository's safe error below.
        }
        throw repositoryInvalid()
      }
    },

    get,
    getById,
    getByTokenHash,
    update,

    async listExpirable({ now, limit = 50 } = {}) {
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      const grants = []
      for (const status of ['issued', 'used']) {
        if (grants.length >= bounded) break
        const result = await collection.where({ status }).limit(bounded - grants.length).get()
        grants.push(...(result && Array.isArray(result.data) ? result.data : [])
          .map(fromDocument)
          .filter((grant) => Number.isFinite(grant.expiresAt) && grant.expiresAt <= now))
      }
      return grants.slice(0, bounded)
    },

    async updateStatus(grantId, expected, patch) {
      const current = await get(grantId)
      if (!current || !expectedStatuses(expected).includes(current.status)) return null
      const document = updateDocument(patch || {})
      if (typeof document.status !== 'string') throw repositoryInvalid()
      const result = await collection
        .where({ grant_id: grantId, status: current.status })
        .update(document)
      if (updateCount(result) === 0) return null
      return get(grantId)
    }
  }
}

function createMemoryGrantRepository(initialGrants = []) {
  const records = new Map()
  const ids = new Map()
  const tokenHashes = new Map()

  function store(grant) {
    const document = createDocument(grant)
    const record = fromDocument({ _id: grant.id || grant.grantId, ...document })
    records.set(record.grantId, record)
    ids.set(record.id, record.grantId)
    tokenHashes.set(record.tokenHash, record.grantId)
    return clone(record)
  }

  for (const grant of initialGrants) store(grant)

  async function get(grantId) {
    return clone(records.get(grantId) || null)
  }

  async function getById(id) {
    const grantId = ids.get(id)
    return grantId ? get(grantId) : null
  }

  async function getByTokenHash(tokenHash) {
    const grantId = tokenHashes.get(tokenHash)
    return grantId ? get(grantId) : null
  }

  async function update(grantId, patch) {
    const current = records.get(grantId)
    if (!current) return null
    const safePatch = fromDocument({ _id: current.id, ...createDocument(current), ...updateDocument(patch || {}) })
    return store({ ...current, ...safePatch, id: current.id, grantId: current.grantId })
  }

  return {
    async create(grant) {
      return await getByTokenHash(grant.tokenHash) || await get(grant.grantId) || store(grant)
    },
    get,
    getById,
    getByTokenHash,
    update,
    async listExpirable({ now, limit = 50 } = {}) {
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      return [...records.values()]
        .filter((grant) => ['issued', 'used'].includes(grant.status) &&
          Number.isFinite(grant.expiresAt) && grant.expiresAt <= now)
        .slice(0, bounded)
        .map(clone)
    },
    async updateStatus(grantId, expected, patch) {
      const current = records.get(grantId)
      if (!current || !expectedStatuses(expected).includes(current.status)) return null
      if (!patch || typeof patch.status !== 'string') throw repositoryInvalid()
      return update(grantId, patch)
    }
  }
}

module.exports = {
  createGrantRepository,
  createMemoryGrantRepository
}
