'use strict'

const crypto = require('node:crypto')
const { StorageError } = require('../contracts/errors')

const COLLECTION = 'uc-storage-usage-counters'

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Usage repository is invalid')
}

function deterministicId(namespace, parts) {
  const digest = crypto.createHash('sha256').update(parts.join('\u0000')).digest('base64url')
  return `${namespace}:${digest}`
}

function emptyCounter(key) {
  return {
    userId: key.userId,
    day: key.day,
    scene: key.scene,
    reservedFileCount: 0,
    reservedBytes: 0,
    usedFileCount: 0,
    usedBytes: 0,
    activeTaskCount: 0,
    version: 0
  }
}

function counterFromDocument(document, key) {
  if (!document) return emptyCounter(key)
  return {
    userId: document.user_id,
    day: document.day,
    scene: document.scene,
    reservedFileCount: document.reserved_file_count,
    reservedBytes: document.reserved_bytes,
    usedFileCount: document.used_file_count,
    usedBytes: document.used_bytes,
    activeTaskCount: document.active_task_count,
    version: document.version
  }
}

function counterDocument(counter, now, createdAt = now) {
  return {
    user_id: counter.userId,
    day: counter.day,
    scene: counter.scene,
    reserved_file_count: counter.reservedFileCount,
    reserved_bytes: counter.reservedBytes,
    used_file_count: counter.usedFileCount,
    used_bytes: counter.usedBytes,
    active_task_count: counter.activeTaskCount,
    version: counter.version,
    created_at: createdAt,
    updated_at: now
  }
}

function markerDocument({ key, taskId, bytes, state, now, createdAt = now }) {
  return {
    user_id: key.userId,
    day: key.day,
    scene: `@quota-task:${deterministicId('q', [key.scene, taskId]).slice(2)}`,
    reserved_file_count: state === 'reserved' ? 1 : 0,
    reserved_bytes: bytes,
    used_file_count: state === 'committed' ? 1 : 0,
    used_bytes: state === 'committed' ? bytes : 0,
    active_task_count: 0,
    version: { reserved: 1, committed: 2, released: 3 }[state],
    created_at: createdAt,
    updated_at: now
  }
}

function markerFromDocument(document) {
  if (!document) return null
  const state = { 1: 'reserved', 2: 'committed', 3: 'released' }[document.version]
  return state ? { state, bytes: document.reserved_bytes, createdAt: document.created_at } : null
}

function firstDocument(result) {
  if (!result || !result.data) return null
  return Array.isArray(result.data) ? result.data[0] : result.data
}

function assertCanReserve(counter, bytes, limits) {
  const fileLimitExceeded = limits.limitFiles > 0 &&
    counter.usedFileCount + counter.reservedFileCount + 1 > limits.limitFiles
  const byteLimitExceeded = limits.limitBytes > 0 &&
    counter.usedBytes + counter.reservedBytes + bytes > limits.limitBytes
  if (fileLimitExceeded || byteLimitExceeded) {
    throw new StorageError('QUOTA_EXCEEDED', 'Upload quota exceeded')
  }
  if (limits.maxActiveTasks > 0 && counter.activeTaskCount + 1 > limits.maxActiveTasks) {
    throw new StorageError('TOO_MANY_ACTIVE_TASKS', 'Too many active upload tasks')
  }
}

function applyQuotaOperation(counter, marker, operation) {
  if (marker) return { counter, marker, changed: false }
  if (operation.type !== 'reserve') return { counter, marker: null, changed: false }
  assertCanReserve(counter, operation.bytes, operation.limits)
  return {
    counter: {
      ...counter,
      reservedFileCount: counter.reservedFileCount + 1,
      reservedBytes: counter.reservedBytes + operation.bytes,
      activeTaskCount: counter.activeTaskCount + 1,
      version: counter.version + 1
    },
    marker: { state: 'reserved', bytes: operation.bytes },
    changed: true
  }
}

function advanceQuotaOperation(counter, marker, operation) {
  if (operation.type === 'reserve' || !marker || marker.state !== 'reserved') {
    return applyQuotaOperation(counter, marker, operation)
  }
  const base = {
    ...counter,
    reservedFileCount: Math.max(0, counter.reservedFileCount - 1),
    reservedBytes: Math.max(0, counter.reservedBytes - marker.bytes),
    activeTaskCount: Math.max(0, counter.activeTaskCount - 1),
    version: counter.version + 1
  }
  if (operation.type === 'commit') {
    return {
      counter: {
        ...base,
        usedFileCount: base.usedFileCount + 1,
        usedBytes: base.usedBytes + marker.bytes
      },
      marker: { ...marker, state: 'committed' },
      changed: true
    }
  }
  if (operation.type === 'release') {
    return { counter: base, marker: { ...marker, state: 'released' }, changed: true }
  }
  throw configInvalid()
}

async function rollback(transaction) {
  try {
    await transaction.rollback()
  } catch (_) {
    // Keep the original safe error.
  }
}

function createUsageRepository(db) {
  if (!db || typeof db.collection !== 'function' || typeof db.startTransaction !== 'function') {
    throw configInvalid()
  }
  return {
    async mutateQuota(operation) {
      const transaction = await db.startTransaction()
      const counterId = deterministicId('quota', [operation.key.userId, operation.key.day, operation.key.scene])
      const markerId = deterministicId('quota-task', [
        operation.key.userId, operation.key.day, operation.key.scene, operation.taskId
      ])
      try {
        const collection = transaction.collection(COLLECTION)
        const counterDoc = firstDocument(await collection.doc(counterId).get())
        const markerDoc = firstDocument(await collection.doc(markerId).get())
        const counter = counterFromDocument(counterDoc, operation.key)
        const marker = markerFromDocument(markerDoc)
        const next = advanceQuotaOperation(counter, marker, operation)
        if (next.changed) {
          await collection.doc(counterId).set(counterDocument(
            next.counter, operation.now, counterDoc ? counterDoc.created_at : operation.now
          ))
          await collection.doc(markerId).set(markerDocument({
            key: operation.key,
            taskId: operation.taskId,
            bytes: next.marker.bytes,
            state: next.marker.state,
            now: operation.now,
            createdAt: markerDoc ? markerDoc.created_at : operation.now
          }))
        }
        await transaction.commit()
        return next.counter
      } catch (error) {
        await rollback(transaction)
        if (error instanceof StorageError) throw error
        throw configInvalid()
      }
    },

    async consumeRateLimit(operation) {
      const transaction = await db.startTransaction()
      const id = deterministicId('rate', [operation.subject, operation.action, String(operation.windowStart)])
      try {
        const collection = transaction.collection(COLLECTION)
        const currentDoc = firstDocument(await collection.doc(id).get())
        const count = currentDoc ? currentDoc.version : 0
        if (count >= operation.limit) {
          await transaction.commit()
          return { allowed: false, count }
        }
        const nextCount = count + 1
        await collection.doc(id).set({
          user_id: operation.subject,
          day: new Date(operation.windowStart).toISOString().slice(0, 10),
          scene: `@rate:${deterministicId('r', [operation.action, String(operation.windowStart)]).slice(2)}`,
          reserved_file_count: 0,
          reserved_bytes: 0,
          used_file_count: 0,
          used_bytes: 0,
          active_task_count: 0,
          version: nextCount,
          created_at: currentDoc ? currentDoc.created_at : operation.now,
          updated_at: operation.now
        })
        await transaction.commit()
        return { allowed: true, count: nextCount }
      } catch (error) {
        await rollback(transaction)
        if (error instanceof StorageError) throw error
        throw configInvalid()
      }
    },

    async getCounter(key) {
      const id = deterministicId('quota', [key.userId, key.day, key.scene])
      return counterFromDocument(firstDocument(await db.collection(COLLECTION).doc(id).get()), key)
    }
  }
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function createMemoryUsageRepository() {
  const counters = new Map()
  const markers = new Map()
  const rateCounters = new Map()
  const counterKey = (key) => deterministicId('quota', [key.userId, key.day, key.scene])
  const markerKey = (operation) => deterministicId('quota-task', [
    operation.key.userId, operation.key.day, operation.key.scene, operation.taskId
  ])
  return {
    async mutateQuota(operation) {
      const currentCounter = counters.get(counterKey(operation.key)) || emptyCounter(operation.key)
      const currentMarker = markers.get(markerKey(operation)) || null
      const next = advanceQuotaOperation(currentCounter, currentMarker, operation)
      if (next.changed) {
        counters.set(counterKey(operation.key), clone(next.counter))
        markers.set(markerKey(operation), clone(next.marker))
      }
      return clone(next.counter)
    },
    async consumeRateLimit(operation) {
      const key = deterministicId('rate', [operation.subject, operation.action, String(operation.windowStart)])
      const count = rateCounters.get(key) || 0
      if (count >= operation.limit) return { allowed: false, count }
      rateCounters.set(key, count + 1)
      return { allowed: true, count: count + 1 }
    },
    async getCounter(key) {
      return clone(counters.get(counterKey(key)) || emptyCounter(key))
    }
  }
}

module.exports = {
  createUsageRepository,
  createMemoryUsageRepository,
  deterministicId
}
