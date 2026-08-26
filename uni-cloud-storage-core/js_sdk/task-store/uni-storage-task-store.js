import {
  assertTaskStore,
  sanitizeTaskRecord
} from './task-store.js'
import { ERROR_CODES, StorageClientError } from '../errors.js'

export const TASK_STORAGE_KEY = 'uni-cloud-storage:tasks:v1'

function invalid(message) {
  return new StorageClientError(ERROR_CODES.CONFIG_INVALID, message)
}

function clone(value) {
  if (value === undefined) return value
  return JSON.parse(JSON.stringify(value))
}

export function createUniStorageTaskStore({
  storage,
  key = TASK_STORAGE_KEY
} = {}) {
  if (typeof key !== 'string' || key.length === 0) throw invalid('Upload task storage key is invalid')

  function target() {
    const value = storage || globalThis.uni
    if (!value ||
        typeof value.getStorageSync !== 'function' ||
        typeof value.setStorageSync !== 'function') {
      throw new StorageClientError(
        ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
        'Synchronous local task storage is unavailable'
      )
    }
    return value
  }

  function read() {
    const raw = target().getStorageSync(key)
    if (!raw) return {}
    let parsed = raw
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw)
      } catch {
        return {}
      }
    }
    const tasks = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed.tasks && typeof parsed.tasks === 'object' ? parsed.tasks : parsed)
      : {}
    const safe = {}
    for (const [taskId, record] of Object.entries(tasks)) {
      try {
        const normalized = sanitizeTaskRecord({ ...record, taskId })
        safe[taskId] = normalized
      } catch {
        // Ignore corrupt or legacy records instead of exposing arbitrary stored data.
      }
    }
    return safe
  }

  function write(tasks) {
    const safe = {}
    for (const [taskId, record] of Object.entries(tasks)) {
      safe[taskId] = sanitizeTaskRecord({ ...record, taskId })
    }
    target().setStorageSync(key, {
      version: 1,
      tasks: safe
    })
  }

  const store = {
    async getTask(taskId) {
      const record = read()[taskId]
      return record ? clone(record) : null
    },

    async updateTask(record) {
      const tasks = read()
      const existing = tasks[record && record.taskId] || {}
      const safe = sanitizeTaskRecord({ ...existing, ...record })
      tasks[safe.taskId] = safe
      write(tasks)
      return clone(safe)
    },

    async deleteTask(taskId) {
      const tasks = read()
      delete tasks[taskId]
      write(tasks)
    },

    async listTasks(filter = {}) {
      return Object.values(read())
        .filter((record) => !filter.status || record.status === filter.status)
        .filter((record) => !filter.scene || record.scene === filter.scene)
        .map(clone)
    }
  }

  return Object.freeze(assertTaskStore(store))
}

