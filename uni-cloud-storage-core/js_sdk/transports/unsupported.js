import { ERROR_CODES, StorageClientError } from '../errors.js'

const CAPABILITIES = Object.freeze({
  verified: false,
  persistentResume: false,
  continuesWhenKilled: false,
  supportsSeekableUri: false
})

export function createUnsupportedTransport(platform = 'unknown') {
  function unavailable() {
    throw new StorageClientError(
      ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
      `No safe upload transport is available for platform ${String(platform)}`
    )
  }

  return {
    getCapabilities() {
      return CAPABILITIES
    },
    async inspectSource() {
      unavailable()
    },
    async transferBatch() {
      unavailable()
    },
    async pause() {
      unavailable()
    },
    async cancel() {
      unavailable()
    }
  }
}

