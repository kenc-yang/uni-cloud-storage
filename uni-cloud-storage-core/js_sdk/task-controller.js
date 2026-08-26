import {
  ERROR_CODES,
  StorageClientError,
  toStorageClientError
} from './errors.js'

const EVENTS = new Set(['progress', 'status', 'error'])

function invalid(message) {
  return new StorageClientError(ERROR_CODES.CONFIG_INVALID, message)
}

export class UploadTaskController {
  constructor({ taskId, driver } = {}) {
    if (typeof taskId !== 'string' || taskId.length === 0 ||
        !driver || typeof driver.pause !== 'function' ||
        typeof driver.resume !== 'function' || typeof driver.cancel !== 'function') {
      throw invalid('Upload task controller configuration is invalid')
    }
    Object.defineProperty(this, 'taskId', {
      value: taskId,
      enumerable: true,
      writable: false,
      configurable: false
    })
    this._driver = driver
    this._listeners = new Map([...EVENTS].map((event) => [event, new Set()]))
    this._settled = false
    this.result = new Promise((resolve, reject) => {
      this._resolve = resolve
      this._reject = reject
    })
  }

  on(event, listener) {
    if (!EVENTS.has(event)) throw invalid(`Unsupported upload task event: ${String(event)}`)
    if (typeof listener !== 'function') throw invalid('Upload task listener must be a function')
    this._listeners.get(event).add(listener)
    return () => this.off(event, listener)
  }

  off(event, listener) {
    if (!EVENTS.has(event)) throw invalid(`Unsupported upload task event: ${String(event)}`)
    return this._listeners.get(event).delete(listener)
  }

  async pause() {
    return this._driver.pause(this.taskId)
  }

  async resume() {
    return this._driver.resume(this.taskId)
  }

  async cancel() {
    return this._driver.cancel(this.taskId)
  }

  _emit(event, payload) {
    if (!EVENTS.has(event)) throw invalid(`Unsupported upload task event: ${String(event)}`)
    for (const listener of [...this._listeners.get(event)]) {
      try {
        const returned = listener(payload)
        if (returned && typeof returned.then === 'function') {
          Promise.resolve(returned).catch(() => {})
        }
      } catch {
        // User callbacks are observational and must never stop the upload driver.
      }
    }
  }

  _complete(file) {
    if (this._settled) return false
    this._settled = true
    this._resolve(file)
    return true
  }

  _fail(error) {
    if (this._settled) return false
    this._settled = true
    const normalized = toStorageClientError(error, {
      code: ERROR_CODES.NETWORK_ERROR,
      taskId: this.taskId
    })
    this._emit('error', normalized)
    this._reject(normalized)
    return true
  }
}

