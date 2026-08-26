import { ERROR_CODES, StorageClientError } from '../errors.js'

const CAPABILITIES = Object.freeze({
  verified: false,
  persistentResume: false,
  continuesWhenKilled: false,
  supportsSeekableUri: true
})

function fail(code, message, options) {
  throw new StorageClientError(code, message, options)
}

function filePath(source) {
  if (typeof source === 'string' && source) return source
  if (source && typeof source === 'object') {
    return source.path || source.tempFilePath || source.filePath || null
  }
  return null
}

function invoke(target, method, options) {
  return new Promise((resolve, reject) => {
    try {
      target[method]({ ...options, success: resolve, fail: reject })
    } catch (error) {
      reject(error)
    }
  })
}

function isMissing(error) {
  const message = String(error && (error.errMsg || error.message) || '').toLowerCase()
  return message.includes('no such file') ||
    message.includes('not found') ||
    message.includes('does not exist')
}

function safeFileSystem(runtime) {
  if (!runtime || typeof runtime.getFileSystemManager !== 'function') return null
  const manager = runtime.getFileSystemManager()
  if (!manager ||
      typeof manager.open !== 'function' ||
      typeof manager.read !== 'function' ||
      typeof manager.close !== 'function') return null
  return manager
}

async function readRange(manager, path, position, length) {
  if (length === 0) return new ArrayBuffer(0)
  let fd
  try {
    const opened = await invoke(manager, 'open', { filePath: path, flag: 'r' })
    fd = opened.fd
    const buffer = new ArrayBuffer(length)
    const result = await invoke(manager, 'read', {
      fd,
      arrayBuffer: buffer,
      offset: 0,
      length,
      position
    })
    const bytesRead = Number.isSafeInteger(result.bytesRead) ? result.bytesRead : length
    if (bytesRead !== length) {
      fail(ERROR_CODES.LOCAL_FILE_CHANGED, 'The Weixin file ended before the requested range')
    }
    return result.arrayBuffer || buffer
  } catch (error) {
    if (error instanceof StorageClientError) throw error
    if (isMissing(error)) fail(ERROR_CODES.LOCAL_FILE_MISSING, 'The Weixin temporary file is missing')
    fail(ERROR_CODES.LOCAL_FILE_CHANGED, 'The Weixin file could not be read safely')
  } finally {
    if (fd !== undefined) {
      try {
        await invoke(manager, 'close', { fd })
      } catch {
        // Closing a failed read must not hide the primary, sanitized error.
      }
    }
  }
}

function sendRequest(runtime, options) {
  return new Promise((resolve, reject) => {
    let task
    const { register, ...requestOptions } = options
    try {
      task = runtime.request({ ...requestOptions, success: resolve, fail: reject })
    } catch (error) {
      reject(error)
    }
    register(task)
  })
}

export function createMpWeixinTransport({ runtime = globalThis.wx || globalThis.uni } = {}) {
  const active = new Map()

  function register(taskId, task) {
    if (!task || typeof task.abort !== 'function') return
    let tasks = active.get(taskId)
    if (!tasks) {
      tasks = new Set()
      active.set(taskId, tasks)
    }
    tasks.add(task)
  }

  function abort(taskId) {
    const tasks = active.get(taskId)
    if (!tasks) return
    for (const task of tasks) task.abort()
    active.delete(taskId)
  }

  return {
    getCapabilities() {
      return CAPABILITIES
    },

    async inspectSource(source) {
      const path = filePath(source)
      if (!path) fail(ERROR_CODES.LOCAL_FILE_MISSING, 'The Weixin temporary file path is missing')
      const manager = runtime && typeof runtime.getFileSystemManager === 'function'
        ? runtime.getFileSystemManager()
        : null
      if (!manager || typeof manager.stat !== 'function') {
        fail(
          ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
          'This Weixin runtime does not expose file metadata'
        )
      }
      try {
        const result = await invoke(manager, 'stat', { path, filePath: path })
        const stats = result.stats || result.stat || result
        const size = Number(stats.size)
        if (!Number.isSafeInteger(size) || size < 0) throw new Error('invalid size')
        const name = path.split('/').pop() || 'file'
        return {
          name,
          fileName: name,
          size,
          mimeType: source && source.type || 'application/octet-stream',
          lastModified: Number(stats.lastModifiedTime || stats.mtimeMs || 0),
          sourceRef: path
        }
      } catch (error) {
        if (isMissing(error)) {
          fail(ERROR_CODES.LOCAL_FILE_MISSING, 'The Weixin temporary file is missing')
        }
        fail(ERROR_CODES.LOCAL_FILE_CHANGED, 'The Weixin temporary file cannot be inspected')
      }
    },

    async transferBatch(input, callbacks = {}) {
      const manager = safeFileSystem(runtime)
      if (!manager || !runtime || typeof runtime.request !== 'function') {
        fail(
          ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
          'This Weixin runtime does not expose positioned reads and upload requests'
        )
      }
      const path = filePath(input && input.source)
      if (!path) fail(ERROR_CODES.LOCAL_FILE_MISSING, 'The Weixin temporary file is missing')
      if (!input || typeof input.taskId !== 'string' || !Array.isArray(input.requests)) {
        fail(ERROR_CODES.CONFIG_INVALID, 'The Weixin transfer batch input is invalid')
      }
      const results = []
      const totalBytes = input.requests.reduce((sum, item) => sum + item.length, 0)
      let uploadedBytes = 0
      for (const uploadRequest of input.requests) {
        if (uploadRequest.bodyMode !== 'raw-slice' || uploadRequest.method !== 'PUT') {
          fail(
            ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
            'Experimental Weixin transport supports only positioned raw-slice PUT'
          )
        }
        const data = await readRange(
          manager,
          path,
          uploadRequest.offset,
          uploadRequest.length
        )
        let requestTask
        let response
        try {
          response = await sendRequest(runtime, {
            url: uploadRequest.url,
            method: 'PUT',
            header: uploadRequest.headers,
            data,
            register(task) {
              requestTask = task
              register(input.taskId, task)
            }
          })
        } catch (error) {
          if (isMissing(error)) {
            fail(ERROR_CODES.LOCAL_FILE_MISSING, 'The Weixin temporary file is missing')
          }
          fail(ERROR_CODES.NETWORK_ERROR, 'The Weixin upload request failed', {
            retryable: true
          })
        } finally {
          const tasks = active.get(input.taskId)
          if (tasks && requestTask) {
            tasks.delete(requestTask)
            if (tasks.size === 0) active.delete(input.taskId)
          }
        }
        const status = Number(response && response.statusCode)
        if (status < 200 || status >= 300) {
          fail(ERROR_CODES.NETWORK_ERROR, `The Weixin upload request returned HTTP ${status}`, {
            retryable: status === 429 || status >= 500,
            details: { statusCode: status }
          })
        }
        uploadedBytes += uploadRequest.length
        const result = {
          requestId: uploadRequest.requestId,
          partNumber: uploadRequest.partNumber,
          uploadedBytes: uploadRequest.length
        }
        results.push(result)
        if (typeof callbacks.onProgress === 'function') {
          callbacks.onProgress({
            taskId: input.taskId,
            requestId: uploadRequest.requestId,
            partNumber: uploadRequest.partNumber,
            uploadedBytes,
            totalBytes,
            percent: totalBytes === 0 ? 100 : Math.round(uploadedBytes * 100 / totalBytes)
          })
        }
      }
      return results
    },

    async pause(taskId) {
      abort(taskId)
    },

    async cancel(taskId) {
      abort(taskId)
    }
  }
}
