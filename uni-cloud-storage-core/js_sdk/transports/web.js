import { ERROR_CODES, StorageClientError } from '../errors.js'

const CAPABILITIES = Object.freeze({
  verified: false,
  persistentResume: false,
  continuesWhenKilled: false,
  supportsSeekableUri: true,
  requiresFileReselection: true
})

function clientError(code, message, options) {
  return new StorageClientError(code, message, options)
}

function isBlobLike(value) {
  return value !== null &&
    typeof value === 'object' &&
    typeof value.slice === 'function' &&
    Number.isSafeInteger(value.size) &&
    value.size >= 0
}

function sourceIdentity(source) {
  return {
    name: typeof source.name === 'string' ? source.name : 'blob',
    size: source.size,
    lastModified: Number.isSafeInteger(source.lastModified)
      ? source.lastModified
      : 0
  }
}

function assertSource(source, expected) {
  if (!isBlobLike(source)) {
    throw clientError(
      ERROR_CODES.LOCAL_FILE_MISSING,
      'The selected Web file is no longer available'
    )
  }
  if (!expected) return
  const current = sourceIdentity(source)
  if (current.name !== expected.name ||
      current.size !== expected.size ||
      current.lastModified !== expected.lastModified) {
    throw clientError(
      ERROR_CODES.LOCAL_FILE_CHANGED,
      'The reselected Web file does not match the original file'
    )
  }
}

function reportProgress(callbacks, event) {
  if (callbacks && typeof callbacks.onProgress === 'function') {
    callbacks.onProgress(event)
  }
}

function responseError(response) {
  const status = Number(response && response.status)
  return clientError(
    ERROR_CODES.NETWORK_ERROR,
    `Web upload request failed with HTTP ${Number.isFinite(status) ? status : 'unknown'}`,
    {
      retryable: status === 429 || status >= 500,
      details: Number.isFinite(status) ? { statusCode: status } : undefined
    }
  )
}

export function createWebTransport({
  fetchImpl = globalThis.fetch,
  FormDataCtor = globalThis.FormData,
  AbortControllerCtor = globalThis.AbortController
} = {}) {
  const active = new Map()

  function register(taskId, controller) {
    let controllers = active.get(taskId)
    if (!controllers) {
      controllers = new Set()
      active.set(taskId, controllers)
    }
    controllers.add(controller)
  }

  function unregister(taskId, controller) {
    const controllers = active.get(taskId)
    if (!controllers) return
    controllers.delete(controller)
    if (controllers.size === 0) active.delete(taskId)
  }

  function abortTask(taskId) {
    const controllers = active.get(taskId)
    if (!controllers) return
    for (const controller of [...controllers]) controller.abort()
    active.delete(taskId)
  }

  return {
    getCapabilities() {
      return CAPABILITIES
    },

    async inspectSource(source) {
      assertSource(source)
      const identity = sourceIdentity(source)
      return {
        name: identity.name,
        fileName: identity.name,
        size: identity.size,
        mimeType: typeof source.type === 'string' && source.type
          ? source.type
          : 'application/octet-stream',
        lastModified: identity.lastModified,
        identity
      }
    },

    async transferBatch(input, callbacks = {}) {
      if (!input || typeof input !== 'object' ||
          typeof input.taskId !== 'string' || !Array.isArray(input.requests)) {
        throw clientError(
          ERROR_CODES.CONFIG_INVALID,
          'Web transfer batch input is invalid'
        )
      }
      const expected = input.expectedSource ||
        input.sourceIdentity ||
        (input.localFileInfo && input.localFileInfo.identity)
      assertSource(input.source, expected)
      if (typeof fetchImpl !== 'function' ||
          typeof AbortControllerCtor !== 'function') {
        throw clientError(
          ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
          'This Web runtime does not provide fetch and AbortController'
        )
      }

      const totalBytes = input.requests.reduce(
        (sum, request) => sum + (Number.isSafeInteger(request.length) ? request.length : 0),
        0
      )
      let uploadedBytes = 0
      const results = []

      for (const request of input.requests) {
        if (!request || !Number.isSafeInteger(request.offset) ||
            !Number.isSafeInteger(request.length) ||
            request.offset < 0 || request.length < 0 ||
            request.offset + request.length > input.source.size) {
          throw clientError(
            ERROR_CODES.LOCAL_FILE_CHANGED,
            'The Web file no longer contains the requested byte range'
          )
        }
        if (!['raw-slice', 'multipart-form'].includes(request.bodyMode)) {
          throw clientError(
            ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
            'Web transport supports only sliced PUT and multipart form upload'
          )
        }
        if ((request.bodyMode === 'raw-slice' && request.method !== 'PUT') ||
            (request.bodyMode === 'multipart-form' && request.method !== 'POST')) {
          throw clientError(
            ERROR_CODES.CONFIG_INVALID,
            'Web upload request method does not match its body mode'
          )
        }

        const contentType = typeof input.source.type === 'string'
          ? input.source.type
          : undefined
        const slice = input.source.slice(
          request.offset,
          request.offset + request.length,
          contentType
        )
        let body = slice
        if (request.bodyMode === 'multipart-form') {
          if (typeof FormDataCtor !== 'function') {
            throw clientError(
              ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
              'This Web runtime does not provide FormData'
            )
          }
          const form = new FormDataCtor()
          for (const [name, value] of Object.entries(request.formFields || {})) {
            form.append(name, value)
          }
          const fileName = typeof input.fileName === 'string' && input.fileName
            ? input.fileName
            : sourceIdentity(input.source).name
          form.append(request.fileFieldName, slice, fileName)
          body = form
        }

        const controller = new AbortControllerCtor()
        register(input.taskId, controller)
        try {
          const response = await fetchImpl(request.url, {
            method: request.method,
            headers: request.headers,
            body,
            signal: controller.signal,
            redirect: 'error'
          })
          if (!response || response.ok !== true) throw responseError(response)
          uploadedBytes += request.length
          const result = {
            requestId: request.requestId,
            partNumber: request.partNumber,
            uploadedBytes: request.length,
            etag: response.headers && typeof response.headers.get === 'function'
              ? response.headers.get('etag') || undefined
              : undefined
          }
          results.push(result)
          reportProgress(callbacks, {
            taskId: input.taskId,
            requestId: request.requestId,
            partNumber: request.partNumber,
            uploadedBytes,
            totalBytes,
            percent: totalBytes === 0 ? 100 : Math.round(uploadedBytes * 100 / totalBytes),
            completedParts: results.length,
            totalParts: input.requests.length
          })
        } catch (error) {
          if (error instanceof StorageClientError) throw error
          throw clientError(
            ERROR_CODES.NETWORK_ERROR,
            error && error.name === 'AbortError'
              ? 'Web upload request was aborted'
              : 'Web upload request failed',
            { retryable: error && error.name !== 'AbortError' }
          )
        } finally {
          unregister(input.taskId, controller)
        }
      }
      return results
    },

    async pause(taskId) {
      abortTask(taskId)
    },

    async cancel(taskId) {
      abortTask(taskId)
    }
  }
}
