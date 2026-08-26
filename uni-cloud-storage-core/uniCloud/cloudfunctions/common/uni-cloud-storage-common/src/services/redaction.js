'use strict'

const { StorageError } = require('../contracts/errors')

const SENSITIVE_FIELDS = new Set([
  'credentials',
  'credentialsCiphertext',
  'credentialAlgorithm',
  'credentialsIv',
  'credentialsAuthTag',
  'credentials_ciphertext',
  'credential_algorithm',
  'credentials_iv',
  'credentials_auth_tag'
])

function createCredentialHint(accessKey) {
  if (typeof accessKey !== 'string' || accessKey.length === 0) {
    throw new StorageError('CONFIG_INVALID', 'Storage credential configuration is invalid')
  }
  if (accessKey.length < 10) {
    return `${accessKey.slice(0, 2)}****`
  }
  return `${accessKey.slice(0, 4)}****${accessKey.slice(-4)}`
}

function redactProvider(provider) {
  if (!provider || typeof provider !== 'object') {
    return provider
  }
  const redacted = {}
  for (const [field, value] of Object.entries(provider)) {
    if (!SENSITIVE_FIELDS.has(field)) {
      redacted[field] = value
    }
  }
  return redacted
}

module.exports = {
  createCredentialHint,
  redactProvider
}
