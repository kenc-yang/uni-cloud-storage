'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-files'

function repositoryInvalid() {
  return new StorageError('CONFIG_INVALID', 'File repository operation failed')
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
    fileId: document.file_id,
    userId: document.user_id,
    grantId: document.grant_id,
    scene: document.scene,
    originalFilename: document.original_filename,
    mimeType: document.mime_type,
    extension: document.extension,
    size: document.size,
    providerInstanceId: document.provider_instance_id,
    bucket: document.bucket,
    objectKey: document.object_key,
    visibility: document.visibility,
    checksumAlgorithm: document.checksum_algorithm,
    checksumValue: document.checksum_value,
    etag: document.etag,
    providerVersionId: document.provider_version_id,
    status: document.status,
    rejectionCode: document.rejection_code,
    createdAt: document.created_at,
    updatedAt: document.updated_at,
    claimedAt: document.claimed_at,
    completedAt: document.completed_at,
    deletedAt: document.deleted_at
  })
}

function createDocument(file) {
  return compact({
    file_id: file.fileId,
    user_id: file.userId,
    grant_id: file.grantId,
    scene: file.scene,
    original_filename: file.originalFilename,
    mime_type: file.mimeType,
    extension: file.extension,
    size: file.size,
    provider_instance_id: file.providerInstanceId,
    bucket: file.bucket,
    object_key: file.objectKey,
    visibility: file.visibility,
    checksum_algorithm: file.checksumAlgorithm,
    checksum_value: file.checksumValue,
    etag: file.etag,
    provider_version_id: file.providerVersionId,
    status: file.status,
    rejection_code: file.rejectionCode,
    created_at: file.createdAt,
    updated_at: file.updatedAt,
    claimed_at: file.claimedAt,
    completed_at: file.completedAt,
    deleted_at: file.deletedAt
  })
}

function updateDocument(patch) {
  return compact({
    provider_instance_id: patch.providerInstanceId,
    bucket: patch.bucket,
    user_id: patch.userId,
    grant_id: patch.grantId,
    mime_type: patch.mimeType,
    extension: patch.extension,
    size: patch.size,
    checksum_algorithm: patch.checksumAlgorithm,
    checksum_value: patch.checksumValue,
    etag: patch.etag,
    provider_version_id: patch.providerVersionId,
    status: patch.status,
    rejection_code: patch.rejectionCode,
    updated_at: patch.updatedAt,
    claimed_at: patch.claimedAt,
    completed_at: patch.completedAt,
    deleted_at: patch.deletedAt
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

function pageInput(input) {
  const page = Number.isSafeInteger(input && input.page) && input.page > 0 ? input.page : 1
  const requested = Number.isSafeInteger(input && input.pageSize) ? input.pageSize : 20
  return { page, pageSize: Math.max(1, Math.min(requested, 100)) }
}

function listQuery(input) {
  const query = {}
  if (typeof (input && input.fileId) === 'string' && input.fileId.length > 0) query.file_id = input.fileId
  if (typeof (input && input.userId) === 'string' && input.userId.length > 0) query.user_id = input.userId
  if (typeof (input && input.providerInstanceId) === 'string' && input.providerInstanceId.length > 0) {
    query.provider_instance_id = input.providerInstanceId
  }
  if (typeof (input && input.scene) === 'string' && input.scene.length > 0) query.scene = input.scene
  if (['public', 'private'].includes(input && input.visibility)) query.visibility = input.visibility
  if (['pending', 'processing', 'available', 'deleting', 'deleted', 'missing', 'rejected'].includes(input && input.status)) {
    query.status = input.status
  }
  return query
}

function timeRange(input) {
  const from = Number.isFinite(input && input.from) && input.from >= 0 ? input.from : undefined
  const to = Number.isFinite(input && input.to) && input.to >= 0 ? input.to : undefined
  if (from !== undefined && to !== undefined && from > to) throw repositoryInvalid()
  return { from, to }
}

function timeCondition(db, input) {
  const range = timeRange(input)
  if (range.from === undefined && range.to === undefined) return undefined
  const command = db && db.command
  if (!command || typeof command.gte !== 'function' || typeof command.lte !== 'function') {
    throw repositoryInvalid()
  }
  if (range.from === undefined) return command.lte(range.to)
  if (range.to === undefined) return command.gte(range.from)
  const lower = command.gte(range.from)
  if (!lower || typeof lower.and !== 'function') throw repositoryInvalid()
  return lower.and(command.lte(range.to))
}

function inTimeRange(value, input) {
  const range = timeRange(input)
  return (range.from === undefined || value >= range.from) &&
    (range.to === undefined || value <= range.to)
}

function createFileRepository(db) {
  if (!db || typeof db.collection !== 'function') throw repositoryInvalid()
  const collection = db.collection(COLLECTION)

  async function get(fileId) {
    const result = await collection.where({ file_id: fileId }).limit(1).get()
    return fromDocument(firstDocument(result))
  }

  async function getById(id) {
    const result = await collection.doc(id).get()
    return fromDocument(firstDocument(result))
  }

  async function update(fileId, patch) {
    const document = updateDocument(patch || {})
    if (Object.keys(document).length === 0) return get(fileId)
    const result = await collection.where({ file_id: fileId }).update(document)
    if (updateCount(result) === 0) return null
    return get(fileId)
  }

  return {
    async create(file) {
      const existing = await get(file.fileId)
      if (existing) return existing
      const document = createDocument(file)
      try {
        const result = await collection.add(document)
        return fromDocument({ _id: result && result.id, ...document })
      } catch (_) {
        try {
          const concurrent = await get(file.fileId)
          if (concurrent) return concurrent
        } catch (_) {
          // Return only the repository's safe error below.
        }
        throw repositoryInvalid()
      }
    },

    get,
    getById,
    update,

    async list(input = {}) {
      const pagination = pageInput(input)
      const query = listQuery(input)
      const createdAt = timeCondition(db, input)
      if (createdAt !== undefined) query.created_at = createdAt
      const source = Object.keys(query).length > 0 ? collection.where(query) : collection
      const countResult = typeof source.count === 'function' ? await source.count() : null
      let request = source
      if (typeof request.orderBy === 'function') request = request.orderBy('created_at', 'desc')
      if (typeof request.skip === 'function') request = request.skip((pagination.page - 1) * pagination.pageSize)
      if (typeof request.limit === 'function') request = request.limit(pagination.pageSize)
      const result = await request.get()
      const documents = result && Array.isArray(result.data) ? result.data : []
      return {
        items: documents.map(fromDocument),
        total: countResult && typeof countResult.total === 'number' ? countResult.total : documents.length,
        ...pagination
      }
    },

    async listDeleting(limit = 50) {
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      const result = await collection.where({ status: 'deleting' }).limit(bounded).get()
      return (result && Array.isArray(result.data) ? result.data : []).map(fromDocument)
    },

    async listUnclaimedByGrant(grantId, limit = 100) {
      if (typeof grantId !== 'string' || grantId.length === 0) throw repositoryInvalid()
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 100
      const result = await collection.where({ grant_id: grantId }).limit(bounded).get()
      return (result && Array.isArray(result.data) ? result.data : [])
        .map(fromDocument)
        .filter((file) => !file.userId &&
          ['pending', 'processing', 'available', 'deleting'].includes(file.status))
    },

    async updateStatus(fileId, expected, patch) {
      const current = await get(fileId)
      if (!current || !expectedStatuses(expected).includes(current.status)) return null
      const document = updateDocument(patch || {})
      if (typeof document.status !== 'string') throw repositoryInvalid()
      const result = await collection
        .where({ file_id: fileId, status: current.status })
        .update(document)
      if (updateCount(result) === 0) return null
      return get(fileId)
    }
  }
}

function createMemoryFileRepository(initialFiles = []) {
  const records = new Map()
  const ids = new Map()

  function store(file) {
    const document = createDocument(file)
    const record = fromDocument({ _id: file.id || file.fileId, ...document })
    records.set(record.fileId, record)
    ids.set(record.id, record.fileId)
    return clone(record)
  }

  for (const file of initialFiles) store(file)

  async function get(fileId) {
    return clone(records.get(fileId) || null)
  }

  async function getById(id) {
    const fileId = ids.get(id)
    return fileId ? get(fileId) : null
  }

  async function update(fileId, patch) {
    const current = records.get(fileId)
    if (!current) return null
    const safePatch = fromDocument({ _id: current.id, ...createDocument(current), ...updateDocument(patch || {}) })
    return store({ ...current, ...safePatch, id: current.id, fileId: current.fileId })
  }

  return {
    async create(file) {
      return get(file.fileId).then((existing) => existing || store(file))
    },
    get,
    getById,
    update,
    async list(input = {}) {
      const pagination = pageInput(input)
      const query = listQuery(input)
      const matches = [...records.values()].filter((file) =>
        Object.entries(query).every(([field, value]) => {
          const camel = {
            file_id: 'fileId',
            user_id: 'userId',
            provider_instance_id: 'providerInstanceId'
          }[field] || field
          return file[camel] === value
        }) && inTimeRange(file.createdAt, input)
      )
      const offset = (pagination.page - 1) * pagination.pageSize
      return {
        items: matches.slice(offset, offset + pagination.pageSize).map(clone),
        total: matches.length,
        ...pagination
      }
    },
    async listDeleting(limit = 50) {
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
      return [...records.values()]
        .filter((file) => file.status === 'deleting')
        .slice(0, bounded)
        .map(clone)
    },
    async listUnclaimedByGrant(grantId, limit = 100) {
      if (typeof grantId !== 'string' || grantId.length === 0) throw repositoryInvalid()
      const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 100
      return [...records.values()]
        .filter((file) => file.grantId === grantId && !file.userId &&
          ['pending', 'processing', 'available', 'deleting'].includes(file.status))
        .slice(0, bounded)
        .map(clone)
    },
    async updateStatus(fileId, expected, patch) {
      const current = records.get(fileId)
      if (!current || !expectedStatuses(expected).includes(current.status)) return null
      if (!patch || typeof patch.status !== 'string') throw repositoryInvalid()
      return update(fileId, patch)
    }
  }
}

module.exports = {
  createFileRepository,
  createMemoryFileRepository
}
