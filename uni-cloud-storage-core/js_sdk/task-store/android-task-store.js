import {
  assertTaskStore,
  sanitizeTaskRecord
} from './task-store.js'
import { ERROR_CODES, StorageClientError, toStorageClientError } from '../errors.js'

function nativeTarget(value) {
  const target = value || globalThis.__uniCloudStorageAndroidBridge
  if (!target || typeof target !== 'object') {
    throw new StorageClientError(
      ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
      'The Android native task store is unavailable'
    )
  }
  return target
}

function invokeNative(target, method, args = []) {
  if (typeof target[method] !== 'function') {
    throw new StorageClientError(
      ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
      `The Android native task store does not implement ${method}`
    )
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const success = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(toStorageClientError(error, {
        code: ERROR_CODES.STORAGE_UNAVAILABLE,
        message: 'The Android task database operation failed'
      }))
    }
    const callbacks = {
      success,
      fail,
      onSuccess: success,
      onError: fail
    }
    try {
      const nativeMethod = target[method]
      const returned = nativeMethod.call(target, ...args, callbacks)
      if (returned && typeof returned.then === 'function') {
        returned.then(success, fail)
      }
    } catch (error) {
      fail(error)
    }
  })
}

function nativeParts(record) {
  const supplied = Array.isArray(record && record.parts) ? record.parts : []
  const lengths = new Map()
  for (const part of supplied) {
    if (part && Number.isSafeInteger(part.partNumber) &&
        part.partNumber >= 1 && part.partNumber <= 10000 &&
        Number.isSafeInteger(part.length) && part.length >= 0) {
      lengths.set(part.partNumber, part.length)
    }
  }
  return (record.completedPartNumbers || []).map((partNumber) => ({
    partNumber,
    length: lengths.get(partNumber) || 0,
    status: 'completed'
  }))
}

function nativePrimitive(value) {
  const kind = typeof value
  if (kind === 'string' || kind === 'number') return value
  if (!value || kind !== 'object' || Array.isArray(value)) return null
  try {
    const valueOf = value.valueOf
    if (typeof valueOf !== 'function') return null
    const normalized = valueOf.call(value)
    return typeof normalized === 'string' || typeof normalized === 'number'
      ? normalized
      : null
  } catch {
    return null
  }
}

function primitiveText(value) {
  const normalized = nativePrimitive(value)
  return typeof normalized === 'string' ? normalized : ''
}

function nonNegativeInteger(value) {
  const normalized = nativePrimitive(value)
  if (typeof normalized !== 'number' &&
      !(typeof normalized === 'string' && /^\d+$/.test(normalized))) return null
  const numeric = Number(normalized)
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null
}

function toNativeRecord(input) {
  const record = sanitizeTaskRecord(input)
  return {
    taskId: record.taskId,
    sourceUri: record.source || '',
    size: Number.isSafeInteger(record.size) ? record.size : 0,
    lastModified: Number.isFinite(record.lastModified) ? record.lastModified : 0,
    sampleFingerprint: record.sampleFingerprint || '',
    networkPolicy: record.networkPolicy,
    state: record.status || 'created',
    updatedAt: Number.isFinite(record.updatedAt) ? record.updatedAt : Date.now(),
    parts: nativeParts({ ...record, parts: input && input.parts })
  }
}

function fromNativeRecord(value) {
  const source = value && typeof value === 'object' ? value : {}
  const parts = Array.isArray(source.parts) ? source.parts : []
  const size = nonNegativeInteger(source.size)
  const lastModified = nonNegativeInteger(source.lastModified)
  const updatedAt = nonNegativeInteger(source.updatedAt)
  const taskId = primitiveText(source.taskId)
  const sourceUri = primitiveText(source.sourceUri)
  const sampleFingerprint = primitiveText(source.sampleFingerprint)
  if (!taskId || !sourceUri || size === null || lastModified === null ||
      updatedAt === null || !sampleFingerprint) {
    throw new StorageClientError(
      ERROR_CODES.CONFIG_INVALID,
      'The Android native task record is invalid'
    )
  }
  return sanitizeTaskRecord({
    taskId,
    source: sourceUri,
    size,
    lastModified,
    sampleFingerprint,
    networkPolicy: primitiveText(source.networkPolicy),
    status: primitiveText(source.state),
    updatedAt,
    completedPartNumbers: parts
      .map((part) => ({
        status: primitiveText(part && part.status),
        partNumber: nonNegativeInteger(part && part.partNumber)
      }))
      .filter((part) => part.status === 'completed' && part.partNumber !== null)
      .map((part) => part.partNumber)
  })
}

function matches(record, filter) {
  return (!filter.status || record.status === filter.status) &&
    (!filter.scene || record.scene === filter.scene) &&
    (!filter.taskId || record.taskId === filter.taskId)
}

export function createAndroidTaskStore({
  nativeModule,
  bridge
} = {}) {
  const configured = nativeModule || bridge
  const target = () => nativeTarget(configured)

  const store = {
    async getTask(taskId) {
      const records = await store.listTasks({ taskId })
      return records[0] || null
    },

    async updateTask(input) {
      const safe = sanitizeTaskRecord(input)
      await invokeNative(target(), 'updateTask', [toNativeRecord(input)])
      return safe
    },

    async deleteTask(taskId) {
      await invokeNative(target(), 'deleteTask', [taskId])
    },

    async listTasks(filter = {}) {
      const values = await invokeNative(target(), 'listTasks', [])
      if (!Array.isArray(values)) return []
      const records = []
      for (const value of values) {
        // 本地 SQLite 记录不可信:单条坏记录只跳过,不能让整个列表拒绝——
        // 重启后的任务发现与 getTask 都建立在 listTasks 之上。
        try {
          records.push(fromNativeRecord(value))
        } catch {
          continue
        }
      }
      return records.filter((record) => matches(record, filter))
    }
  }

  return Object.freeze(assertTaskStore(store))
}

export const createAndroidTaskStoreAdapter = createAndroidTaskStore
