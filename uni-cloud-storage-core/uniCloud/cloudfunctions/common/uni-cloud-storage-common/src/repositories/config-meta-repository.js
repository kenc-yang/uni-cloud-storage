'use strict'

const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-config-meta'

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Storage configuration is invalid')
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function fromDocument(document) {
  if (!document) {
    return null
  }
  return {
    id: document._id,
    configKey: document.config_key,
    configRevision: document.config_revision,
    safeMode: document.safe_mode,
    safeModeReason: document.safe_mode_reason,
    updatedBy: document.updated_by,
    createdAt: document.created_at,
    updatedAt: document.updated_at
  }
}

function firstDocument(result) {
  return result && Array.isArray(result.data) ? result.data[0] : null
}

function createConfigMetaRepository(db) {
  if (!db || typeof db.collection !== 'function') {
    throw configInvalid()
  }

  async function getFrom(source) {
    const result = await source.collection(COLLECTION)
      .where({ config_key: 'global' })
      .limit(1)
      .get()
    return fromDocument(firstDocument(result))
  }

  return {
    async get(options = {}) {
      return getFrom(options.transaction || db)
    },

    async increment({ transaction, actorId, now }) {
      if (!transaction) {
        throw configInvalid()
      }
      const existing = await getFrom(transaction)
      const nextRevision = (existing ? existing.configRevision : 0) + 1
      const document = {
        config_key: 'global',
        config_revision: nextRevision,
        safe_mode: existing ? existing.safeMode : false,
        updated_by: actorId,
        created_at: existing ? existing.createdAt : now,
        updated_at: now
      }
      if (existing && existing.safeModeReason) {
        document.safe_mode_reason = existing.safeModeReason
      }

      const collection = transaction.collection(COLLECTION)
      if (existing) {
        await collection.doc(existing.id).set(document)
      } else {
        await collection.add(document)
      }
      return fromDocument({ _id: existing && existing.id, ...document })
    }
  }
}

function createMemoryConfigMetaRepository(initialRevision = 0) {
  if (!Number.isInteger(initialRevision) || initialRevision < 0) {
    throw configInvalid()
  }
  let meta = {
    configKey: 'global',
    configRevision: initialRevision,
    safeMode: false
  }

  return {
    async get() {
      return clone(meta)
    },

    async increment({ actorId, now }) {
      meta = {
        ...meta,
        configRevision: meta.configRevision + 1,
        updatedBy: actorId,
        updatedAt: now
      }
      return clone(meta)
    },

    snapshot() {
      return clone(meta)
    },

    restore(snapshot) {
      meta = clone(snapshot)
    }
  }
}

module.exports = {
  createConfigMetaRepository,
  createMemoryConfigMetaRepository
}
