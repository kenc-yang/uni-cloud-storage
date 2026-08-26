'use strict'

const nodeCrypto = require('node:crypto')

const { StorageError } = require('../contracts/errors')

const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16
const ENVELOPE_FIELDS = [
  'algorithm',
  'keyVersion',
  'iv',
  'ciphertext',
  'authTag'
]
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

function configInvalid() {
  return new StorageError('CONFIG_INVALID', 'Storage credential configuration is invalid')
}

function decodeBase64Url(value) {
  if (typeof value !== 'string' || !BASE64URL_PATTERN.test(value)) {
    throw configInvalid()
  }

  const decoded = Buffer.from(value, 'base64url')
  if (decoded.toString('base64url') !== value) {
    throw configInvalid()
  }
  return decoded
}

function parseKeyring(keyring) {
  if (!keyring || typeof keyring !== 'object' || Array.isArray(keyring)) {
    throw configInvalid()
  }
  if (typeof keyring.currentVersion !== 'string' || keyring.currentVersion.length === 0) {
    throw configInvalid()
  }
  if (!keyring.keys || typeof keyring.keys !== 'object' || Array.isArray(keyring.keys)) {
    throw configInvalid()
  }

  const keys = new Map()
  for (const [version, encodedKey] of Object.entries(keyring.keys)) {
    if (!version) {
      throw configInvalid()
    }
    const key = decodeBase64Url(encodedKey)
    if (key.length !== 32) {
      throw configInvalid()
    }
    keys.set(version, key)
  }

  if (!keys.has(keyring.currentVersion)) {
    throw configInvalid()
  }
  return { currentVersion: keyring.currentVersion, keys }
}

function validateEnvelope(sealed) {
  if (!sealed || typeof sealed !== 'object' || Array.isArray(sealed)) {
    throw configInvalid()
  }
  const fields = Object.keys(sealed)
  if (fields.length !== ENVELOPE_FIELDS.length ||
      !ENVELOPE_FIELDS.every((field) => Object.hasOwn(sealed, field))) {
    throw configInvalid()
  }
  if (sealed.algorithm !== ALGORITHM ||
      typeof sealed.keyVersion !== 'string' ||
      sealed.keyVersion.length === 0) {
    throw configInvalid()
  }
}

function createCredentialCrypto(keyring) {
  const parsed = parseKeyring(keyring)

  return Object.freeze({
    encrypt(credentials) {
      try {
        if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
          throw configInvalid()
        }
        const plaintext = Buffer.from(JSON.stringify(credentials), 'utf8')
        const iv = nodeCrypto.randomBytes(IV_BYTES)
        const cipher = nodeCrypto.createCipheriv(
          ALGORITHM,
          parsed.keys.get(parsed.currentVersion),
          iv,
          { authTagLength: AUTH_TAG_BYTES }
        )
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
        const authTag = cipher.getAuthTag()

        return {
          algorithm: ALGORITHM,
          keyVersion: parsed.currentVersion,
          iv: iv.toString('base64url'),
          ciphertext: ciphertext.toString('base64url'),
          authTag: authTag.toString('base64url')
        }
      } catch (error) {
        if (error instanceof StorageError && error.code === 'CONFIG_INVALID') {
          throw error
        }
        throw configInvalid()
      }
    },

    decrypt(sealed) {
      try {
        validateEnvelope(sealed)
        const key = parsed.keys.get(sealed.keyVersion)
        if (!key) {
          throw configInvalid()
        }
        const iv = decodeBase64Url(sealed.iv)
        const ciphertext = decodeBase64Url(sealed.ciphertext)
        const authTag = decodeBase64Url(sealed.authTag)
        if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
          throw configInvalid()
        }

        const decipher = nodeCrypto.createDecipheriv(ALGORITHM, key, iv, {
          authTagLength: AUTH_TAG_BYTES
        })
        decipher.setAuthTag(authTag)
        const plaintext = Buffer.concat([
          decipher.update(ciphertext),
          decipher.final()
        ])
        const credentials = JSON.parse(plaintext.toString('utf8'))
        if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
          throw configInvalid()
        }
        return credentials
      } catch (error) {
        if (error instanceof StorageError && error.code === 'CONFIG_INVALID') {
          throw error
        }
        throw configInvalid()
      }
    }
  })
}

module.exports = {
  createCredentialCrypto
}
