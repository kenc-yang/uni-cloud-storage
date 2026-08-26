import { ERROR_CODES, StorageClientError } from './errors.js'

export const UNAVAILABLE_CAPABILITIES = Object.freeze({
  verified: false,
  persistentResume: false,
  continuesWhenKilled: false,
  supportsSeekableUri: false
})

export function normalizeCapabilities(value) {
  const source = value && typeof value === 'object' ? value : {}
  return Object.freeze({
    verified: source.verified === true,
    persistentResume: source.persistentResume === true,
    continuesWhenKilled: source.continuesWhenKilled === true,
    supportsSeekableUri: source.supportsSeekableUri === true,
    ...(typeof source.requiresFileReselection === 'boolean'
      ? { requiresFileReselection: source.requiresFileReselection }
      : {})
  })
}

export function createUnavailableTransport() {
  function unavailable() {
    throw new StorageClientError(
      ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
      'No upload transport is available for this platform'
    )
  }
  return Object.freeze({
    getCapabilities() {
      return UNAVAILABLE_CAPABILITIES
    },
    async inspectSource() {
      unavailable()
    },
    async transferBatch() {
      unavailable()
    },
    async pause() {},
    async cancel() {}
  })
}

export function resolveDefaultTransport(fallback) {
  const injected = globalThis.__uniCloudStorageTransport
  return injected && typeof injected === 'object'
    ? injected
    : fallback || createUnavailableTransport()
}
